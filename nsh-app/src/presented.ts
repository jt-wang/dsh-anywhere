import { DshError, type Dsh } from './dsh.ts'
import { imageType } from './files.ts'

export interface Stat { name: string; description?: string; bytes?: number; version: string }
export type Mode = 'loading' | 'offline' | 'missing' | 'failed' | 'preview' | 'large' | 'other' | 'old' | 'image'
const MB = 1024 * 1024
export const modeFor = (name: string, bytes = 0): Mode => bytes > 32 * MB ? 'large' : !imageType(name) ? 'other' : bytes > 10 * MB ? 'preview' : 'image'
export const failure = (e: unknown): Mode => e instanceof DshError && ['workspace-file/not-found', 'presented/not-found'].includes(e.code) ? 'missing' : e instanceof DshError && e.code === 'workspace-file/too-large' ? 'large' : 'failed'
export type ImagePreview = { data: Uint8Array; url: string; release: () => void }
type ImageEntry = Omit<ImagePreview, 'release'> & { version: string; refs: number }
const images = new WeakMap<Dsh, Map<string, ImageEntry>>()

// The cache and each mounted card (including its viewer) hold a reference, so eviction cannot break an active image.
function release(entry: ImageEntry) {
  if (--entry.refs === 0) URL.revokeObjectURL(entry.url)
}

export async function readImage(client: Dsh, ref: { sessionId: string; seq: number; index: number }, stat: Stat): Promise<Mode | ImagePreview> {
  let cache = images.get(client)
  if (!cache) images.set(client, cache = new Map())
  const key = JSON.stringify([ref.sessionId, ref.seq, ref.index])
  let entry = cache.get(key)
  if (entry?.version !== stat.version) {
    const { data } = await client.companion<{ data: Uint8Array }>('presented/read', ref)
    if (!(data instanceof Uint8Array)) throw new Error('Expected file bytes')
    const mode = modeFor(stat.name, data.length)
    if (mode !== 'image') return mode
    entry = cache.get(key)
    if (entry?.version !== stat.version) {
      const url = URL.createObjectURL(new Blob([data], { type: imageType(stat.name) }))
      if (entry) release(entry)
      entry = { version: stat.version, data, url, refs: 1 }
    }
  }
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size > 8) {
    const oldest = cache.entries().next().value!
    cache.delete(oldest[0])
    release(oldest[1])
  }
  const image = entry
  image.refs++
  return { data: image.data, url: image.url, release: () => release(image) }
}
