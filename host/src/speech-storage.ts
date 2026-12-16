import { readFile, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { load } from 'js-yaml';
import { patchSchema } from './profile-patch.ts';

export async function speechStorage(profileDir?: string, disk: (path: string) => Promise<{ bavail: number; bsize: number }> = statfs) {
  const home = homedir();
  const root = profileDir && basename(dirname(profileDir)) === 'profiles' ? dirname(dirname(profileDir)) : process.env.DSH_HOME || join(home, '.dsh');
  const config: { modelDirectory?: unknown; dataRoot?: unknown; vadModelPath?: unknown } = {};
  if (profileDir) for (const file of ['cordis.yml', 'cordis.patch.yml']) {
    try {
      const rows = load(await readFile(join(profileDir, file), 'utf8'), { schema: patchSchema });
      if (Array.isArray(rows)) for (const row of rows) if (row?.name === '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice' && row.config) {
        for (const key of ['modelDirectory', 'dataRoot', 'vadModelPath'] as const) if (Object.hasOwn(row.config, key)) config[key] = row.config[key];
      }
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return {}; }
  }
  const display = (path: string) => path === home || path.startsWith(home + sep) ? '~' + path.slice(home.length) : path;
  const info = {
    configured: config.dataRoot ? 'dataRoot' as const : undefined,
    modelDirectory: typeof config.modelDirectory === 'string' && isAbsolute(config.modelDirectory) ? display(normalize(config.modelDirectory)) : undefined,
    vadConfigured: typeof config.vadModelPath === 'string' && config.vadModelPath.length > 0 || undefined,
  };
  const path = config.dataRoot || join(root, 'speech-to-text', 'sensevoice');
  if (typeof path !== 'string' || !isAbsolute(path)) return info;
  const folder = normalize(path);
  let freeBytes: number | undefined;
  for (let at = folder;; at = dirname(at)) {
    try { const fs = await disk(at); freeBytes = fs.bavail * fs.bsize; break; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || at === dirname(at)) break; }
  }
  return { ...info, freeBytes, folder: display(folder) };
}
