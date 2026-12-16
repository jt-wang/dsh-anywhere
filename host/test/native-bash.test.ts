import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

// Supply an already-audited runtime explicitly; ordinary host tests need no DSH installation.
const runtime = process.env.DSH_ANYWHERE_RUNTIME;
for (const mode of ['workspace-write', 'read-only']) {
  test(`native DSH bash ${mode}: approval controls actual marker deletion`,
    { skip: !runtime || process.platform !== 'darwin', timeout: 60000 }, () => {
      assert.equal(JSON.parse(fs.readFileSync(path.join(runtime!, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version, '0.2.3-alpha.2');
      const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'native-bash-')));
      try {
        const home = path.join(scratch, 'home'), sample = path.join(scratch, 'Sample'), tmp = path.join(scratch, 'tmp');
        for (const dir of [home, sample, tmp]) fs.mkdirSync(dir, { mode: 0o700 });
        const fixture = fileURLToPath(new URL('./fixtures/native-bash.mjs', import.meta.url));
        const r = spawnSync(process.execPath, ['--permission', '--allow-addons', '--allow-child-process',
          '--allow-fs-read=' + runtime, '--allow-fs-read=' + scratch, '--allow-fs-read=' + fixture,
          '--allow-fs-read=' + path.dirname(process.execPath), '--allow-fs-read=/dev/null',
          '--allow-fs-write=' + scratch, '--allow-fs-write=/dev/null', fixture, runtime!, sample, mode], {
          cwd: scratch, timeout: 50000, encoding: 'utf8', maxBuffer: 1024 * 1024,
          env: { HOME: home, USERPROFILE: home, DSH_HOME: path.join(home, '.dsh'), TMPDIR: tmp,
            XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home, XDG_STATE_HOME: home,
            PATH: '/usr/bin:/bin:/usr/sbin', DSH_TELEMETRY_DISABLED: '1' },
        });
        // Child stdout contains only synthetic structured evidence; never forward native stderr.
        const rows = (r.stdout ?? '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
        assert.equal(r.status, 0, JSON.stringify({ status: r.status, signal: r.signal, error: r.error?.code, rows }));
        assert.equal(rows.length, mode === 'read-only' ? 2 : 1);
        assert(rows.every(row => !row.failed && row.removed === row.allowed));
        if (mode === 'read-only') assert.deepEqual(rows.map(row => row.allowed), [false, true]);
      } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
    });
}
