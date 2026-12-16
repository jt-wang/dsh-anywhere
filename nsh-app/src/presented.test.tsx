import { expect, open, test } from 'nsh/test'
import { png, zip } from './fixtures/presented/sample.ts'
import type { Dsh } from './dsh.ts'
import { readImage, type ImagePreview } from './presented.ts'

async function withPreviewCache(run: (load: (index: number, version?: string, hold?: boolean) => Promise<ImagePreview>, revoked: string[]) => Promise<void>) {
  const client = { companion: async () => ({ data: new Uint8Array([1]) }) } as unknown as Dsh
  const revoke = URL.revokeObjectURL, revoked: string[] = [], created = new Set<string>()
  URL.revokeObjectURL = url => { revoked.push(url); revoke.call(URL, url) }
  try {
    await run(async (index, version = 'first', hold = false) => {
      const result = await readImage(client, { sessionId: 'sample', seq: 4, index }, { name: 'chart.png', version })
      if (typeof result === 'string') throw new Error('Expected image preview')
      created.add(result.url)
      if (!hold) result.release()
      return result
    }, revoked)
  } finally {
    URL.revokeObjectURL = revoke
    for (const url of created) if (!revoked.includes(url)) revoke.call(URL, url)
  }
}

test('the ninth preview revokes the least recently used URL and keeps the other eight', async () => {
  await withPreviewCache(async (load, revoked) => {
    const urls: string[] = []
    for (let index = 0; index < 8; index++) urls.push((await load(index)).url)
    expect((await load(0)).url).toBe(urls[0])
    urls.push((await load(8)).url)
    expect(revoked).toEqual([urls[1]])
    for (const index of [0, 2, 3, 4, 5, 6, 7, 8]) expect((await load(index)).url).toBe(urls[index])
    expect(revoked).toEqual([urls[1]])
  })
})

test('a new version replaces and revokes the old preview at the same event reference', async () => {
  await withPreviewCache(async (load, revoked) => {
    const old = await load(0), unrelated = await load(1), current = await load(0, 'second')
    expect(current.url === old.url).toBe(false)
    expect(revoked).toEqual([old.url])
    expect((await load(0, 'second')).url).toBe(current.url)
    expect((await load(1)).url).toBe(unrelated.url)
  })
})

test('an evicted preview stays valid until the card and viewer release it', async () => {
  await withPreviewCache(async (load, revoked) => {
    const visible = await load(0, 'first', true)
    for (let index = 1; index <= 8; index++) await load(index)
    expect(revoked).toEqual([])
    visible.release()
    expect(revoked).toEqual([visible.url])
  })
})

const fixture = (scenario = 'Ready', extra = {}) => open('./fixtures/presented/App.tsx', { locale: 'en-US', host: { params: { scenario }, handlers: { 'presented.share': null, 'presented.saveImage': null, 'voice.settings': null } }, ...extra })
test('presented bytes open in the viewer, save to photos and share; the archive shares on tap', async () => {
  const app = await fixture()
  await app.waitFor('id:presented-image'); await app.waitFor('id:copy-reply')
  expect(app.texts()).toContain('Colour study')
  expect(app.texts()).toContain('985 B')
  await app.press('id:presented-0'); await app.waitFor('text:Save to Photos'); await app.press('text:Save to Photos'); await app.waitFor('text:Saved to Photos')
  await app.press('text:Share'); await app.waitUntil(() => app.host.calls().some(c => c.name === 'presented.share'))
  await app.press('text:Close'); await app.press('id:presented-1'); await app.waitUntil(() => app.host.calls().filter(c => c.name === 'presented.share').length === 2)
  const img = { name: 'chart.png', mediaType: 'image/png', data: png }
  expect(app.host.calls().filter(c => c.name.startsWith('presented.')).map(c => [c.name, c.data])).toEqual([['presented.saveImage', img], ['presented.share', img], ['presented.share', { name: 'archive.zip', mediaType: 'application/zip', data: zip }]])
})

for (const [scenario, text] of [['Loading','Loading…'], ['Missing','This file was moved or deleted on the computer'], ['Preview limit','Too large to preview'], ['Send limit','Too large to send to the phone (41.9 MB). Open it on the computer.'], ['Old companion','This file needs a newer version of DSH Anywhere on your computer.']]) test(`presented: ${scenario}`, async () => {
  const app = await fixture(scenario); await app.waitFor('text:chart.png'); await app.waitFor(`text:${text}`)
  if (scenario === 'Old companion') {
    await app.press('id:presented-0 >> role:button[Update]'); await app.waitFor('text:Update DSH Anywhere on your computer to 0.8.17?')
    await app.press('id:action-no'); await app.waitFor('id:presented-0 >> role:button[Update]')
    await app.press('id:presented-0 >> role:button[Update]'); await app.press('id:action-yes'); await app.waitFor('id:presented-image')
  }
  if (scenario === 'Preview limit') { await app.press('id:presented-0 >> role:button[Share]'); await app.waitUntil(() => app.host.calls().some(c => c.name === 'presented.share')) }
})

for (const [update, reason] of [
  ['restart','The new version is installed. It loads when DeepSeek Harness restarts. Restarting stops running tasks. On the computer, quit DeepSeek Harness and open it again.'],
  ['download','Download failed. Check the computer’s internet connection and try again.'],
  ['verify','The installed package didn’t match what this app expects, so DSH Anywhere was turned off on the computer. Run this command on the computer to put 0.8.16 back, then turn DSH Anywhere on in DeepSeek Harness Plugins.'],
  ['verifyOpen','The installed package didn’t match what this app expects, and DSH Anywhere couldn’t confirm it was turned off. In DeepSeek Harness Plugins, turn DSH Anywhere off, run this command on the computer to put 0.8.16 back, then turn it on.'],
  ['mismatch','The package on npm didn’t match what this app expects, so nothing was installed. 0.8.16 keeps running.'],
  ['disk','Not enough disk space on the computer. Free up space and try again.'],
  ['override','DeepSeek Harness on this computer uses a package registry other than its defaults, so the phone can’t check what it installs. Run this command on the computer.'],
  ['refused','update_version_refused'], ['notBack','dsh plugin --profile desktop add @jt-wang/dsh-anywhere@0.8.16'],
  ['readOnly','This phone can only view. Run this command on the computer.'], ['command','Run this command on the computer to update DSH Anywhere.'], ['offline','Connect to your computer first.'],
] as const) test(`file update: ${update}`, async () => {
  const app = await fixture('Old companion', { host: { params: { update, pollMs: 5, timeoutMs: 80 } } })
  if (!['readOnly','command','offline'].includes(update)) {
    await app.waitFor('id:presented-0 >> role:button[Update]'); await app.press('id:presented-0 >> role:button[Update]'); await app.press('id:action-yes')
  }
  await app.waitFor(`text:${reason}`)
  if (update === 'restart') { await app.waitFor('id:action-close'); await app.press('id:action-close'); await app.waitFor(`text:${reason}`) }
  if (['command','readOnly','notBack','override','verify','verifyOpen'].includes(update)) expect(app.texts()).toContain('Copy command')
  if (update === 'mismatch') expect(app.texts()).not.toContain('Copy command')
  if (update === 'verify' || update === 'verifyOpen') expect(app.texts()).toContain('dsh plugin --profile desktop add @jt-wang/dsh-anywhere@0.8.16')
})

test('a denied save explains photo access and opens the system settings', async () => {
  const app = await fixture('Ready', { host: { handlers: { 'presented.saveImage': () => { throw new Error('presented/denied') }, 'voice.settings': null } } })
  await app.waitFor('id:presented-image'); await app.press('id:presented-0'); await app.press('text:Save to Photos')
  await app.waitFor('text:Allow photo access in Settings to save this image.'); await app.press('text:Settings')
  await app.waitUntil(() => app.host.calls().some(c => c.name === 'voice.settings'))
})

test('retry loads the missing preview; non-images have an open or share hint', async () => {
  const app = await fixture('Failed'); await app.waitFor('text:Couldn’t load this file'); await app.press('id:presented-0 >> role:button[Try again]'); await app.waitFor('id:presented-image'); await app.waitFor('text:Tap to share or open in another app')
})

test('stat and read send only the event reference, never a path', async () => {
  const args: unknown[] = [], api = 'http://127.0.0.1:40001/dsh/companion/presented/'
  const capture = (req: any) => { const ref = JSON.parse(req.body).payload.args; args.push(ref); return ref }
  const app = await fixture('Ready', { host: { params: { external: true } }, network: {
    'GET http://127.0.0.1:40001/v1/capabilities': { body: { capabilities: { presented: true } } },
    [`POST ${api}stat`]: (req: any) => ({ body: { result: { ok: true, value: { name: capture(req).index ? 'archive.zip' : 'chart.png', bytes: 20, version: 'v' } } } }),
    [`POST ${api}read`]: (req: any) => { capture(req); return { body: { result: { ok: false, error: { code: 'presented/not-found' } } } } },
  } }); await app.waitFor('text:This file was moved or deleted on the computer'); await app.waitFor('text:Tap to share or open in another app')
  expect(args).toHaveLength(3); expect(args.every((r: any) => Object.keys(r).sort().join() === 'index,seq,sessionId' && r.seq === 4 && r.sessionId === 'Ready')).toBe(true)
})
