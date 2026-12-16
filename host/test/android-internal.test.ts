import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { internalDir, publishInternal } from '../src/android-internal.ts';
import { runAdminCli } from '../src/cli.ts';
import { startHostServer } from '../src/server.ts';
import type { HostAdapter, HostConfiguration } from '../src/types.ts';

const adapter = { upstreamVersion: 'synthetic', async listSessions() { return []; }, async listPresets() { return []; } } as unknown as HostAdapter;
const metadata = 'android/internal', download = 'android/internal-apk';
const syntheticApk = () => Buffer.concat([Buffer.from('PK\x03\x04'), randomBytes(128)]);
const hash = (apk: Buffer) => createHash('sha256').update(apk).digest('hex');

async function setup(t: TestContext) {
  const dir = realpathSync.native(await mkdtemp(join(tmpdir(), 'android-internal-test-')));
  const configPath = join(dir, 'host.json');
  const config: HostConfiguration = { hostName: 'Synthetic', bind: '127.0.0.1', port: 0, statePath: join(dir, 'host.sqlite'), allowInsecureLoopback: true, workspaces: [{ id: 'alpha', name: 'alpha', path: dir }] };
  await writeFile(configPath, JSON.stringify({ ...config, port: 19445 }), { mode: 0o600 });
  const host = await startHostServer({ config, adapter });
  t.after(async () => { await host.close(); await rm(dir, { recursive: true, force: true }); });
  const { baseUrl } = await host.start();
  const pair = (readWorkspaceIds: string[]) => host.state.consumePairing(host.state.createPairing({ readWorkspaceIds, executeWorkspaceIds: [] }).pairingToken, 'Synthetic phone', () => {});
  const post = (method: string, token?: string, args = {}) => fetch(`${baseUrl}/dsh/companion/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ type: 'client-request', rpcId: 'r1', method, payload: { args } }),
  });
  const publish = async (apk: Buffer, versionCode: number, versionName = '0.1.27') => {
    const apkPath = join(dir, 'synthetic.apk');
    await writeFile(apkPath, apk);
    let out = '', error = '';
    const status = await runAdminCli(['android-internal', '--config', configPath, '--apk', apkPath, '--version-name', versionName, '--version-code', String(versionCode)], {
      out: text => { out += text; }, error: text => { error += text; },
    });
    return { status, out, error };
  };
  return { host, pair, post, publish, dir, releaseDir: internalDir(config.statePath) };
}

test('concurrent publishes leave one complete release and never roll its version back', async t => {
  const { dir, releaseDir, pair, post } = await setup(t);
  const builds = [40, 41].map(code => ({ code, path: join(dir, `${code}.apk`), apk: syntheticApk() }));
  await Promise.all(builds.map(b => writeFile(b.path, b.apk)));
  const results = await Promise.allSettled(builds.map(b => publishInternal(releaseDir, b.path, '0.1.27', b.code)));
  const winners = builds.filter((_, i) => results[i].status === 'fulfilled');
  assert.equal(winners.length, 1);
  for (const r of results) if (r.status === 'rejected') {
    assert.equal(r.reason.status, 409);
    assert.ok(['publish_busy', 'not_newer'].includes(r.reason.code));
  }
  const winner = winners[0], sha256 = hash(winner.apk);
  await assert.rejects(publishInternal(releaseDir, winner.path, '0.1.27', 39), { code: 'not_newer' });
  assert.deepEqual((await readdir(releaseDir)).sort(), [`${sha256}.apk`, 'release.json']);
  assert.deepEqual(JSON.parse(await readFile(join(releaseDir, 'release.json'), 'utf8')),
    { versionName: '0.1.27', versionCode: winner.code, sha256, bytes: winner.apk.length });
  assert.deepEqual(await readFile(join(releaseDir, `${sha256}.apk`)), winner.apk);
  const response = await post(download, pair(['*']).deviceToken, { sha256 });
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), winner.apk);
});

test('only a currently paired device with all-workspace read access can check for or download an internal APK', async t => {
  const { host, pair, post } = await setup(t);
  const scoped = pair(['alpha']), owner = pair(['*']);
  for (const [method, args] of [[metadata, {}], [download, { sha256: 'a'.repeat(64) }]] as const) {
    assert.equal((await post(method, undefined, args)).status, 401);
    assert.equal((await post(method, 'wrong-token', args)).status, 401);
    assert.equal((await post(method, scoped.deviceToken, args)).status, 403);
  }
  const response = await post(metadata, owner.deviceToken);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 'server-response', rpcId: 'r1', result: { ok: true, value: { available: false } } });
  assert.equal(host.state.revokeDevice(owner.deviceId, () => {}), true);
  assert.equal((await post(metadata, owner.deviceToken)).status, 401);
  assert.equal((await post(download, owner.deviceToken, { sha256: 'a'.repeat(64) })).status, 401);
});

test('the companion offers only the current published APK and orders builds by versionCode', async t => {
  const { pair, post, publish } = await setup(t);
  const { deviceToken } = pair(['*']);
  const first = syntheticApk(), current = syntheticApk(), sha256 = hash(current);
  const publishedFirst = await publish(first, 32);
  assert.equal(publishedFirst.status, 0, publishedFirst.error);
  const publishedCurrent = await publish(current, 33);
  assert.equal(publishedCurrent.status, 0, publishedCurrent.error);
  const expected = { versionName: '0.1.27', versionCode: 33, sha256, bytes: current.length };
  assert.deepEqual(JSON.parse(publishedCurrent.out), expected);

  for (const [code, name] of [[33, '0.1.27'], [32, '0.1.27'], [31, '0.1.28']] as const) {
    const rejected = await publish(syntheticApk(), code, name);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.error, /not_newer/);
  }
  const badFile = await publish(Buffer.from('not an APK'), 34);
  assert.notEqual(badFile.status, 0);
  assert.match(badFile.error, /invalid_request/);

  const meta = await post(metadata, deviceToken);
  assert.equal(meta.status, 200);
  assert.deepEqual((await meta.json()).result, { ok: true, value: { available: true, ...expected } });
  const response = await post(download, deviceToken, { sha256 });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.equal(response.headers.get('content-length'), String(current.length));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), current);

  const old = await post(download, deviceToken, { sha256: hash(first) });
  assert.equal(old.status, 200);
  assert.deepEqual((await old.json()).result, { ok: false, error: { code: 'android-internal/changed', message: 'The computer has a different internal build now. Check again.' } });
  for (const args of [{ sha256, path: '/etc/passwd' }, { sha256: '../x' }]) {
    const invalid = await post(download, deviceToken, args);
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, 'invalid_request');
  }
});

test('publishing a new APK leaves the opened download intact, but revocation interrupts a download', async t => {
  const { host, pair, post, publish } = await setup(t);
  const { deviceId, deviceToken } = pair(['*']);
  // More than the loopback socket can buffer while the client is not reading.
  const first = Buffer.concat([syntheticApk(), Buffer.alloc(8 * 1024 * 1024)]);
  const next = Buffer.concat([syntheticApk(), Buffer.alloc(8 * 1024 * 1024)]);
  const publishedFirst = await publish(first, 32);
  assert.equal(publishedFirst.status, 0, publishedFirst.error);
  const opened = await post(download, deviceToken, { sha256: hash(first) });
  assert.equal(opened.status, 200);
  const publishedNext = await publish(next, 33);
  assert.equal(publishedNext.status, 0, publishedNext.error);
  assert.deepEqual(Buffer.from(await opened.arrayBuffer()), first);

  const revoked = await post(download, deviceToken, { sha256: hash(next) });
  assert.equal(revoked.status, 200);
  assert.equal(host.state.revokeDevice(deviceId, () => {}), true);
  await assert.rejects(revoked.arrayBuffer());
});
