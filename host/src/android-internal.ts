import { createHash, randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import type { ReadStream } from 'node:fs';
import { lstat, open, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HostError } from './errors.ts';
import { privateDirectory } from './private-files.ts';

export interface InternalApk { versionName: string; versionCode: number; sha256: string; bytes: number }

const APK_LIMIT = 512 * 1024 * 1024;
const RELEASE_LIMIT = 4 * 1024;
const ZIP_MAGIC = Buffer.from('PK\x03\x04');
const READ_FILE = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
export const internalSha256 = /^[0-9a-f]{64}$/;
const validVersionName = (name: unknown): name is string => typeof name === 'string' && /^\d+\.\d+\.\d+$/.test(name);
const validVersionCode = (code: unknown): code is number => typeof code === 'number' && Number.isSafeInteger(code) && code > 0;

export function internalDir(statePath: string): string { return join(dirname(statePath), 'android-internal'); }

export async function readInternal(dir: string): Promise<InternalApk | undefined> {
  try {
    const path = join(dir, 'release.json');
    if (!(await lstat(path)).isFile()) return;
    const file = await open(path, READ_FILE);
    let release: unknown;
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > RELEASE_LIMIT) return;
      const buffer = Buffer.alloc(RELEASE_LIMIT + 1);
      const { bytesRead } = await file.read(buffer);
      if (bytesRead !== info.size) return;
      release = JSON.parse(buffer.toString('utf8', 0, bytesRead));
    } finally { await file.close(); }
    if (!release || typeof release !== 'object' || Array.isArray(release) || Object.keys(release).length !== 4) return;
    const { versionName, versionCode, sha256, bytes } = release as Partial<InternalApk>;
    if (!validVersionName(versionName) || !validVersionCode(versionCode) || typeof sha256 !== 'string' || !internalSha256.test(sha256)
      || typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes <= 0 || bytes > APK_LIMIT) return;
    const info = await lstat(join(dir, `${sha256}.apk`));
    if (info.isFile() && info.size === bytes) return { versionName, versionCode, sha256, bytes };
  } catch { /* Missing or invalid releases are not advertised to phones. */ }
}

export async function openInternal(dir: string, sha256: string): Promise<{ meta: InternalApk; stream: ReadStream } | undefined> {
  const meta = await readInternal(dir);
  if (!meta || meta.sha256 !== sha256) return;
  try {
    const file = await open(join(dir, `${meta.sha256}.apk`), READ_FILE);
    try {
      const info = await file.stat();
      // Hand the open descriptor to the stream, not the pathname a publish can unlink.
      if (info.isFile() && info.size === meta.bytes) return { meta, stream: file.createReadStream({ end: meta.bytes - 1 }) };
    } catch (error) { await file.close(); throw error; }
    await file.close();
  } catch { /* The release can change between reading the metadata and opening the APK. */ }
}

export async function publishInternal(dir: string, apkPath: string, versionName: string, versionCode: number): Promise<InternalApk> {
  if (!validVersionName(versionName) || !validVersionCode(versionCode)) throw new HostError('invalid_request');
  await privateDirectory(dir, 'local-setup');
  const lockPath = join(dir, 'publish.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new HostError('publish_busy');
    throw error;
  });
  try {
    return await publishLocked(dir, apkPath, versionName, versionCode);
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

async function publishLocked(dir: string, apkPath: string, versionName: string, versionCode: number): Promise<InternalApk> {
  const previous = await readInternal(dir);
  if (previous && previous.versionCode >= versionCode) throw new HostError('not_newer');
  if (!(await lstat(apkPath)).isFile()) throw new HostError('invalid_request');

  const pendingApk = join(dir, `${randomUUID()}.tmp`);
  const pendingRelease = join(dir, `release-${randomUUID()}.tmp`);
  const source = await open(apkPath, READ_FILE);
  try {
    const info = await source.stat();
    if (!info.isFile() || info.size < ZIP_MAGIC.length || info.size > APK_LIMIT) throw new HostError('invalid_request');
    const hash = createHash('sha256');
    let bytes = 0;
    const measure = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      if ((!bytes && !chunk.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) || bytes + chunk.length > APK_LIMIT) {
        callback(new HostError('invalid_request')); return;
      }
      bytes += chunk.length; hash.update(chunk); callback(null, chunk);
    } });
    await pipeline(source.createReadStream(), measure, createWriteStream(pendingApk, { flags: 'wx', mode: 0o600 }));
    if (bytes !== info.size) throw new HostError('invalid_request');
    const sha256 = hash.digest('hex'), apkName = `${sha256}.apk`;
    const meta = { versionName, versionCode, sha256, bytes };
    const release = JSON.stringify(meta) + '\n';
    if (Buffer.byteLength(release) > RELEASE_LIMIT) throw new HostError('invalid_request');
    await rename(pendingApk, join(dir, apkName));
    await writeFile(pendingRelease, release, { flag: 'wx', mode: 0o600 });
    await rename(pendingRelease, join(dir, 'release.json'));
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() && entry.name !== apkName && (entry.name.endsWith('.apk') || entry.name.endsWith('.tmp'))) await unlink(join(dir, entry.name));
    }
    return meta;
  } finally {
    await source.close();
    await unlink(pendingApk).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await unlink(pendingRelease).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}
