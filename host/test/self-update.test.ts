import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createSelfUpdate, defaultRegistries, installedIntegrity, scopeRegistryOverride } from '../src/self-update.ts';

const version = '0.10.1', integrity = 'sha512-' + 'A'.repeat(86) + '==', other = 'sha512-' + 'B'.repeat(86) + '==', requestId = 'request-1234';
const input = { version, integrity, requestId }, name = '@jt-wang/dsh-anywhere';
const pkg = { name, version, dist: { integrity } }, npmjs = 'https://registry.npmjs.org/';
// DSH's defaults (dsh-plugin-manager 0.2.3-alpha.2 lib/index.js:2050): no configured registry, npmmirror as fallback.
const defaults = { registry: null, fallbackRegistries: ['https://registry.npmmirror.com/'], resolved: 'https://registry.npmjs.org/' };
const noop = () => undefined;
/** pnpm 9 lockfile lines for one installed version, as DSH's pnpm writes them in the profile. */
const lock = (v: string, i: string) => `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      '${name}':\n        specifier: ${v}\n        version: ${v}\n\npackages:\n\n  '${name}@${v}':\n    resolution: {integrity: ${i}}\n\nsnapshots:\n\n  '${name}@${v}': {}\n`;

function fixture(t: TestContext) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'self-update-'))), statePath = join(dir, 'state.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(statePath); db.exec('CREATE TABLE devices (id TEXT); INSERT INTO devices VALUES (\'phone\')'); db.close();
  const profileDir = join(dir, 'profile'), home = join(dir, 'home'); mkdirSync(profileDir); mkdirSync(home);
  return { dir, statePath, currentVersion: '0.9.17', profileDir, home, env: {}, platform: 'linux' as const, allowed: (id: string) => id === 'phone' };
}
/** A fake DSH: answers the plugin manager's calls in DSH's shapes and records them. `installs` writes the lockfile the way
 * pnpm would, with the integrity of whatever registry answered. */
function dsh(profileDir: string, answer: Record<string, unknown>, installs = integrity) {
  const calls: { method: string; args: Record<string, unknown> }[] = [], checks: (string | undefined)[] = [];
  return { calls, checks, call: async (method: string, args: Record<string, unknown>, check?: () => void) => {
    check?.(); calls.push({ method, args }); checks.push(check && method);
    if (method === 'pluginManager/registries') return defaults;
    if (method === 'pluginManager/updateBundle') { writeFileSync(join(profileDir, 'pnpm-lock.yaml'), lock(version, installs)); return answer; }
    if (method === 'pluginManager/setBundleEnabled') return { changed: true, application: 'applied' };
    throw new Error(method);
  } };
}
const applied = { from: '0.9.17', to: version, step: 'install', result: { changed: true, application: 'applied' } };

test('DSH\'s default registries pass; any other registry, fallback or unreadable answer does not', () => {
  assert.equal(defaultRegistries(defaults), true);
  assert.equal(defaultRegistries({ ...defaults, registry: 'https://registry.npmjs.org' }), true);
  assert.equal(defaultRegistries({ ...defaults, fallbackRegistries: [] }), true);
  for (const bad of [{ ...defaults, registry: 'https://mirror.example/' }, { ...defaults, fallbackRegistries: ['https://registry.npmmirror.com/', 'https://mirror.example/'] },
    { ...defaults, resolved: 'https://mirror.example/' }, undefined, {}, { registry: null, fallbackRegistries: 'x', resolved: null }]) assert.equal(defaultRegistries(bad), false);
});

test('a scope registry for @jt-wang in npm or pnpm configuration is an override', t => {
  const { profileDir, home } = fixture(t);
  assert.equal(scopeRegistryOverride(profileDir, {}, home, 'linux'), false);
  writeFileSync(join(home, '.npmrc'), 'registry=https://registry.npmjs.org/\n@other:registry=https://mirror.example/\n');
  assert.equal(scopeRegistryOverride(profileDir, {}, home, 'linux'), false);
  writeFileSync(join(profileDir, '.npmrc'), '@jt-wang:registry=https://mirror.example/\n');
  assert.equal(scopeRegistryOverride(profileDir, {}, home, 'linux'), true);
  rmSync(join(profileDir, '.npmrc'));
  mkdirSync(join(home, 'Library', 'Preferences', 'pnpm'), { recursive: true });
  writeFileSync(join(home, 'Library', 'Preferences', 'pnpm', 'rc'), '@JT-WANG:registry = https://mirror.example/\n');
  assert.equal(scopeRegistryOverride(profileDir, {}, home, 'darwin'), true);
  assert.equal(scopeRegistryOverride(profileDir, { 'npm_config_@jt-wang:registry': 'https://mirror.example/' }, join(home, 'none'), 'linux'), true);
});

test('the lockfile names exactly one integrity for the installed version', t => {
  const { profileDir } = fixture(t);
  assert.equal(installedIntegrity(profileDir, version), undefined);
  writeFileSync(join(profileDir, 'pnpm-lock.yaml'), lock(version, integrity));
  assert.equal(installedIntegrity(profileDir, version), integrity);
  assert.equal(installedIntegrity(profileDir, '0.10.10'), undefined);
});

test('the updater snapshots SQLite, records before dispatch, sends DSH\'s real argument shape and verifies the lockfile', async t => {
  const options = fixture(t), backups = join(options.dir, 'backups');
  let recorded = false;
  const fake = dsh(options.profileDir, applied);
  const updater = createSelfUpdate({ ...options, now: () => 123, fetch: async (url, init) => {
    assert.equal(url, npmjs + '@jt-wang%2fdsh-anywhere/' + version); assert.equal(new Headers(init?.headers).get('accept'), 'application/json');
    return Response.json(pkg);
  }, call: async (method, args) => {
    if (method === 'pluginManager/updateBundle') {
      assert.ok(recorded);
      assert.deepEqual(JSON.parse(readFileSync(join(options.dir, 'self-update.json'), 'utf8')), { requestId, deviceId: 'phone', from: '0.9.17', to: version, integrity, at: 123, phase: 'started' });
      const file = join(backups, `state-before-${version}.sqlite`), backup = new DatabaseSync(file, { readOnly: true });
      try { assert.equal(backup.prepare('SELECT id FROM devices').get()?.id, 'phone'); } finally { backup.close(); }
      if (process.platform !== 'win32') for (const [p, mode] of [[backups, 0o700], [file, 0o600]] as const) assert.equal(statSync(p).mode & 0o777, mode);
      rmSync(options.statePath);
    }
    return fake.call(method, args);
  } });
  assert.deepEqual(await updater.start(input, 'phone', () => { recorded = true; }, noop), { ...applied, verified: true });
  assert.deepEqual(fake.calls.map(c => c.method), ['pluginManager/registries', 'pluginManager/updateBundle']);
  // options.registry is a string (typert.remote-client.js:439-443), never { url }.
  assert.deepEqual(fake.calls[1]!.args, { name, version, options: { registry: npmjs, requestId } });
  assert.equal(updater.status().verified, true);
  assert.equal('deviceId' in updater.status(), false);
});

test('a restart-required install whose lockfile integrity is not the pin is turned off with DSH\'s own switch, and the update fails', async t => {
  const options = fixture(t);
  const fake = dsh(options.profileDir, { ...applied, result: { changed: true, application: 'restart-required' } }, other);
  const updater = createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: fake.call });
  const value = await updater.start(input, 'phone', noop, noop) as { step: string; result: { application: string; error: { code: string } }; restore: { application: string } };
  assert.deepEqual([value.step, value.result.application, value.result.error.code, value.restore.application], ['verify', 'failed', 'update_integrity_mismatch', 'disabled']);
  // DSH refuses to install over an installed bundle or to an older version: one call, no remove and reinstall.
  assert.deepEqual(fake.calls.map(c => c.method), ['pluginManager/registries', 'pluginManager/updateBundle', 'pluginManager/setBundleEnabled']);
  assert.deepEqual(fake.calls[2]!.args, { name, enabled: false });
  assert.equal(fake.checks[2], 'pluginManager/setBundleEnabled', 'the operation\'s guard goes to the send boundary');
  const s = updater.status();
  assert.deepEqual([s.phase, s.application, s.errorCode, s.restored, s.verified], ['settled', 'failed', 'update_integrity_mismatch', 'disabled', undefined]);
});

test('DSH\'s install failure kind and management code are kept apart in the receipt', async t => {
  const options = fixture(t);
  const failed = { from: '0.9.17', to: version, step: 'install', result: { changed: false, application: 'failed', stage: 'install', target: `${name}@${version}`, error: { code: 'operation-error', diagnostic: '/private/path' },
    packageResult: { kind: 'disk-full', exitCode: 1, output: '/private/path' } }, restore: { changed: true, application: 'applied' } };
  const fake = dsh(options.profileDir, failed);
  const updater = createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: fake.call });
  assert.deepEqual(await updater.start(input, 'phone', noop, noop), failed);
  const s = updater.status();
  assert.deepEqual([s.application, s.errorCode, s.failureKind, s.restored], ['failed', 'operation-error', 'disk-full', 'applied']);
  assert.equal(JSON.stringify(s).includes('/private'), false);
  assert.equal(fake.calls.some(c => c.method === 'pluginManager/removeBundle'), false, 'DSH already restored');
});

test('an unpublished version, a mismatching pin, other registries and a failed backup never reach updateBundle', async t => {
  const options = fixture(t), backups = join(options.dir, 'backups');
  let records = 0;
  const cases: [Record<string, string>, Response | null, string, Record<string, unknown>?][] = [
    [{ version: '0.9.17' }, null, 'update_version_refused'], [{ version: '0.8.99' }, null, 'update_version_refused'],
    [{ version: '0.8.17-beta.1' }, null, 'update_version_refused'], [{ integrity: 'sha256-AA==' }, null, 'update_package_mismatch'],
    [{ requestId: 'x' }, null, 'invalid_request'], [{}, Response.json({ ...pkg, name: 'other' }), 'update_package_mismatch'],
    [{}, Response.json({ ...pkg, version: '1.2.3' }), 'update_package_mismatch'],
    [{ integrity: integrity.replace('A', 'B') }, Response.json(pkg), 'update_package_mismatch'],
    [{}, new Response(null, { status: 404 }), 'update_not_published'], [{}, null, 'update_offline'],
    [{}, Response.json(pkg), 'update_registry_override', { ...defaults, fallbackRegistries: ['https://mirror.example/'] }],
  ];
  for (const [patch, response, code, registries] of cases) {
    const calls: string[] = [];
    const updater = createSelfUpdate({ ...options, fetch: async () => { if (!response) throw Error('offline'); return response.clone(); },
      call: async method => { calls.push(method); if (method === 'pluginManager/registries') return registries ?? defaults; throw Error(method); } });
    await assert.rejects(updater.start({ ...input, ...patch }, 'phone', () => { records++; }, noop), { code });
    assert.equal(calls.includes('pluginManager/updateBundle'), false); assert.equal(existsSync(backups), false);
  }
  writeFileSync(join(options.profileDir, '.npmrc'), '@jt-wang:registry=https://mirror.example/\n');
  const scoped = dsh(options.profileDir, applied);
  await assert.rejects(createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: scoped.call }).start(input, 'phone', noop, noop), { code: 'update_registry_override' });
  await assert.rejects(createSelfUpdate({ ...options, profileDir: undefined, fetch: async () => Response.json(pkg), call: scoped.call }).start(input, 'phone', noop, noop), { code: 'update_registry_override' });
  rmSync(join(options.profileDir, '.npmrc'));
  const fake = dsh(options.profileDir, applied);
  const updater = createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: fake.call });
  writeFileSync(backups, 'not a directory');
  await assert.rejects(updater.start(input, 'phone', () => { records++; }, noop), { code: 'update_backup_failed' });
  assert.equal(records, 0); assert.equal([...scoped.calls, ...fake.calls].some(c => c.method === 'pluginManager/updateBundle'), false);
  assert.deepEqual(updater.status(), { running: options.currentVersion });
});

test('an instance DSH stopped writes and sends nothing; the one that runs next finishes the operation for a phone still allowed', async t => {
  const options = fixture(t);
  let finish!: (v: unknown) => void, reached!: () => void;
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  const calls: string[] = [];
  const updater = createSelfUpdate({ ...options, now: () => 1, fetch: async () => Response.json(pkg), call: async (method, args) => {
    calls.push(method);
    if (method === 'pluginManager/registries') return defaults;
    if (method !== 'pluginManager/updateBundle') throw Error(method);
    writeFileSync(join(options.profileDir, 'pnpm-lock.yaml'), lock(version, other));
    return new Promise(resolve => { finish = resolve; reached(); void args; });
  } });
  const pending = updater.start(input, 'phone', noop, noop);
  await waiting;
  const started = readFileSync(join(options.dir, 'self-update.json'), 'utf8');
  // HMR: DSH stops this instance, then answers it.
  updater.close(); rmSync(options.statePath); writeFileSync(options.statePath, 'not sqlite');
  finish(applied);
  assert.deepEqual(await pending, { phase: 'unknown' });
  assert.equal(readFileSync(join(options.dir, 'self-update.json'), 'utf8'), started, 'no write after close');
  assert.deepEqual(calls, ['pluginManager/registries', 'pluginManager/updateBundle'], 'no DSH call after close');

  // The new version runs. Its phone was revoked: it acts on nothing and writes nothing.
  const revoked = dsh(options.profileDir, applied, other);
  await createSelfUpdate({ ...options, currentVersion: version, allowed: () => false, call: revoked.call }).recover();
  assert.deepEqual(revoked.calls, []); assert.equal(readFileSync(join(options.dir, 'self-update.json'), 'utf8'), started);
  // Still allowed: the lockfile does not match the pin, so it turns itself off once, and a later start does not repeat it.
  const next = dsh(options.profileDir, applied, other);
  const running = createSelfUpdate({ ...options, currentVersion: version, call: next.call });
  await running.recover();
  assert.deepEqual(next.calls.map(c => c.method), ['pluginManager/setBundleEnabled']);
  assert.deepEqual([running.status().phase, running.status().errorCode, running.status().restored], ['settled', 'update_integrity_mismatch', 'disabled']);
  await createSelfUpdate({ ...options, currentVersion: version, call: next.call }).recover();
  assert.equal(next.calls.length, 1);
});

test('recover: a matching lockfile settles verified; the previous version running means it did not take; a stopped switch is never repeated', async t => {
  const options = fixture(t), receipt = join(options.dir, 'self-update.json');
  const op = { requestId, deviceId: 'phone', from: '0.9.17', to: version, integrity, at: 5, phase: 'started' };
  writeFileSync(receipt, JSON.stringify(op)); writeFileSync(join(options.profileDir, 'pnpm-lock.yaml'), lock(version, integrity));
  const fake = dsh(options.profileDir, applied);
  const ok = createSelfUpdate({ ...options, currentVersion: version, call: fake.call }); await ok.recover();
  assert.deepEqual([ok.status().phase, ok.status().application, ok.status().verified], ['settled', 'applied', true]);
  writeFileSync(receipt, JSON.stringify(op));
  const back = createSelfUpdate({ ...options, call: fake.call }); await back.recover();
  assert.deepEqual([back.status().phase, back.status().application, back.status().restored], ['settled', 'failed', 'applied']);
  writeFileSync(receipt, JSON.stringify({ ...op, phase: 'disabling' }));
  const again = createSelfUpdate({ ...options, currentVersion: version, call: fake.call }); await again.recover();
  assert.deepEqual([again.status().phase, again.status().errorCode], ['settled', 'update_integrity_mismatch']);
  assert.deepEqual(fake.calls, []);
  // An operation for another phone, or a receipt the host did not write, is not acted on.
  writeFileSync(receipt, JSON.stringify({ ...op, deviceId: 'other' }));
  await createSelfUpdate({ ...options, currentVersion: version, call: fake.call }).recover();
  assert.equal(JSON.parse(readFileSync(receipt, 'utf8')).phase, 'started');
  writeFileSync(receipt, JSON.stringify({ ...op, from: 'x' }));
  await createSelfUpdate({ ...options, currentVersion: version, call: fake.call }).recover();
  assert.equal(JSON.parse(readFileSync(receipt, 'utf8')).phase, 'started'); assert.deepEqual(fake.calls, []);
});

test('a newer request\'s receipt stays when an older call settles late', async t => {
  const options = fixture(t);
  const updater = createSelfUpdate({ ...options, now: () => 2, fetch: async () => Response.json(pkg), call: async method => {
    if (method === 'pluginManager/registries') return defaults;
    writeFileSync(join(options.dir, 'self-update.json'), JSON.stringify({ requestId: 'newer-12345', deviceId: 'phone', from: '0.9.17', to: version, integrity, at: 9, phase: 'started' }));
    return { ...applied, result: { changed: false, application: 'failed' } };
  } });
  await updater.start(input, 'phone', noop, noop);
  assert.equal(updater.status().requestId, 'newer-12345'); assert.equal(updater.status().phase, 'started');
});

test('an interrupted DSH reply leaves an unknown receipt and backups are bounded', async t => {
  const options = fixture(t);
  const updater = createSelfUpdate({ ...options, fetch: async url => Response.json({ ...pkg, version: String(url).split('/').at(-1) }),
    call: async method => { if (method === 'pluginManager/registries') return defaults; throw Error('disconnect'); } });
  for (const v of ['1.0.1', '1.0.2', '1.0.3', '1.0.4']) {
    assert.deepEqual(await updater.start({ ...input, version: v }, 'phone', noop, noop), { phase: 'unknown' });
    assert.equal(updater.status().phase, 'started', 'kept for the target to check');
  }
  assert.deepEqual(readdirSync(join(options.dir, 'backups')).sort(), ['1.0.2', '1.0.3', '1.0.4'].map(v => `state-before-${v}.sqlite`));
});

test('the switch is not sent when the phone is revoked or the instance stops while the relay signs in, and an unanswered switch is unconfirmed', async t => {
  for (const stop of ['revoke', 'close'] as const) {
    const options = fixture(t);
    let allowed = true, signedIn!: () => void, reached!: () => void;
    const waiting = new Promise<void>(resolve => { reached = resolve; });
    const sent: string[] = [];
    const updater = createSelfUpdate({ ...options, allowed: () => allowed, fetch: async () => Response.json(pkg), call: async (method, _args, check) => {
      if (method === 'pluginManager/registries') return defaults;
      if (method === 'pluginManager/updateBundle') { writeFileSync(join(options.profileDir, 'pnpm-lock.yaml'), lock(version, other)); return { ...applied, result: { changed: true, application: 'restart-required' } }; }
      // The relay's sign-in is pending; it calls check() right before it sends (dsh-relay.ts call()).
      await new Promise<void>(resolve => { signedIn = resolve; reached(); });
      check?.(); sent.push(method); return { changed: true, application: 'applied' };
    } });
    const pending = updater.start(input, 'phone', noop, noop);
    await waiting;
    if (stop === 'revoke') allowed = false; else updater.close();
    signedIn();
    assert.deepEqual(await pending, { phase: 'unknown' }, 'never reported as installed');
    assert.deepEqual(sent, []);
    assert.equal(updater.status().phase, 'disabling');
  }
  const options = fixture(t);
  const updater = createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: async method => {
    if (method === 'pluginManager/registries') return defaults;
    if (method === 'pluginManager/updateBundle') { writeFileSync(join(options.profileDir, 'pnpm-lock.yaml'), lock(version, other)); return { ...applied, result: { changed: true, application: 'restart-required' } }; }
    throw Error('socket hang up');
  } });
  const value = await updater.start(input, 'phone', noop, noop) as { restore: { application: string } };
  assert.equal(value.restore.application, 'unconfirmed'); assert.equal(updater.status().restored, 'unconfirmed');
});

test('a lost reply keeps the operation for the target, which only checks it; restart-required is reported only when the pin matched', async t => {
  const options = fixture(t);
  const lost = createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: async method => {
    if (method === 'pluginManager/registries') return defaults;
    writeFileSync(join(options.profileDir, 'pnpm-lock.yaml'), lock(version, integrity)); throw Error('timeout');
  } });
  assert.deepEqual(await lost.start(input, 'phone', noop, noop), { phase: 'unknown' });
  assert.equal(lost.status().phase, 'started');
  const target = dsh(options.profileDir, applied);
  const running = createSelfUpdate({ ...options, currentVersion: version, call: target.call });
  await running.recover();
  assert.deepEqual(target.calls, [], 'checks only; nothing installed again');
  assert.deepEqual([running.status().phase, running.status().verified], ['settled', true]);

  // restart-required with the pin confirmed carries verified; if the check cannot finish (revoked), it is not reported.
  const restart = { ...applied, result: { changed: true, application: 'restart-required' } };
  const ok = createSelfUpdate({ ...options, fetch: async () => Response.json(pkg), call: dsh(options.profileDir, restart).call });
  assert.deepEqual(await ok.start({ ...input, requestId: 'request-5678' }, 'phone', noop, noop), { ...restart, verified: true });
  let allowed = true;
  const fake = dsh(options.profileDir, restart);
  const revoked = createSelfUpdate({ ...options, allowed: () => allowed, fetch: async () => Response.json(pkg), call: async (m, a, c) => { const r = await fake.call(m, a, c); if (m === 'pluginManager/updateBundle') allowed = false; return r; } });
  assert.deepEqual(await revoked.start({ ...input, requestId: 'request-9012' }, 'phone', noop, noop), { phase: 'unknown' });
  assert.equal(revoked.status().phase, 'started');
});
