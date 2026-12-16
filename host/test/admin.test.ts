import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createMobileAdminRoutes } from '../src/admin.ts';
import { loadConfiguration } from '../src/config.ts';
import { setupTailcat } from '../src/setup-tailcat.ts';
import { HostState } from '../src/state.ts';

test('Settings grant replaces execute access for active phones only', async t => {
  const dir = realpathSync.native(await mkdtemp(join(tmpdir(), 'dsh-anywhere-grant-')));
  const configPath = join(dir, 'host', 'host.json');
  let state: HostState | undefined;
  t.after(async () => { state?.close(); await rm(dir, { recursive: true, force: true }); });
  await setupTailcat({ configPath, port: 19445, dshVersion: '0.2.1-alpha.1', hostName: 'Synthetic Mac' });
  state = new HostState((await loadConfiguration(configPath)).statePath);
  const readOnly = { readWorkspaceIds: ['alpha'], executeWorkspaceIds: [] };
  const readWrite = { readWorkspaceIds: ['alpha'], executeWorkspaceIds: ['alpha'] };
  const scoped = { readWorkspaceIds: ['alpha'], executeWorkspaceIds: [] };
  const { deviceId } = state.consumePairing(state.createPairing(scoped).pairingToken, 'Synthetic phone', () => {});
  const routes = createMobileAdminRoutes({ state, configPath, dshVersion: '0.2.1-alpha.1', transport: 'tailcat' });
  const route = routes.find(route => route.path === '/api/dsh-anywhere/grant');
  assert.ok(route, 'grant is registered');
  assert.deepEqual(route.methods, ['POST']);
  const call = async (body: string) => {
    const response = await route.fetch(new Request('http://dsh.test/api/dsh-anywhere/grant', { method: 'POST', body }));
    return { status: response.status, body: await response.json() };
  };

  for (const body of ['{', 'null', '[]', JSON.stringify({ deviceId }), JSON.stringify({ deviceId, allowChanges: 'true' }),
    JSON.stringify({ deviceId: 'not-a-uuid', allowChanges: true }), JSON.stringify({ deviceId, allowChanges: true, extra: 1 })]) {
    assert.equal((await call(body)).status, 400, body);
  }
  assert.deepEqual(state.getDevice(deviceId)?.grants, scoped, 'invalid requests leave grants alone');

  for (const [allowChanges, grants] of [[true, readWrite], [false, readOnly]] as const) {
    assert.deepEqual(await call(JSON.stringify({ deviceId, allowChanges })), { status: 200, body: { grants } });
    assert.deepEqual(state.getDevice(deviceId)?.grants, grants);
  }
  const revoke = routes.find(route => route.path === '/api/dsh-anywhere/revoke');
  assert.ok(revoke);
  assert.equal((await revoke.fetch(new Request('http://dsh.test/api/dsh-anywhere/revoke', { method: 'POST', body: JSON.stringify({ deviceId }) }))).status, 200);
  assert.deepEqual(await call(JSON.stringify({ deviceId, allowChanges: true })), {
    status: 404, body: { error: { code: 'not_found', message: 'That phone is not active.' } },
  });
});
