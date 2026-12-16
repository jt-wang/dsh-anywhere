// DSH's own web-client protocol (POST /api/<method>, WebSocket /api/remote.mux) relayed for the owner's phone.
// The relay signs in exactly as DSH's Desktop host does (launch URL → GET /?token= → host-bound
// session cookie) and forwards only /api, plus the generated modules (/ui) the phone downloads. Its front door is
// the companion's own server under /dsh (what Tailcat reaches; device-token auth, owner devices only: server.ts).
import { createReadStream } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { DshCallError } from './errors.ts';
import { DEFAULT_REGISTRIES, SELF_BUNDLE } from './self-update.ts';
import type { Check } from './types.ts';
import type { UiModules } from './ui-modules.ts';

export { DshCallError } from './errors.ts';

export interface DshUpstream { origin: string; loginUrl: string | undefined }
interface RelayAccess { signal: AbortSignal; recheck(): boolean }
export interface DshRelay {
  call(method: string, args: Record<string, unknown>, signal?: AbortSignal, check?: Check): Promise<unknown>;
  readBytes(res: ServerResponse, rpcId: string, scope: { workspaceFileScopeId: string; path: string }, access: RelayAccess): Promise<void>;
  /** Answers a request whose URL is already stripped of any prefix and credential; false when it is not relayed.
   * `changed` hears each change of the computer's settings or plugins the request asks for (`phoneChange`). */
  serve(req: IncomingMessage, res: ServerResponse, url: URL, access: RelayAccess, changed?: (change: PhoneChange) => void): boolean;
  /** Takes over a WebSocket upgrade for /api/remote.mux; false when it is not one. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL, access: RelayAccess): boolean;
  close(): Promise<void>;
}
export interface DshRelayOptions {
  /** Read at sign-in time: DSH's port and launch token change on every launch. */
  upstream: () => DshUpstream;
  /** Generated modules the phone downloads: the companion's root key and each tool call's signed package. */
  ui?: Pick<UiModules, 'packagePath' | 'rootKey'>;
  /** Whether DSH would install this companion only from its default registries (self-update.ts installSourceAllowed).
   * Without it, a phone cannot update or install the companion through the relay. */
  selfSource?: (call: (method: string, args: Record<string, unknown>) => Promise<unknown>) => Promise<boolean>;
}

export const KEY_PARAM = 'dshm_key';
export const DESKTOP_ADMIN_PREFIX = '/api/dsh-anywhere/';

/** A change of the computer's DSH settings or plugins a phone asked for: the call and what it is about, never a value,
 * a key or a credential. */
export interface PhoneChange { method: string; target: string; label?: ChangeLabel }
/** How the computer names what a change was about, as DSH Desktop shows it: a plugin's own title (its locale files,
 * DSH's `meta.title`, one text per language), a model provider's display name, the default agent, or the setting's
 * field. Names only, never a value. */
export interface ChangeLabel { title?: string | Record<string, string>; provider?: string; field?: string; defaultAgent?: true }
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
const onOff = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : '');
const join = (...parts: string[]) => parts.filter(Boolean).join(' ');
/** The DSH calls that change the computer (DSH 0.2.2-rc.5: dsh-plugin-manager, dsh-api-settings-controller,
 * dsh-experimental-api-speech-to-text, credentials, account), each with what it names. */
const CHANGES: Record<string, (args: Record<string, any>) => string> = {
  'pluginManager/setBundleEnabled': a => join(str(a.name), onOff(a.enabled)),
  'pluginManager/setPluginEnabled': a => join(str(a.id), onOff(a.enabled)),
  'pluginManager/installBundle': a => str(a.options?.expected?.name) || 'bundle',
  'pluginManager/updateBundle': a => str(a.name),
  'pluginManager/removeBundle': a => str(a.name),
  'settings/mutate': a => join(str(a.ns), Array.isArray(a.ops) ? a.ops.map((o: any) => Array.isArray(o?.path) ? o.path.map(str).join('.') : '').filter(Boolean).slice(0, 8).join(', ') : ''),
  'speech/configure': a => Object.keys(a.patch ?? {}).slice(0, 8).join(', '),
  'speech/prepare': a => str(a.providerId),
  'speech/cancelPreparation': a => str(a.providerId),
  'credentials/set': a => str(a.ref),
  'credentials/unset': a => str(a.ref),
  'account/signOut': () => '',
};
const argsOf = (body: Buffer): Record<string, any> => {
  try { const a = JSON.parse(body.toString('utf8'))?.payload?.args; if (a && typeof a === 'object' && !Array.isArray(a)) return a; } catch { /* still a change */ }
  return {};
};
/** The change a relayed POST /api/<method> asks for, or undefined for a call that changes nothing on the computer. */
export function phoneChange(path: string, body: Buffer): PhoneChange | undefined {
  const method = path.slice('/api/'.length), summary = CHANGES[method];
  return summary ? { method, target: summary(argsOf(body)) } : undefined;
}

/** The companion's own bundle, as DSH's plugin manager names it. */
export { SELF_BUNDLE };
/** Whether a relayed self update or install names a source other than DSH's default registries (typert.remote-client.js
 * :439-443: options.registry is a string or null). Undefined when the call is not about this companion. */
function refusedSelfSource(method: string, args: Record<string, any>): boolean | undefined {
  const { options, spec } = args;
  // Only the two package-management routes use this guard. If their JSON target can't be read,
  // don't let an opaque request reach an upstream decoder that might interpret it differently.
  if (typeof (method === 'pluginManager/updateBundle' ? args.name : spec) !== 'string') return true;
  const update = method === 'pluginManager/updateBundle' && args.name === SELF_BUNDLE;
  const install = method === 'pluginManager/installBundle' && (options?.expected?.name === SELF_BUNDLE || (typeof spec === 'string' && /@jt-wang\/dsh-anywhere(?![\w.-])/i.test(spec)));
  if (!update && !install) return undefined;
  const registry = options?.registry;
  const named = typeof registry === 'string' && DEFAULT_REGISTRIES.includes(registry.endsWith('/') ? registry : `${registry}/`);
  return (registry !== undefined && !named) || options?.spec !== undefined
    || (install && (typeof spec !== 'string' || !/^@jt-wang\/dsh-anywhere@\d+\.\d+\.\d+$/.test(spec)));
}
/** A call that turns the companion off, removes it or replaces it: every phone loses its link while it runs. */
export const touchesSelf = (method: string, args: Record<string, any>) => args.name === SELF_BUNDLE
  && ((method === 'pluginManager/setBundleEnabled' && args.enabled === false) || method === 'pluginManager/removeBundle' || method === 'pluginManager/updateBundle');

type Call = (method: string, args: Record<string, unknown>) => Promise<unknown>;
interface ConfigurableProvider { provider?: unknown; displayName?: unknown; settingsNs?: unknown; settingsPath?: unknown }
/** DSH's own key name for a provider (the phone's provider-settings.ts deriveProviderKey). */
const keyOf = (provider: string) => `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
/** Names what a change was about with what DSH itself calls it (pluginManager/listBundles: dsh-plugin-manager,
 * llm/listConfigurableProviders: the phone's provider settings). Undefined when DSH has no name for it. */
export async function labelOf(method: string, args: Record<string, any>, call: Call): Promise<ChangeLabel | undefined> {
  if (method.startsWith('pluginManager/') && method !== 'pluginManager/setPluginEnabled') {
    const name = method === 'pluginManager/installBundle' ? args.options?.expected?.name : args.name;
    const bundles = await call('pluginManager/listBundles', {});
    const title = Array.isArray(bundles) ? bundles.find(b => b?.name === name)?.meta?.title : undefined;
    return typeof title === 'string' || (title && typeof title === 'object') ? { title } : undefined;
  }
  if (method === 'settings/mutate' && args.ns === 'agent-preset-registry') return { defaultAgent: true };
  if (method !== 'settings/mutate' && method !== 'credentials/set' && method !== 'credentials/unset') return undefined;
  const listed = await call('llm/listConfigurableProviders', {});
  const providers = (Array.isArray(listed) ? listed : []) as ConfigurableProvider[];
  const named = (p: ConfigurableProvider | undefined) => (typeof p?.displayName === 'string' && p.displayName ? p.displayName.slice(0, 80) : undefined);
  if (method !== 'settings/mutate') {
    const provider = named(providers.find(p => typeof p.provider === 'string' && keyOf(p.provider) === args.ref));
    return provider ? { provider } : undefined;
  }
  const path: string[] = Array.isArray(args.ops?.[0]?.path) ? args.ops[0].path.filter((k: unknown): k is string => typeof k === 'string') : [];
  const owner = providers.find(p => p.settingsNs === args.ns && Array.isArray(p.settingsPath) && p.settingsPath.length > 0
    && p.settingsPath.every((k, i) => path[i] === k));
  const field = (owner ? path[(owner.settingsPath as string[]).length] : path.at(-1))?.slice(0, 80);
  const provider = named(owner);
  return provider || field ? { ...provider ? { provider } : {}, ...field ? { field } : {} } : undefined;
}
const MUX_PATH = '/api/remote.mux';

export function createDshRelay(options: DshRelayOptions): DshRelay {
  let cookie: string | undefined;
  let signingIn: Promise<string> | undefined;

  /** GET the launch URL without following its redirect and keep the session cookie it sets. */
  function signIn(): Promise<string> {
    signingIn ??= new Promise<string>((resolve, reject) => {
      const loginUrl = options.upstream().loginUrl;
      if (!loginUrl) { reject(new Error('dsh sign-in is unavailable')); return; }
      const req = httpRequest(loginUrl, { method: 'GET' }, res => {
        res.resume();
        const set = res.headers['set-cookie']?.[0];
        if (!set) { reject(new Error(`dsh sign-in returned ${res.statusCode} without a session cookie`)); return; }
        resolve(set.split(';', 1)[0]!);
      });
      req.on('error', reject); req.end();
    }).then(value => { cookie = value; return value; }).finally(() => { signingIn = undefined; });
    return signingIn;
  }
  const session = (): Promise<string> => (cookie ? Promise.resolve(cookie) : signIn());

  /** Package installs run pnpm and wait for it; pluginManager/registries runs `pnpm config get`. */
  const LONG_CALLS = new Set(['pluginManager/updateBundle', 'pluginManager/installBundle', 'pluginManager/removeBundle']);
  /** One call of DSH's protocol made by the companion itself, signed in as the relay is. */
  function call(method: string, args: Record<string, unknown>, signal?: AbortSignal, check?: Check): Promise<unknown> {
    const send = (value: string, retry: boolean): Promise<unknown> => new Promise((resolve, reject) => {
      const target = new URL(options.upstream().origin);
      const body = Buffer.from(JSON.stringify({ type: 'client-request', rpcId: `companion-${Date.now()}`, method, payload: { args } }));
      check?.(); // Sign-in (including a 401 retry) may have outlived the phone's grant or the host.
      const req = httpRequest({ host: target.hostname, port: target.port, path: `/api/${method}`, method: 'POST', timeout: LONG_CALLS.has(method) ? 0 : method === 'pluginManager/registries' ? 30_000 : 5000, signal,
        headers: { host: target.host, cookie: value, 'content-type': 'application/json', 'content-length': String(body.length) } }, up => {
        if (up.statusCode === 401 && retry) { up.resume(); cookie = undefined; signIn().then(next => send(next, false)).then(resolve, reject); return; }
        const chunks: Buffer[] = [];
        up.on('data', chunk => chunks.push(chunk));
        up.on('end', () => {
          try {
            const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.result;
            if (result?.ok === true) resolve(result.value);
            else if (typeof result?.error?.code === 'string') reject(new DshCallError(result.error.code, result.error.message ?? result.error.code));
            else reject(new Error(String(up.statusCode)));
          }
          catch (error) { reject(error); }
        });
        up.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject); req.end(body);
    });
    return session().then(value => send(value, true));
  }

  function forward(req: Pick<IncomingMessage, 'method' | 'headers'>, res: ServerResponse, body: Buffer, path: string, retry: boolean, value: string, access: RelayAccess, done?: (ok: boolean) => void) {
    if (!access.recheck()) return;
    const target = new URL(options.upstream().origin);
    const headers: Record<string, string> = { host: target.host, cookie: value };
    for (const name of ['content-type', 'accept', 'accept-encoding', 'x-file-name']) {
      const header = req.headers[name]; if (typeof header === 'string') headers[name] = header;
    }
    if (body.length) headers['content-length'] = String(body.length);
    // Aborting cuts off the relay; it cannot roll back operations DSH already accepted.
    const upstream = httpRequest({ host: target.hostname, port: target.port, path, method: req.method, headers, signal: access.signal }, up => {
      if (!access.recheck()) return;
      if (up.statusCode === 401 && retry) {
        up.resume(); cookie = undefined;
        signIn().then(next => forward(req, res, body, path, false, next, access, done), () => { if (access.recheck()) { res.writeHead(502); res.end(); done?.(false); } });
        return;
      }
      const out: Record<string, string | string[]> = {};
      for (const [name, header] of Object.entries(up.headers)) if (header !== undefined && name !== 'set-cookie') out[name] = header;
      res.writeHead(up.statusCode ?? 502, out);
      // A change is kept only once DSH says it was made (its result.ok); the answer still streams to the phone.
      if (done) {
        const chunks: Buffer[] = [];
        up.on('data', chunk => chunks.push(chunk));
        up.on('end', () => {
          let ok = false;
          try { ok = (up.statusCode ?? 500) < 300 && JSON.parse(Buffer.concat(chunks).toString('utf8'))?.result?.ok === true; } catch { /* not DSH's answer */ }
          done(ok);
        });
      }
      up.pipe(res);
    });
    upstream.on('error', () => { if (access.recheck()) { if (!res.headersSent) res.writeHead(502); res.end(); done?.(false); } });
    upstream.end(body);
  }

  function serveUi(url: URL, res: ServerResponse, access: RelayAccess) {
    if (url.pathname === '/ui/root.pub') {
      options.ui!.rootKey().then(key => { if (access.recheck()) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(key); } }, () => { if (access.recheck()) { res.writeHead(503); res.end(); } });
      return;
    }
    const path = options.ui!.packagePath(url.searchParams.get('call') ?? '');
    if (!path) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    createReadStream(path, { signal: access.signal }).on('error', () => res.destroy()).pipe(res);
  }

  const wss = new WebSocketServer({ noServer: true });
  const upstreams = new Set<WebSocket>();
  function onAbort(res: ServerResponse, access: RelayAccess) {
    access.signal.addEventListener('abort', () => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else { res.writeHead(403, { connection: 'close' }); res.end(); }
    }, { once: true });
  }
  return {
    call,
    async readBytes(res, rpcId, scope, access) {
      onAbort(res, access);
      const method = 'workspaceFiles/readBytes';
      const body = Buffer.from(JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: { ...scope, options: {} } } }));
      forward({ method: 'POST', headers: { 'content-type': 'application/json' } }, res, body, `/api/${method}`, true, await session(), access);
    },
    serve(req, res, url, access, changed) {
      onAbort(res, access);
      if (!access.recheck()) return true;
      if (req.method === 'GET' && options.ui && (url.pathname === '/ui/root.pub' || url.pathname === '/ui/package')) { serveUi(url, res, access); return true; }
      if (!url.pathname.startsWith('/api/') || url.pathname === MUX_PATH) return false;
      // Relay canonical DSH method paths only; upstream decoding or collapsing separators must not change the namespace.
      if (url.pathname.toLowerCase().startsWith(DESKTOP_ADMIN_PREFIX.slice(0, -1)) || !/^\/api\/(?:[\w.$~-]+\/)*[\w.$~-]+$/.test(url.pathname)) {
        res.writeHead(403); res.end(); return true;
      }
      const chunks: Buffer[] = [];
      req.on('data', chunk => { if (!access.signal.aborted) chunks.push(chunk); });
      req.on('end', () => {
        if (!access.recheck()) return;
        const body = Buffer.concat(chunks);
        const update = url.pathname === '/api/pluginManager/updateBundle';
        const args = update || url.pathname === '/api/pluginManager/installBundle' ? argsOf(body) : undefined;
        const self = args && refusedSelfSource(url.pathname.slice(5), args);
        if (self === true) { res.writeHead(403); res.end(); return; }
        // A self update or install from the phone goes only where DSH Desktop's own Update button goes (self-update.ts).
        if (self === false) {
          const allowed = options.selfSource ? options.selfSource(call) : Promise.resolve(false);
          allowed.catch(() => false).then(ok => { if (!access.recheck()) return; if (!ok) { res.writeHead(403); res.end(); return; } relayOn(); });
          return;
        }
        if (update) {
          const source = args?.options, registry = source?.registry;
          if (source?.spec !== undefined || (registry != null && typeof registry !== 'string')) { res.writeHead(403); res.end(); return; }
          if (typeof registry === 'string') {
            call('pluginManager/registries', {}, access.signal).then(value => {
              const plan = value as { registry?: unknown; resolved?: unknown; fallbackRegistries?: unknown } | null;
              const urls = [plan?.registry, plan?.resolved, ...(Array.isArray(plan?.fallbackRegistries) ? plan.fallbackRegistries : [])];
              return urls.some(url => typeof url === 'string' && url.length > 0 && url.replace(/\/+$/, '') === registry.replace(/\/+$/, ''));
            }).catch(() => false).then(ok => { if (!access.recheck()) return; if (!ok) { res.writeHead(403); res.end(); return; } relayOn(); });
            return;
          }
        }
        relayOn();
      });
      const relayOn = () => {
        const path = url.pathname + (url.search === '?' ? '' : url.search);
        const body = Buffer.concat(chunks);
        const change = req.method === 'POST' && changed ? phoneChange(url.pathname, body) : undefined;
        // DSH may stop the companion while it acts, closing the state that keeps changes. A change that cannot be kept
        // is only logged: an error escaping here would make DSH exit its whole host.
        const keep = (kept: PhoneChange) => {
          try { changed!(kept); } catch (error) { console.error(`dsh-anywhere: a phone's change was not kept (${String((error as { code?: unknown })?.code ?? 'error')})`); }
        };
        // Turning off, removing or updating the companion itself stops this process before DSH answers: keep the
        // change first, so DSH Desktop's page can say which phone did it once DSH Anywhere runs again.
        if (change && touchesSelf(change.method, argsOf(body))) {
          keep({ ...change, label: { title: 'DSH Anywhere' } });
          session().then(value => forward(req, res, body, path, true, value, access), () => { if (access.recheck()) { res.writeHead(502); res.end(); } });
          return;
        }
        const done = change && ((ok: boolean) => {
          if (!ok) return;
          labelOf(change.method, argsOf(body), call).catch(() => undefined)
            .then(label => keep(label ? { ...change, label } : change));
        });
        session().then(value => forward(req, res, body, path, true, value, access, done), () => { if (access.recheck()) { res.writeHead(502); res.end(); } });
      };
      return true;
    },
    upgrade(req, socket, head, url, access) {
      const { signal } = access;
      if (url.pathname !== MUX_PATH) return false;
      let peer: WebSocket | undefined, phone: WebSocket | undefined;
      const stop = () => { phone?.terminate(); peer?.terminate(); socket.destroy(); };
      signal.addEventListener('abort', stop, { once: true });
      socket.once('close', () => { signal.removeEventListener('abort', stop); peer?.terminate(); });
      const refuse = (status: number) => { socket.end(`HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : 'Bad Gateway'}\r\nConnection: close\r\n\r\n`); };
      const connect = (value: string, retry: boolean) => {
        if (!access.recheck() || socket.destroyed) return;
        const target = new URL(options.upstream().origin);
        const upstream = peer = new WebSocket(`ws://${target.host}${MUX_PATH}`, { headers: { cookie: value } });
        upstreams.add(upstream); upstream.once('close', () => upstreams.delete(upstream));
        upstream.once('unexpected-response', (_request, response) => {
          response.resume();
          upstream.removeAllListeners('error'); upstream.on('error', () => {}); upstream.terminate();
          if (response.statusCode === 401 && retry) { cookie = undefined; signIn().then(next => connect(next, false), () => refuse(502)); }
          else refuse(response.statusCode === 401 ? 401 : 502);
        });
        upstream.once('error', () => { if (!socket.destroyed) refuse(502); });
        upstream.once('open', () => {
          if (signal.aborted || socket.destroyed) { upstream.terminate(); return; }
          wss.handleUpgrade(req, socket, head, client => {
            phone = client;
            client.on('message', (data, binary) => { if (upstream.readyState === WebSocket.OPEN && access.recheck()) upstream.send(data, { binary }); });
            upstream.on('message', (data, binary) => { if (!signal.aborted && client.readyState === WebSocket.OPEN) client.send(data, { binary }); });
            const closeCode = (code: number) => (code >= 1000 && code < 1005) || (code >= 3000 && code < 5000) ? code : 1011;
            client.on('close', (code, reason) => upstream.close(closeCode(code), reason));
            upstream.on('close', (code, reason) => client.close(closeCode(code), reason));
            client.on('error', () => upstream.terminate());
            upstream.on('error', () => client.terminate());
          });
        });
      };
      session().then(value => connect(value, true), () => refuse(502));
      return true;
    },
    async close() {
      for (const client of wss.clients) client.terminate();
      for (const upstream of upstreams) upstream.terminate();
      wss.close();
    },
  };
}

/** The credential a request carries, removed from the URL so it never reaches DSH. */
export function takeCredential(req: IncomingMessage, url: URL, allowQuery: boolean): string | undefined {
  const query = url.searchParams.get(KEY_PARAM); url.searchParams.delete(KEY_PARAM);
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7);
  return allowQuery ? query ?? undefined : undefined;
}
