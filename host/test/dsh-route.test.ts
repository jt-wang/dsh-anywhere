// The phone's way to DSH: Tailcat reaches only the companion's own server, so the companion relays /dsh/* to DSH's
// web protocol, signed in as DSH's Desktop host signs in. Only a device paired with every workspace (the owner's
// phone) may use it. The stand-in DSH (helpers/fake-dsh.ts) mints a host-bound cookie at GET /?token=.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { WebSocket } from 'ws';
import { createMobileAdminRoutes } from '../src/admin.ts';
import { createDshRelay } from '../src/dsh-relay.ts';
import { hostLoginUrl } from '../src/plugin.ts';
import { startHostServer } from '../src/server.ts';
import { speechStorage } from '../src/speech-storage.ts';
import { createSelfUpdate, installSourceAllowed, SELF_BUNDLE } from '../src/self-update.ts';
import { HostState } from '../src/state.ts';
import { generateServerIdentity } from '../src/x509.ts';
import { once } from 'node:events';
import { request } from 'node:http';
import type { HostAdapter, HostConfiguration } from '../src/types.ts';
import { fakeDsh, TOKEN } from './helpers/fake-dsh.ts';

const adapter = { upstreamVersion: 'synthetic', async listSessions() { return []; }, async listPresets() { return []; } } as unknown as HostAdapter;
const waitFor = async (probe: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!probe()) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 20)); } };
const ENVELOPE = { type: 'client-request', rpcId: 'r', method: 'session/list', payload: { args: { _request: {} } } };

test('relay launch URL prefers legacy auth, otherwise uses the WebServer-scoped alpha token event', () => {
  const origin = 'http://127.0.0.1:12345';
  const web = { protocol: 'http:', port: 12345 };
  const expected = `${origin}/?token=synthetic`;
  const ctx = { emit(subject: typeof web, name: string, baseUrl: string, entries: { url: string }[]) {
    assert.deepEqual([subject, name, baseUrl], [web, 'webserver/entry-url', origin]);
    entries.push(...['not a URL', 'http://127.0.0.1:12346/?token=synthetic', `${origin}/other?token=synthetic`,
      `${origin}/?token=synthetic&token=second`, `${origin}/?token=`, expected].map(url => ({ url })));
  } };
  assert.equal(hostLoginUrl(ctx, {}, web, origin), expected);
  assert.equal(hostLoginUrl({}, {}, web, origin), undefined);
  assert.equal(hostLoginUrl({ emit: () => assert.fail('legacy must not emit') }, { authenticatedUrl: base => {
    assert.equal(base, origin); return expected;
  } }, web, origin), expected);
});

async function setup(t: TestContext, tls = false, registry?: typeof fetch) {
  const dsh = await fakeDsh(t);
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-route-')));
  const pkg = join(dir, 'p.nshpkg'); writeFileSync(pkg, 'signed-package-bytes');
  const ui = { packagePath: (id: string) => (id === 'call/1' ? pkg : undefined), rootKey: async () => 'root-public-key' };
  const config: HostConfiguration = { hostName: 'Synthetic', bind: '127.0.0.1', port: 0, statePath: join(dir, 'host.sqlite'), allowInsecureLoopback: true, workspaces: [{ id: 'alpha', name: 'alpha', path: dir }] };
  const name = 'companion.example.test', identity = tls ? generateServerIdentity(name) : undefined;
  if (identity) {
    config.tls = { certPath: join(dir, 'cert.pem'), keyPath: join(dir, 'key.pem') };
    writeFileSync(config.tls.certPath, identity.certPem); writeFileSync(config.tls.keyPath, identity.keyPem, { mode: 0o600 });
  }
  // A scratch DSH profile and home: DSH's default registries, no scope registry, and a lockfile pnpm would write.
  const profileDir = join(dir, 'profiles', 'fixture'), home = join(dir, 'home'); mkdirSync(profileDir, { recursive: true }); mkdirSync(home);
  dsh.answers.set('pluginManager/registries', () => ({ registry: null, fallbackRegistries: ['https://registry.npmmirror.com/'], resolved: 'https://registry.npmjs.org/' }));
  const relay = createDshRelay({ ui, upstream: () => ({ origin: dsh.origin, loginUrl: `${dsh.origin}/?token=${TOKEN}` }), selfSource: call => installSourceAllowed(call, profileDir, {}, home, 'linux') });
  const updater = registry && createSelfUpdate({ dir, statePath: config.statePath, currentVersion: '0.8.16', profileDir, env: {}, home, platform: 'linux', fetch: registry, call: (m, a, check) => relay.call(m, a, undefined, check),
    allowed: id => { const d = host.state.getDevice(id); return !!d && d.grants.executeWorkspaceIds.includes('*'); } });
  const host = await startHostServer({ config, adapter, profileDir, dsh: () => relay, ...(updater ? { selfUpdate: () => updater } : {}) });
  const base = (await host.start()).baseUrl;
  t.after(async () => { await relay.close(); await host.close(); rmSync(dir, { recursive: true, force: true }); });
  const pair = (grants: { readWorkspaceIds: string[]; executeWorkspaceIds: string[] }) => host.state.consumePairing(host.state.createPairing(grants).pairingToken, 'Synthetic phone', () => {}).deviceToken;
  const post = (path: string, token?: string, headers: Record<string, string> = {}) => fetch(`${base}/dsh${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(ENVELOPE) });
  return { dsh, base, pair, post, host, profileDir, ca: identity?.certPem, servername: name, owner: pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: ['*'] }) };
}

test('a view-only phone reads model storage without evaluating profile expressions', async t => {
  const { profileDir, pair, base } = await setup(t);
  const reader = pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] });
  const method = 'speech/storage';
  const storage = async () => {
    const res = await fetch(`${base}/dsh/companion/${method}`, { method: 'POST', headers: { authorization: `Bearer ${reader}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...ENVELOPE, method, payload: { args: {} } }) });
    assert.equal(res.status, 200); return (await res.json()).result.value;
  };
  const homeDisplay = (p: string) => p.startsWith(homedir() + sep) ? '~' + p.slice(homedir().length) : p;
  const defaults = await storage();
  assert.equal(defaults.folder, homeDisplay(join(profileDir, '../../speech-to-text/sensevoice'))); assert.ok(defaults.freeBytes > 0);
  const row = "- name: '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'\n  config:\n    ";
  writeFileSync(join(profileDir, 'cordis.yml'), row + 'dataRoot: ' + JSON.stringify(join(homedir(), 'example-models')));
  assert.equal((await storage()).folder, `~${sep}example-models`); assert.equal((await storage()).configured, 'dataRoot');
  writeFileSync(join(profileDir, 'cordis.patch.yml'), row + `dataRoot: !!js 'process.cwd()'`);
  assert.deepEqual(await storage(), { configured: 'dataRoot' });
  writeFileSync(join(profileDir, 'cordis.patch.yml'), row + 'modelDirectory: ' + JSON.stringify(profileDir));
  const model = await storage(); assert.equal(model.modelDirectory, homeDisplay(profileDir)); assert.equal(model.folder, `~${sep}example-models`);
});

test('speech downloads use the data volume even with a separate model directory', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'speech-storage-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const downloads = join(dir, 'data'), models = join(dir, 'models');
  const config = `- name: '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice'\n  config:\n    dataRoot: ${JSON.stringify(join(downloads, 'new'))}\n    modelDirectory: ${JSON.stringify(models)}`;
  for (const [dataBytes, modelBytes] of [[0, 3e9], [3e9, 0]]) {
    writeFileSync(join(dir, 'cordis.yml'), config);
    const stat = async (path: string) => {
      if (path === downloads || path === models) return { bavail: path === downloads ? dataBytes : modelBytes, bsize: 1 };
      throw Object.assign(new Error('not created'), { code: 'ENOENT' });
    };
    const info = await speechStorage(dir, stat);
    assert.equal(info.freeBytes, dataBytes); assert.equal(info.folder, join(downloads, 'new'));
    assert.equal(info.modelDirectory, models); assert.ok(!info.vadConfigured);
    writeFileSync(join(dir, 'cordis.yml'), config + `\n    vadModelPath: ${JSON.stringify(join(models, 'vad.onnx'))}`);
    assert.equal((await speechStorage(dir, stat)).vadConfigured, true);
  }
});

test('self update needs a control grant, checks the envelope, and records the phone before DSH runs', async t => {
  const integrity = 'sha512-' + 'A'.repeat(86) + '==', version = '0.8.17', requestId = 'synthetic-1234';
  const input = { integrity, version, requestId }, method = 'pluginManager/updateBundle';
  let fetches = 0;
  const { dsh, base, owner, pair, host, profileDir } = await setup(t, false, async () => { fetches++; return Response.json({ name: SELF_BUNDLE, version, dist: { integrity } }); });
  const reader = pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] });
  const call = (method: string, args: Record<string, unknown>, token = owner) => fetch(`${base}/dsh/companion/${method}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method, payload: { args } }),
  });
  const caps = await fetch(`${base}/v1/capabilities`, { headers: { authorization: `Bearer ${reader}` } });
  assert.equal((await caps.json()).capabilities.selfUpdate, true);
  assert.deepEqual((await (await call('self/status', {}, reader)).json()).result.value, { running: '0.8.16' });
  assert.equal((await call('self/update', input, reader)).status, 403);
  for (const extra of [{ registry: 'https://foreign.example/' }, { name: 'other' }]) assert.equal((await (await call('self/update', { ...input, ...extra })).json()).error.code, 'invalid_request');
  host.state.revokeDevice(host.state.authenticate(reader)!.deviceId, () => {});
  assert.equal((await call('self/update', input, reader)).status, 401); assert.equal(fetches, 0); assert.deepEqual(dsh.seen, []);
  const answer = { from: '0.8.16', to: version, step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'no-hmr' } };
  dsh.answers.set(method, () => {
    const [change] = host.state.listPhoneChanges();
    assert.deepEqual([change?.deviceId, change?.method, change?.target, change?.label], [host.state.authenticate(owner)!.deviceId, method, SELF_BUNDLE, { title: 'DSH Anywhere' }]);
    writeFileSync(join(profileDir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'\n\npackages:\n\n  '${SELF_BUNDLE}@${version}':\n    resolution: {integrity: ${integrity}}\n`);
    return answer;
  });
  assert.deepEqual((await (await call('self/update', input)).json()).result, { ok: true, value: { ...answer, verified: true } });
  const receipt = (await (await call('self/status', {})).json()).result.value;
  assert.deepEqual([receipt.application, receipt.verified], ['restart-required', true]);
  // Only this companion's own package, and DSH's real argument shape (registry is a string).
  assert.deepEqual(dsh.calls.map(c => c.method), ['pluginManager/registries', method]);
  assert.deepEqual(dsh.calls[1]!.args, { name: SELF_BUNDLE, version, options: { registry: 'https://registry.npmjs.org/', requestId } });
  assert.equal(fetches, 1);
});

test('a phone revoked while DSH installs gets no result, and the companion writes and sends nothing more for it', async t => {
  const integrity = 'sha512-' + 'A'.repeat(86) + '==', version = '0.8.17';
  const { dsh, base, owner, host, profileDir } = await setup(t, false, async () => Response.json({ name: SELF_BUNDLE, version, dist: { integrity } }));
  const escaped: unknown[] = [], onError = (e: unknown) => escaped.push(e);
  process.on('unhandledRejection', onError); t.after(() => process.off('unhandledRejection', onError));
  dsh.answers.set('pluginManager/updateBundle', () => {
    host.state.revokeDevice(host.state.authenticate(owner)!.deviceId, () => {});
    writeFileSync(join(profileDir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'\n\npackages:\n\n  '${SELF_BUNDLE}@${version}':\n    resolution: {integrity: ${integrity}}\n`);
    return { from: '0.8.16', to: version, step: 'install', result: { changed: true, application: 'applied' } };
  });
  const res = await fetch(`${base}/dsh/companion/self/update`, { method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'r', method: 'self/update', payload: { args: { version, integrity, requestId: 'synthetic-5678' } } }) });
  assert.ok(res.status === 401 || res.status === 403, String(res.status));
  assert.equal((await res.text()).includes('"ok":true'), false);
  const receipt = JSON.parse((await import('node:fs')).readFileSync(join(host.config.statePath, '..', 'self-update.json'), 'utf8'));
  // Every write for the operation first checks the phone that asked: the receipt stays as it was before DSH was asked.
  assert.deepEqual([receipt.requestId, receipt.phase, receipt.application, receipt.verified], ['synthetic-5678', 'started', undefined, undefined]);
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(escaped, []);
});

test('the relay sends its own bundle only to DSH\'s default registries, and only while the computer overrides none', async t => {
  const { dsh, base, owner, profileDir } = await setup(t);
  const caps = await fetch(`${base}/v1/capabilities`, { headers: { authorization: `Bearer ${owner}` } });
  assert.equal((await caps.json()).capabilities.selfUpdate, undefined);
  const call = (method: string, args: Record<string, unknown>) => fetch(`${base}/dsh/api/pluginManager/${method}`, { method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method: `pluginManager/${method}`, payload: { args } }) });
  const name = SELF_BUNDLE, spec = name + '@0.8.17', evil = 'https://evil.example/';
  // registry is a string or null in DSH's schema (typert.remote-client.js:439-443); { url } objects, null and foreign URLs are refused.
  for (const options of [{ registry: evil }, { registry: { url: 'https://registry.npmjs.org/' } }, { spec }, { registry: null }]) assert.equal((await call('updateBundle', { name, version: '0.8.17', options })).status, 403);
  for (const args of [{ spec, options: { registry: evil } }, { spec: name + '@latest' }, { spec: 'https://evil.example/x.tgz', options: { expected: { name } } }]) assert.equal((await call('installBundle', args)).status, 403);
  assert.deepEqual(dsh.seen, []);
  for (const registry of ['https://registry.npmjs.org', 'https://registry.npmjs.org/', 'https://registry.npmmirror.com/']) assert.equal((await call('updateBundle', { name, version: '0.8.17', options: { registry } })).status, 200);
  assert.equal((await call('updateBundle', { name, version: '0.8.17' })).status, 200);
  assert.equal((await call('installBundle', { spec })).status, 200);
  assert.deepEqual(dsh.calls.filter(c => c.method !== 'pluginManager/registries').map(c => c.method), [...Array(4).fill('pluginManager/updateBundle'), 'pluginManager/installBundle']);
  // A scope registry for @jt-wang, or a registry DSH does not use by default, keeps the phone's update from DSH.
  const before = dsh.calls.length;
  writeFileSync(join(profileDir, '.npmrc'), '@jt-wang:registry=https://mirror.example/\n');
  assert.equal((await call('updateBundle', { name, version: '0.8.17', options: { registry: 'https://registry.npmjs.org/' } })).status, 403);
  rmSync(join(profileDir, '.npmrc'));
  dsh.answers.set('pluginManager/registries', () => ({ registry: null, fallbackRegistries: ['https://mirror.example/'], resolved: 'https://registry.npmjs.org/' }));
  assert.equal((await call('updateBundle', { name, version: '0.8.17', options: { registry: 'https://registry.npmjs.org/' } })).status, 403);
  assert.deepEqual(dsh.calls.slice(before).map(c => c.method), ['pluginManager/registries', 'pluginManager/registries']);
  const other = (options: object) => call('updateBundle', { name: '@example/other', version: '1.0.1', options });
  const updates = () => dsh.calls.filter(c => c.method === 'pluginManager/updateBundle' && c.args.name === '@example/other').length;
  for (const options of [{ registry: evil }, { spec }, { spec: null }, { registry: { url: evil } }]) assert.equal((await other(options)).status, 403);
  assert.equal(updates(), 0);
  for (const registry of ['https://mirror.example', 'https://registry.npmjs.org/', null, undefined]) assert.equal((await other({ registry })).status, 200);
  dsh.answers.set('pluginManager/registries', () => ({ registry: 'https://primary.example/', resolved: null, fallbackRegistries: [] }));
  assert.equal((await other({ registry: 'https://primary.example' })).status, 200);
  dsh.answers.set('pluginManager/registries', () => { throw new Error('unavailable'); });
  assert.equal((await other({ registry: 'https://primary.example' })).status, 403);
  assert.equal(updates(), 5);
});

test('presented files use the event coordinates, including on a read-only phone', async t => {
  const { dsh, base, pair } = await setup(t);
  const reader = pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] });
  const scoped = pair({ readWorkspaceIds: ['alpha'], executeWorkspaceIds: ['alpha'] });
  const coords = { sessionId: 'synthetic-session', seq: 8, index: 1 };
  const call = (method: string, args: Record<string, unknown> = coords, token = reader) => fetch(`${base}/dsh/companion/${method}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'r', method, payload: { args } }),
  });
  const path = '/synthetic/figure.png';
  const data = { turn: 1, callId: 'call', files: [{ path: '/synthetic/other' }, { path, description: 'Figure' }] };
  const events = (seq: number, type: string, data: unknown) => dsh.answers.set('session/events', () => ({ records: [{ event: { seq, type, data } }] }));
  const type = 'deliverables/presented';
  events(8, type, data);
  dsh.answers.set('workspaceFiles/stat', () => ({ absolutePath: path, bytes: 3, version: 'v' }));
  const form = new FormData();
  form.set('metadata', JSON.stringify({ type: 'server-response', rpcId: 'r', result: { ok: true, value: { data: null } }, attachments: [{ part: 'file', path: ['data'] }] }));
  form.set('file', new Blob([new Uint8Array([0, 128, 255])]), 'file');
  const multipart = new Response(form);
  const expectedBytes = await multipart.clone().bytes();
  dsh.answers.set('workspaceFiles/readBytes', () => multipart.clone());
  const capabilities = await fetch(`${base}/v1/capabilities`, { headers: { authorization: `Bearer ${reader}` } });
  assert.equal((await capabilities.json()).capabilities.presented, true);
  assert.deepEqual(await (await call('presented/stat')).json(), { type: 'server-response', rpcId: 'r', result: { ok: true, value: { name: 'figure.png', bytes: 3, version: 'v', description: 'Figure' } } });
  const read = await call('presented/read');
  assert.equal(read.status, 200);
  assert.equal(read.headers.get('content-type'), multipart.headers.get('content-type'));
  assert.deepEqual(await read.bytes(), expectedBytes);
  const scope = { workspaceFileScopeId: coords.sessionId, path };
  assert.deepEqual(dsh.calls.filter(c => c.method.startsWith('workspaceFiles/')), [
    { method: 'workspaceFiles/stat', args: scope }, { method: 'workspaceFiles/readBytes', args: { ...scope, options: {} } },
  ]);
  dsh.calls.length = 0;
  const firstPath = '/synthetic/first.png';
  events(8, type, { ...data, callId: ' ', files: [{ path: firstPath }, { path: 42 }, { path }] });
  for (const index of [0, 2]) {
    const sibling = await call('presented/read', { ...coords, index });
    assert.equal(sibling.status, 200);
    assert.deepEqual(await sibling.bytes(), expectedBytes);
  }
  const malformed = await call('presented/read', coords);
  assert.equal(malformed.status, 200);
  assert.equal((await malformed.json()).result.error.code, 'presented/not-found');
  assert.deepEqual(dsh.calls.filter(c => c.method.startsWith('workspaceFiles/')), [
    { method: 'workspaceFiles/readBytes', args: { ...scope, path: firstPath, options: {} } },
    { method: 'workspaceFiles/readBytes', args: { ...scope, options: {} } },
  ]);
  events(8, type, data);
  for (const [method, upstream, code] of [['presented/stat', 'workspaceFiles/stat', 'workspace-file/not-found'], ['presented/read', 'workspaceFiles/readBytes', 'workspace-file/too-large']]) {
    dsh.answers.set(upstream, () => { throw new Error(code); });
    const res = await call(method);
    assert.equal(res.status, 200);
    const body = await res.json(); assert.equal(body.rpcId, 'r'); assert.equal(body.result.ok, false); assert.equal(body.result.error.code, code);
  }
  dsh.calls.length = 0;
  for (const method of ['presented/stat', 'presented/read']) {
    assert.equal((await call(method, coords, scoped)).status, 403);
    for (const invalid of [{ path }, { index: -1 }, { seq: 1.5 }, { index: 0.5 }, { seq: '8' }, { index: 2 ** 53 }, { sessionId: 'x'.repeat(129) }, { seq: undefined }]) {
      assert.equal((await call(method, { ...coords, ...invalid })).status, 400);
    }
  }
  assert.deepEqual(dsh.calls, []);
  for (const [seq, eventType, eventData, index] of [
    [7, type, data, 1], [8, 'user/message', { ...data, text: path }, 1], [8, type, data, 2],
    [8, type, { ...data, callId: '' }, 1], [8, type, { ...data, turn: 0 }, 1], [8, type, { ...data, files: {} }, 0],
    [8, type, { ...data, files: [{ path: '  ' }] }, 0], [8, type, { ...data, files: [{ path, description: 7 }] }, 0],
  ] as const) {
    events(seq, eventType, eventData);
    const res = await call('presented/read', { ...coords, index });
    assert.equal(res.status, 200); assert.equal((await res.json()).result.error.code, 'presented/not-found');
  }
  assert.ok(dsh.calls.every(c => c.method === 'session/events'));
  assert.deepEqual(dsh.calls[0]?.args, { request: { address: { kind: 'session', sessionId: coords.sessionId }, throughSeq: 8, maxMessages: 1 } });
});

test('the owner\'s phone reaches DSH: one sign-in, DSH\'s Host and session cookie, nothing of the phone\'s own', async t => {
  const { dsh, post, owner } = await setup(t);
  const first = await post('/api/session/list', owner, { cookie: 'phone=1' });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { echoed: ENVELOPE, path: '/api/session/list' });
  assert.equal((await post('/api/session/list', owner)).status, 200);
  assert.equal(dsh.logins(), 1, 'one sign-in serves later requests');
  const forwarded = dsh.seen.filter(s => s.path.startsWith('/api/'));
  assert.equal(forwarded.length, 2);
  assert.ok(forwarded.every(s => s.host === new URL(dsh.origin).host && !s.authorization && !s.cookie?.includes('phone=1') && !s.path.includes(owner)), 'the device token and the phone\'s cookies never reach DSH');
});

test('only the owner\'s phone, only with its token in the header, only the API', async t => {
  const { dsh, base, pair, post, owner } = await setup(t);
  assert.equal((await post('/api/session/list', pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] }))).status, 403, 'a phone limited to reading must not get owner access to DSH');
  assert.equal((await post('/api/session/list', pair({ readWorkspaceIds: ['alpha'], executeWorkspaceIds: ['alpha'] }))).status, 403);
  assert.equal((await post('/api/session/list')).status, 401);
  assert.equal((await post(`/api/session/list?dshm_key=${owner}`)).status, 401, 'no query credentials outside the socket');
  assert.equal((await post('/api/session/list', owner, { origin: 'https://example.invalid' })).status, 403, 'no browser surface');
  assert.equal((await fetch(`${base}/dsh/`, { headers: { authorization: `Bearer ${owner}` } })).status, 404);
  assert.equal(dsh.seen.length, 0);
});

test('a full-grant phone cannot reach any Desktop admin handler', async t => {
  const { host, base, owner, dsh } = await setup(t);
  const routes = createMobileAdminRoutes({ state: host.state, configPath: join(host.state.path, 'unused'), dshVersion: 'synthetic', transport: 'direct' });
  const devices = host.state.listDevices();
  for (const route of routes) for (const method of route.methods) await t.test(`${method} ${route.path}`, async () => {
    const res = await fetch(`${base}/dsh${route.path}`, { method, headers: { authorization: `Bearer ${owner}` } });
    assert.equal(res.status, 403);
  });
  assert.deepEqual(dsh.seen, [], 'no sign-in or admin request reached the upstream');
  assert.deepEqual(host.state.listDevices(), devices);
});

test('a full-grant phone cannot relay Desktop admin namespace variants', async t => {
  const { dsh, post, owner } = await setup(t);
  for (const path of ['/api/dsh-anywhere', '/api/dsh-anywhere./pair', '/api/dsh-anywhere-x/status', '/api/DSH-ANYWHERE-x/status']) await t.test(path, async () => {
    assert.equal((await post(path, owner)).status, 403);
  });
  assert.deepEqual(dsh.seen, [], 'no sign-in or admin request reached the upstream');
  const res = await post('/api/session/list', owner);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { echoed: ENVELOPE, path: '/api/session/list' });
});

// The computer's Settings page lists which phone changed which DSH setting or plugin (client/index.js), named as DSH
// Desktop names them: a plugin's own title (its locale files, DSH's meta.title), a provider's display name.
test('a change DSH made is kept with the phone\'s name and DSH\'s own names for it, never its values', async t => {
  const { dsh, host, pair, base, owner } = await setup(t);
  const voice = '@deepseek-ai/dsh-experimental-voice-input-bundle';
  dsh.answers.set('pluginManager/listBundles', () => [{ name: voice, meta: { title: { en: 'Voice input', zh: '语音输入' } } }, { name: '@deepseek-ai/dsh-cua-bundle', meta: { title: { en: 'Computer use' } } }]);
  dsh.answers.set('llm/listConfigurableProviders', () => [{ provider: 'deepseek', displayName: 'DeepSeek', settingsNs: 'llm', settingsPath: ['providers', 'deepseek'] }]);
  dsh.answers.set('pluginManager/setBundleEnabled', () => ({ changed: true, application: 'applied' }));
  dsh.answers.set('credentials/set', () => null);
  dsh.answers.set('settings/mutate', (args: { ns: string }) => { if (args.ns === 'locked') throw new Error('settings/conflict'); return { revision: 4 }; });
  const call = (method: string, args: Record<string, unknown>, token = owner) => fetch(`${base}/dsh/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method, payload: { args } }) });
  assert.equal((await call('session/list', { _request: {} })).status, 200)
  assert.equal((await call('pluginManager/setBundleEnabled', { name: voice, enabled: true })).status, 200)
  assert.equal((await call('credentials/set', { ref: 'DEEPSEEK_API_KEY', value: 'sk-synthetic-secret' })).status, 200)
  assert.equal((await call('settings/mutate', { ns: 'llm', ops: [{ op: 'set', path: ['providers', 'deepseek', 'baseUrl'], value: 'https://secret.invalid' }], expectedRevision: 3 })).status, 200)
  assert.equal((await call('settings/mutate', { ns: 'agent-preset-registry', ops: [{ op: 'set', path: ['selectedDefault'], value: 'secret-preset' }], expectedRevision: 1 })).status, 200)
  // DSH refused this one: nothing changed, so nothing is kept.
  assert.equal((await call('settings/mutate', { ns: 'locked', ops: [{ op: 'set', path: ['x'], value: 1 }], expectedRevision: 1 })).status, 200)
  // A phone allowed only to read is refused before anything is relayed or kept.
  assert.equal((await call('pluginManager/setBundleEnabled', { name: 'x', enabled: false }, pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] }))).status, 403)
  await waitFor(() => host.state.listPhoneChanges().length === 4)
  await new Promise(resolve => setTimeout(resolve, 100))
  const kept = host.state.listPhoneChanges()
  assert.deepEqual(kept.map(({ deviceName, method, target, label }) => ({ deviceName, method, target, label })).sort((a, b) => a.method.localeCompare(b.method) || a.target.localeCompare(b.target)), [
    { deviceName: 'Synthetic phone', method: 'credentials/set', target: 'DEEPSEEK_API_KEY', label: { provider: 'DeepSeek' } },
    { deviceName: 'Synthetic phone', method: 'pluginManager/setBundleEnabled', target: `${voice} on`, label: { title: { en: 'Voice input', zh: '语音输入' } } },
    { deviceName: 'Synthetic phone', method: 'settings/mutate', target: 'agent-preset-registry selectedDefault', label: { defaultAgent: true } },
    { deviceName: 'Synthetic phone', method: 'settings/mutate', target: 'llm providers.deepseek.baseUrl', label: { provider: 'DeepSeek', field: 'baseUrl' } },
  ])
  const all = JSON.stringify(kept)
  assert.ok(!['sk-synthetic-secret', 'secret.invalid', 'secret-preset'].some(v => all.includes(v)), 'no value or key is kept')
  assert.ok(kept.every(c => Number.isFinite(c.at) && c.deviceId.length > 0))
});

// A phone paired to read every workspace but run none sees the computer's settings and plugins (Computer settings on
// the phone shows them without controls); it changes nothing, opens no socket, and a phone limited to some workspaces
// sees none of it.
test('a phone that may only read reads the computer\'s settings and plugins, and changes nothing', async t => {
  const { dsh, base, pair, owner } = await setup(t);
  dsh.answers.set('settings/describe', () => ({ writable: true, hasDocument: true, namespaces: [] }));
  dsh.answers.set('pluginManager/listBundles', () => []);
  const call = (method: string, token: string) => fetch(`${base}/dsh/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method, payload: { args: {} } }) });
  const reader = pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] }), some = pair({ readWorkspaceIds: ['alpha'], executeWorkspaceIds: ['alpha'] });
  assert.equal((await call('settings/describe', reader)).status, 200);
  assert.equal((await call('pluginManager/listBundles', reader)).status, 200);
  for (const method of ['settings/mutate', 'pluginManager/setBundleEnabled', 'pluginManager/removeBundle', 'credentials/set', 'session/list']) assert.equal((await call(method, reader)).status, 403, method);
  assert.equal((await call('settings/describe', some)).status, 403);
  const forwarded = dsh.seen.filter(x => x.path.startsWith('/api/')).map(x => x.path);
  assert.deepEqual(forwarded, ['/api/settings/describe', '/api/pluginManager/listBundles']);
  const socket = new WebSocket(`${base.replace('http', 'ws')}/dsh/api/remote.mux?dshm_key=${reader}`);
  const refused = await new Promise<number>(resolve => { socket.once('unexpected-response', (_r, res) => resolve(res.statusCode ?? 0)); socket.once('open', () => resolve(101)); socket.once('error', () => resolve(0)); });
  assert.equal(refused, 403, 'no socket for a phone that may only read');
  const control = async (token: string) => ((await (await fetch(`${base}/v1/capabilities`, { headers: { authorization: `Bearer ${token}` } })).json()) as { capabilities: { control: boolean } }).capabilities.control;
  assert.equal(await control(reader), false);
  assert.equal(await control(owner), true);
});

// Turning DSH Anywhere off (or removing or updating it) stops the companion while DSH acts, so the change is kept before
// DSH answers: DSH Desktop's page names the phone once DSH Anywhere runs again.
test('a phone turning DSH Anywhere itself off is kept before DSH answers, even when no answer comes back', async t => {
  const { dsh, host, base, owner } = await setup(t);
  dsh.answers.set('pluginManager/setBundleEnabled', () => { throw new Error('operation-error'); });
  const res = await fetch(`${base}/dsh/api/pluginManager/setBundleEnabled`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner}` }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method: 'pluginManager/setBundleEnabled', payload: { args: { name: '@jt-wang/dsh-anywhere', enabled: false } } }) });
  assert.equal(res.status, 200);
  const kept = host.state.listPhoneChanges();
  assert.deepEqual(kept.map(({ deviceName, method, target, label }) => ({ deviceName, method, target, label })), [
    { deviceName: 'Synthetic phone', method: 'pluginManager/setBundleEnabled', target: '@jt-wang/dsh-anywhere off', label: { title: 'DSH Anywhere' } },
  ]);
});

// DSH stops the companion while it acts on some changes (an update or reinstall of DSH Anywhere, a reload of its
// settings), closing the companion's state before the answer comes back. Keeping the change then fails; that must stay
// inside the companion, because an unhandled rejection makes DSH exit its whole host (DSH Desktop 0.2.2-rc.5 crash
// report "database is not open at HostState.recordPhoneChange", companion 0.8.6).
test('a change answered after the grant store closes is withheld without an uncaught error', async t => {
  const { dsh, host, base, owner } = await setup(t);
  const escaped: unknown[] = [];
  const onError = (error: unknown) => { escaped.push(error); };
  process.on('unhandledRejection', onError); process.on('uncaughtException', onError);
  t.after(() => { process.off('unhandledRejection', onError); process.off('uncaughtException', onError); });
  dsh.answers.set('pluginManager/installBundle', () => { host.state.close(); return { changed: true, application: 'applied' }; });
  const res = await fetch(`${base}/dsh/api/pluginManager/installBundle`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner}` }, body: JSON.stringify({ type: 'client-request', rpcId: 'r', method: 'pluginManager/installBundle', payload: { args: { spec: '@jt-wang/dsh-anywhere@0.8.17', options: { expected: { name: '@jt-wang/dsh-anywhere' } } } } }) });
  assert.equal(res.status, 403);
  assert.equal(dsh.calls.find(c => c.method !== 'pluginManager/registries')?.method, 'pluginManager/installBundle', 'the grant store really closed during the install');
  assert.equal(await res.text(), '');
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(escaped, [], 'nothing escapes the companion to DSH');
});

test('an expired DSH session is renewed once and the request still succeeds', async t => {
  const { dsh, post, owner } = await setup(t);
  assert.equal((await post('/api/session/list', owner)).status, 200);
  dsh.rotate();
  assert.equal((await post('/api/session/list', owner)).status, 200);
  assert.equal(dsh.logins(), 2);
});

test('the socket is relayed both ways with DSH\'s cookie; the token may ride its query', async t => {
  const { base, pair, owner } = await setup(t);
  const ws = new WebSocket(`${base.replace('http', 'ws')}/dsh/api/remote.mux?dshm_key=${owner}`);
  t.after(() => ws.terminate());
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const echoed = new Promise<string>(resolve => ws.once('message', data => resolve(String(data))));
  ws.send('ping');
  assert.equal(await echoed, 'echo:ping');
  for (const [token, status] of [[pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] }), 403], ['wrong', 401]] as const) {
    const refused = new WebSocket(`${base.replace('http', 'ws')}/dsh/api/remote.mux?dshm_key=${token}`);
    refused.on('error', () => {}); t.after(() => refused.terminate());
    assert.equal(await new Promise<number>(resolve => refused.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))), status);
  }
});

// Direct listener: Tailcat shares this listener but its transport is not exercised live here.
test('a fresh upstream cookie does not authorize a retry for a downgraded device', async t => {
  const { host, owner, dsh, post } = await setup(t);
  await (await post('/api/session/list', owner)).text(); dsh.rotate();
  const id = host.state.authenticate(owner)!.deviceId;
  dsh.server.prependListener('request', req => {
    if (req.url?.startsWith('/?token=')) {
      const other = new HostState(host.state.path);
      try { other.replaceDeviceGrants(id, { readWorkspaceIds: ['*'], executeWorkspaceIds: [] }); } finally { other.close(); }
    }
  });
  const phone = await post('/api/session/list', owner);
  assert.equal(phone.status, 403); assert.equal(await phone.text(), '');
  assert.equal(dsh.logins(), 2);
  assert.equal(dsh.seen.filter(s => s.path === '/api/session/list').length, 2, 'only warmup and the rejected attempt reached DSH');
});

test('revoking a partially uploaded relay POST refuses it before DSH receives it', async t => {
  const { host, base, owner, dsh } = await setup(t);
  const uploaded = Promise.withResolvers<void>();
  host.server.once('request', req => req.once('data', () => uploaded.resolve()));
  const phone = request(`${base}/dsh/api/session/list`, { method: 'POST', headers: { authorization: `Bearer ${owner}` } });
  const response = once(phone, 'response');
  try {
    phone.write('{'); await uploaded.promise;
    host.state.revokeDevice(host.state.authenticate(owner)!.deviceId, () => {});
    const [res] = await response;
    assert.equal(res.statusCode, 403);
    const body = []; for await (const chunk of res) body.push(chunk);
    assert.equal(Buffer.concat(body).length, 0);
    assert.deepEqual(dsh.seen, []);
  } finally { phone.destroy(); }
});

for (const change of ['revoke', 'downgrade', 'external downgrade', 'reader loses wildcard']) test(`waiting HTTP relay closes upstream after ${change}`, async t => {
  const { host, owner, dsh, post, pair } = await setup(t);
  await (await post('/api/session/list', owner)).text(); // cache the upstream cookie
  const reader = change === 'reader loses wildcard';
  const token = reader ? pair({ readWorkspaceIds: ['*'], executeWorkspaceIds: [] }) : owner;
  dsh.server.removeAllListeners('request');
  const received = once(dsh.server, 'request');
  const phone = post(reader ? '/api/settings/describe' : '/api/session/list', token);
  const [, upstream] = await received;
  const closed = once(upstream, 'close', { signal: AbortSignal.timeout(1500) });
  const id = host.state.authenticate(token)!.deviceId;
  const state = change === 'external downgrade' ? new HostState(host.state.path) : host.state;
  try {
    if (change === 'revoke') state.revokeDevice(id, () => {});
    else state.replaceDeviceGrants(id, { readWorkspaceIds: [reader ? 'alpha' : '*'], executeWorkspaceIds: [] });
    await closed;
    const res = await phone; assert.equal(res.status, 403); assert.equal(await res.text(), '');
  } finally { upstream.destroy(); if (state !== host.state) state.close(); }
});

for (const change of ['downgrade', 'revoke', 'external downgrade']) test(`owner TLS mux terminates both ends after ${change}`, async t => {
  const { host, dsh, base, owner, ca, servername } = await setup(t, true);
  const sockets = [0, 1].map(() => new WebSocket(`${base.replace('https', 'wss')}/dsh/api/remote.mux?dshm_key=${owner}`, { ca, servername }));
  try {
    await Promise.all(sockets.map(ws => once(ws, 'open')));
    for (const ws of sockets) { const echoed = once(ws, 'message'); ws.send('before'); await echoed; }
    const device = host.state.authenticate(owner)!;
    const state = change === 'external downgrade' ? new HostState(host.state.path) : host.state;
    try {
      if (change === 'revoke') state.revokeDevice(device.deviceId, () => {});
      else state.replaceDeviceGrants(device.deviceId, { readWorkspaceIds: ['*'], executeWorkspaceIds: [] });
    } finally { if (state !== host.state) state.close(); }
    if (change !== 'external downgrade') for (const ws of sockets) ws.send('after');
    await waitFor(() => sockets.every(ws => ws.readyState === WebSocket.CLOSED) && dsh.clients.size === 0, 1500);
    for (const ws of sockets) ws.send('after close');
    assert.deepEqual(dsh.frames, ['before', 'before']);
  } finally { for (const ws of sockets) ws.terminate(); }
});

test('downgrade while the upstream WebSocket handshake is in progress prevents a phone upgrade', async t => {
  const { host, dsh, base, owner, ca, servername } = await setup(t, true);
  const device = host.state.authenticate(owner)!;
  let checked = false, opened = false;
  dsh.server.prependOnceListener('upgrade', () => { host.state.replaceDeviceGrants(device.deviceId, { readWorkspaceIds: ['*'], executeWorkspaceIds: [] }); checked = true; });
  const ws = new WebSocket(`${base.replace('https', 'wss')}/dsh/api/remote.mux?dshm_key=${owner}`, { ca, servername });
  ws.on('open', () => { opened = true; }); ws.on('error', () => {});
  try {
    await waitFor(() => checked && ws.readyState === WebSocket.CLOSED && dsh.clients.size === 0, 1500);
    assert.equal(opened, false);
  } finally { ws.terminate(); }
});

test('generated modules: the owner\'s phone gets the root key and a call\'s package', async t => {
  const { base, dsh, owner } = await setup(t);
  const get = (path: string, token?: string) => fetch(`${base}/dsh${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const root = await get('/ui/root.pub', owner);
  assert.equal(root.status, 200); assert.equal(await root.text(), 'root-public-key');
  const pkg = await get(`/ui/package?call=${encodeURIComponent('call/1')}`, owner);
  assert.equal(pkg.status, 200); assert.equal(pkg.headers.get('content-type'), 'application/octet-stream'); assert.equal(await pkg.text(), 'signed-package-bytes');
  assert.equal((await get('/ui/package?call=missing', owner)).status, 404);
  assert.equal((await get('/ui/root.pub')).status, 401);
  assert.equal(dsh.seen.length, 0);
});
