import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = '@jt-wang/dsh-anywhere';
const registry = '--registry=https://registry.npmjs.org/';
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/;
const { version } = JSON.parse(readFileSync(new URL('../host/package.json', import.meta.url), 'utf8'));
const declaration = integrity => `export const REQUIRED_COMPANION: { version: string; integrity?: string } = { version: '${version}', integrity: '${integrity}' }`;

function registryIntegrity() {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'required-companion-'));
  try {
    const npm = process.env.REQUIRED_COMPANION_NPM ? resolve(process.env.REQUIRED_COMPANION_NPM) : 'npm';
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)));
    Object.assign(env, {
      HOME: cwd,
      npm_config_cache: join(cwd, 'cache'),
      npm_config_userconfig: join(cwd, 'empty.npmrc'),
      npm_config_globalconfig: join(cwd, 'global.npmrc'),
    });
    writeFileSync(env.npm_config_userconfig, '');
    function run(args, stdio = 'inherit') {
      const result = spawnSync(npm, args, { cwd, env, stdio, encoding: 'utf8' });
      if (result.error) throw result.error;
      return result;
    }

    const spec = `${pkg}@${version}`;
    const metadata = run(['view', spec, 'dist.integrity', 'dist.attestations', '--json', registry], 'pipe');
    let dist;
    if (metadata.status === 0) {
      try { dist = JSON.parse(metadata.stdout); } catch { /* Missing or invalid registry metadata. */ }
    } else if (metadata.stderr) {
      process.stderr.write(metadata.stderr);
    }
    const integrity = dist?.['dist.integrity'];
    if (typeof integrity !== 'string' || !integrityPattern.test(integrity)) {
      throw new Error(`companion ${version} is not on npm: publish it to npm first (docs/RELEASE.md B)`);
    }
    if (!dist['dist.attestations']?.url) throw new Error(`companion ${version} has no npm provenance (dist.attestations)`);

    for (const args of [
      ['init', '-y'],
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', registry, spec],
      ['audit', 'signatures', registry],
    ]) {
      const result = run(args);
      if (result.status !== 0) throw new Error(`npm ${args.join(' ')} failed (${result.signal ?? `exit ${result.status}`})`);
    }
    return integrity;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (!['write', 'check'].includes(command) || (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1]))) {
    throw new Error('usage: node tools/required-companion.mjs <write|check> [--out <file>]');
  }
  const out = args[1] ?? fileURLToPath(new URL('../nsh-app/src/required-companion.ts', import.meta.url));
  if (command === 'write') {
    const integrity = registryIntegrity();
    writeFileSync(out, `// The companion this app needs, pinned at build time by tools/required-companion.mjs write (docs/RELEASE.md):
// its npm version and dist.integrity. Without an integrity (development builds) the phone does not install it.
${declaration(integrity)}\n`);
  } else {
    const source = readFileSync(out, 'utf8').replace(/^(?:\/\/[^\n]*\n)*/, '').trim();
    const integrity = source.match(/integrity: '([^']+)'/)?.[1];
    if (!integrity || !integrityPattern.test(integrity) || source !== declaration(integrity)) {
      throw new Error(`expected a pin for companion ${version} with a valid sha512 integrity: ${out}`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
