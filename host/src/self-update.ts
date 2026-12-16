// A paired phone that may run tasks updates this companion to the exact version its app requires.
//
// What is checked, and what is not (docs/RELEASE.md):
// 1. The app carries the version and npm dist.integrity pinned when it was built (tools/required-companion.mjs, which
//    also runs `npm audit signatures`). The phone can name only that version and integrity; the package name and the
//    registry are constants here.
// 2. Before asking DSH, registry.npmjs.org must list exactly that version with that integrity, and DSH must be set to
//    ask only the registries it asks by default (pluginManager/registries: npmjs, then npmmirror,
//    @deepseek-ai/dsh-plugin-manager 0.2.3-alpha.2 lib/index.js:2050 and registryPlan :1130-1149), with no scope registry
//    for @jt-wang in the computer's npm or pnpm configuration. This is the same path DSH Desktop's own Update button takes.
// 3. DSH's pluginManager/updateBundle installs `name@version` (options.registry is a string, typert.remote-client.js
//    :439-443); pnpm checks the tarball against the integrity of the registry that answered.
// 4. After DSH answers, the integrity pnpm recorded in the profile's pnpm-lock.yaml must equal the pin. The instance that
//    runs then checks it: the one that asked when DSH did not stop it (restart-required, failed), otherwise the one DSH
//    started (recover()). If it does not match, or cannot be read, that instance turns the bundle off with DSH's own
//    switch and the update fails; the phone shows the command that puts the previous version back. Every write for an
//    update first checks that the instance runs and that the phone that asked may still run tasks.
// Not covered: code of a mismatching version has already run once it was hot-loaded, and anyone who can change this
// computer's configuration between the check and the install, or files under the profile, could equally replace the
// companion directly.
import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DshCallError, HostError } from './errors.ts';
import { privateDirectory } from './private-files.ts';
import type { Check } from './types.ts';

export const SELF_BUNDLE = '@jt-wang/dsh-anywhere';
export const NPM_REGISTRY = 'https://registry.npmjs.org/';
/** The registries DSH's plugin manager asks when nothing overrides it: pnpm's default and the default fallback. */
export const DEFAULT_REGISTRIES = [NPM_REGISTRY, 'https://registry.npmmirror.com/'];
export interface UpdateRequest { version: string; integrity: string; requestId: string }
type Call = (method: string, args: Record<string, unknown>, check?: Check) => Promise<unknown>;
interface Options {
  dir: string; statePath: string; currentVersion: string;
  /** The DSH profile directory (profileContext): its pnpm-lock.yaml and .npmrc. Without it nothing is installed. */
  profileDir: string | undefined;
  call: Call;
  /** Whether this device may still run tasks (every workspace); asked before every write for its operation. */
  allowed: (deviceId: string) => boolean;
  fetch?: typeof fetch; now?: () => number;
  /** Where npm and pnpm read user configuration; tests point these at a scratch folder. */
  env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform;
}
interface Settled { application?: string; restartReason?: string; error?: { code?: string }; packageResult?: { kind?: string } }
interface UpdateResult { step?: string; result?: Settled; restore?: Settled }
const atom = (v: unknown) => typeof v === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(v) ? v : undefined;
const VERSION = /^\d+\.\d+\.\d+$/;

/** pnpm's comparison form of a registry URL (dsh-plugin-manager normalizeRegistry). */
function normalized(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try { const u = new URL(url); if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined; if (!u.pathname.endsWith('/')) u.pathname += '/'; return u.href; } catch { return undefined; }
}
/** Whether DSH's registries (pluginManager/registries) are only the ones it uses by default. */
export function defaultRegistries(r: unknown): boolean {
  if (!r || typeof r !== 'object') return false;
  const { registry, fallbackRegistries, resolved } = r as Record<string, unknown>;
  const allowed = (v: unknown) => v === null || DEFAULT_REGISTRIES.includes(normalized(v) ?? '');
  return allowed(registry) && allowed(resolved) && Array.isArray(fallbackRegistries) && fallbackRegistries.every(v => v !== null && allowed(v));
}
/** Whether npm or pnpm configuration names a registry for the @jt-wang scope, which pnpm prefers to `--registry`. */
export function scopeRegistryOverride(profileDir: string, env: NodeJS.ProcessEnv = process.env, home = homedir(), platform = process.platform): boolean {
  if (Object.keys(env).some(k => /^npm_config_@jt-wang:registry$/i.test(k))) return true;
  const files = [join(profileDir, '.npmrc'), join(home, '.npmrc'), join(profileDir, 'pnpm-workspace.yaml'),
    env.npm_config_userconfig ?? env.NPM_CONFIG_USERCONFIG, env.npm_config_globalconfig ?? env.NPM_CONFIG_GLOBALCONFIG,
    platform === 'darwin' ? join(home, 'Library', 'Preferences', 'pnpm', 'rc')
      : platform === 'win32' ? join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'pnpm', 'config', 'rc')
        : join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'pnpm', 'rc')];
  return files.some(file => {
    if (!file) return false;
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { return false; }
    return /^\s*['"]?@jt-wang:registry['"]?\s*[=:]/im.test(text);
  });
}
/** Whether DSH would ask only its default registries for this companion: the check before any self update. */
export async function installSourceAllowed(call: Call, profileDir: string | undefined, env?: NodeJS.ProcessEnv, home?: string, platform?: NodeJS.Platform): Promise<boolean> {
  if (!profileDir) return false;
  let registries: unknown;
  try { registries = await call('pluginManager/registries', {}); } catch { return false; }
  return defaultRegistries(registries) && !scopeRegistryOverride(profileDir, env, home, platform);
}
/** The integrity pnpm recorded for `@jt-wang/dsh-anywhere@<version>` in the profile's lockfile, if it has one. */
export function installedIntegrity(profileDir: string, version: string): string | undefined {
  let text: string;
  try { text = readFileSync(join(profileDir, 'pnpm-lock.yaml'), 'utf8'); } catch { return undefined; }
  const lines = text.split(/\r?\n/), key = `${SELF_BUNDLE}@${version}`;
  const starts = lines.flatMap((line, i) => /^ {2}['"]?([^'"\s][^'"]*?)['"]?:\s*$/.exec(line)?.[1] === key ? [i] : []);
  const found = new Set<string>();
  for (const start of starts) for (let i = start + 1; i < lines.length && /^ {4}/.test(lines[i]!); i++) {
    const m = /^ {4}resolution:.*\bintegrity:\s*(sha512-[A-Za-z0-9+/]+=*)/.exec(lines[i]!);
    if (m) found.add(m[1]!);
  }
  return found.size === 1 ? [...found][0] : undefined;
}

/** The durable record of one update, written before DSH is asked (the host confirms `from`, `to` and `integrity`; the
 * phone names only the version, the pin and the request ID). Only a running instance whose requesting phone may still
 * run tasks writes it or acts on it, and never after DSH has stopped that instance. */
type Operation = { requestId: string; deviceId: string; from: string; to: string; integrity: string; at: number; phase: 'started' | 'disabling' | 'settled' | 'unknown' }

export function createSelfUpdate(options: Options) {
  const { dir, statePath, currentVersion } = options, file = join(dir, 'self-update.json');
  let inFlight = false, closed = false;
  function status(): Record<string, unknown> {
    try {
      const info = lstatSync(file);
      if (info.isFile() && info.size <= 8192) { const { deviceId: _, ...receipt } = JSON.parse(readFileSync(file, 'utf8')); return { ...receipt, running: currentVersion }; }
    } catch { /* no readable receipt */ }
    return { running: currentVersion };
  }
  function read(): Operation | undefined {
    try {
      const r = JSON.parse(readFileSync(file, 'utf8')) as Operation;
      return typeof r.requestId === 'string' && typeof r.deviceId === 'string' && VERSION.test(r.from) && VERSION.test(r.to) && typeof r.integrity === 'string' ? r : undefined;
    } catch { return undefined; }
  }
  function write(receipt: Record<string, unknown>) {
    const pending = `${file}.${randomUUID()}.tmp`;
    try { writeFileSync(pending, JSON.stringify(receipt), { mode: 0o600, flag: 'wx' }); renameSync(pending, file); }
    finally { rmSync(pending, { force: true }); }
  }
  /** Before every write for an operation: this instance still runs, the operation is still the current one, and the
   * phone that asked for it may still run tasks. Throws otherwise, so nothing more is written or sent. */
  function guard(op: Operation): undefined {
    if (closed) throw new HostError('unavailable');
    const now = read();
    if (now?.requestId !== op.requestId || now.at !== op.at) throw new HostError('conflict');
    if (!options.allowed(op.deviceId)) throw new HostError('forbidden');
    return undefined;
  }
  const settle = (op: Operation, outcome: Record<string, unknown>) => { guard(op); write({ ...op, phase: 'settled', ...outcome }); };
  /** The lockfile check of an installed target. On a mismatch the only change is DSH's own switch turning the bundle
   * off (one call; it stops this instance): DSH refuses to install over an installed bundle or to update to an older
   * version (dsh-plugin-manager lib/index.js:2448, :2618), so putting `from` back is the command the phone shows. */
  async function check(op: Operation, application: string, extra: Record<string, unknown> = {}): Promise<'verified' | 'disabled' | 'unconfirmed'> {
    if (options.profileDir && installedIntegrity(options.profileDir, op.to) === op.integrity) { settle(op, { application, verified: true, ...extra }); return 'verified'; }
    guard(op); write({ ...op, phase: 'disabling' });
    // guard() runs again at the send boundary, after the relay's sign-in or 401 retry (dsh-relay.ts call()).
    let disabled = false;
    try { disabled = (await options.call('pluginManager/setBundleEnabled', { name: SELF_BUNDLE, enabled: false }, () => guard(op)) as Settled)?.application === 'applied'; }
    catch { /* not sent, or DSH stopped this instance before it answered */ }
    // `unconfirmed`: DSH did not say it is off. Never sent again; the phone says to check and gives the command.
    const restored = disabled ? 'disabled' : 'unconfirmed';
    // Throws when the switch stopped this instance or the phone lost its grant: then nothing is reported from here.
    settle(op, { step: 'verify', application: 'failed', errorCode: 'update_integrity_mismatch', restored });
    return restored;
  }
  async function start({ version, integrity, requestId }: UpdateRequest, deviceId: string, record: Check, check_: Check) {
    const current = currentVersion.split('.').map(BigInt);
    const difference = VERSION.test(version) && version.split('.').map((v, i) => BigInt(v) - current[i]!).find(d => d !== 0n);
    if (!difference || difference < 0n) throw new DshCallError('update_version_refused', 'Choose a newer stable companion version.');
    // Nothing is installed on these: `update_package_mismatch`, apart from `update_integrity_mismatch` after an install.
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw new DshCallError('update_package_mismatch', 'The companion package does not match the app.');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(requestId)) throw new HostError('invalid_request');
    if (inFlight) throw new HostError('conflict');
    inFlight = true;
    try {
      let pkg;
      try {
        const res = await (options.fetch ?? fetch)(`${NPM_REGISTRY}@jt-wang%2fdsh-anywhere/${version}`, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
        if (res.status === 404) throw new DshCallError('update_not_published', 'This companion version is not published.');
        if (!res.ok) throw Error();
        pkg = await res.json();
      } catch (e) { if (e instanceof DshCallError) throw e; throw new DshCallError('update_offline', 'Could not read the npm registry.'); }
      if (pkg?.name !== SELF_BUNDLE || pkg.version !== version || pkg.dist?.integrity !== integrity)
        throw new DshCallError('update_package_mismatch', 'The published companion package does not match the app.');
      check_();
      const profileDir = options.profileDir;
      if (!profileDir || !await installSourceAllowed((m, a) => options.call(m, a, check_), profileDir, options.env, options.home, options.platform))
        throw new DshCallError('update_registry_override', 'DeepSeek Harness on this computer is set to use other package registries.');
      check_();
      const op: Operation = { requestId, deviceId, from: currentVersion, to: version, integrity, at: (options.now ?? Date.now)(), phase: 'started' };
      try {
        const backups = join(dir, 'backups');
        await privateDirectory(backups, { create: check_, harden: check_ });
        check_();
        const target = join(backups, `state-before-${version}.sqlite`), pending = `${target}.${randomUUID()}.tmp`;
        const db = new DatabaseSync(statePath, { readOnly: true });
        try {
          db.prepare('VACUUM INTO ?').run(pending);
          if (process.platform !== 'win32') chmodSync(pending, 0o600);
          renameSync(pending, target);
        } finally { db.close(); rmSync(pending, { force: true }); }
        const older = readdirSync(backups).filter(n => /^state-before-\d+\.\d+\.\d+\.sqlite$/.test(n)).map(n => join(backups, n)).filter(p => p !== target)
          .map(p => ({ p, time: lstatSync(p).mtimeMs })).sort((a, b) => b.time - a.time);
        for (const { p } of older.slice(2)) rmSync(p);
        check_(); write(op);
      } catch { check_(); throw new DshCallError('update_backup_failed', 'Could not save the pre-update backup and receipt.'); }
      record(); check_();
      let answer: UpdateResult;
      try { answer = await options.call('pluginManager/updateBundle', { name: SELF_BUNDLE, version, options: { registry: NPM_REGISTRY, requestId } }, check_) as UpdateResult; }
      catch {
        // No answer, and DSH may still be installing: the receipt stays `started`, so the target, once it runs, checks
        // the pin in recover() (only checks; nothing is installed again).
        return { phase: 'unknown' };
      }
      // With HMR, DSH has stopped this instance before it answers: the instance that runs now (`to`, or `from` put back)
      // finishes the operation in recover(). This one writes and sends nothing more.
      if (closed) return { phase: 'unknown' };
      const r = answer?.result ?? {};
      const kept = { step: atom(answer?.step), restartReason: atom(r.restartReason), errorCode: atom(r.error?.code), failureKind: atom(r.packageResult?.kind), restored: atom(answer?.restore?.application) };
      try {
        if (r.application === 'applied' || r.application === 'restart-required') {
          // Installed (or installed and waiting for a restart) is reported only with the pin confirmed.
          const result = await check(op, r.application, kept);
          if (result === 'verified') return { ...answer, verified: true };
          return { ...answer, step: 'verify', result: { ...r, application: 'failed', error: { code: 'update_integrity_mismatch' } }, restore: { application: result } };
        }
        settle(op, { ...kept, application: atom(r.application) });
        return answer;
      } catch { return { phase: 'unknown' }; /* revoked or stopped: the receipt stays as it is */ }
    } finally { inFlight = false; }
  }
  /** On start: finish an operation the instance that asked DSH could not (DSH stopped it). Runs once, writes only after
   * guard(), and acts only for the phone that asked while it may still run tasks. */
  async function recover() {
    const op = read();
    if (!op || (op.phase !== 'started' && op.phase !== 'disabling') || inFlight) return;
    inFlight = true;
    try {
      // Turning off did not stop this version (or it was turned on again): report, never repeat.
      if (op.phase === 'disabling') settle(op, { step: 'verify', application: 'failed', errorCode: 'update_integrity_mismatch', restored: 'unconfirmed' });
      else if (currentVersion === op.to) await check(op, 'applied');
      else if (currentVersion === op.from) settle(op, { application: 'failed', restored: 'applied' });
      else settle(op, { phase: 'unknown' });
    } catch { /* revoked or stopped */ } finally { inFlight = false; }
  }
  return { start, status, recover, close() { closed = true; } };
}
export type SelfUpdate = ReturnType<typeof createSelfUpdate>;
