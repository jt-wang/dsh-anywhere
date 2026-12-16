import { expect, open, test } from 'nsh/test'

test('low space blocks preparation until the next computer storage check', async () => {
  const app = await open('./fixtures/speech-settings.tsx', { host: { params: { space: 'low' } } })
  await app.waitFor('text:Downloads go to ~/example-models'); await app.waitFor('text:Free on that disk: 0.5 GB')
  expect(app.texts()).toContain('Free up space on this disk and check again.')
  try { await app.press('id:speech-prepare-local') } catch {}
  expect(app.texts().join('\n').includes('speech/prepare:')).toBe(false)
  await app.press('id:speech-storage-check-local'); await app.waitFor('text:Free on that disk: 1.0 GB')
  await app.press('id:speech-prepare-local'); await app.waitFor('text:Downloading… 120.0 / 241.4 MB')
  expect(app.texts().join('\n')).toContain('speech/prepare:{"providerId":"local"}')
})

test('a missing storage call leaves downloads available', async () => {
  const app = await open('./fixtures/speech-settings.tsx', { host: { params: { space: 'unknown' } } })
  await app.waitFor('text:Free space unknown'); await app.press('id:speech-prepare-local'); await app.waitFor('id:speech-cancel-local')
})

test('configured models only need 2 MB on the download disk, or nothing when voice detection is configured too', async () => {
  const start = (space: string) => open('./fixtures/speech-settings.tsx', { host: { params: { space } } })
  const app = await start('vad')
  await app.waitFor('text:Model folder: /models (set on the computer; the model isn’t downloaded)')
  expect(app.texts()).toContain('Downloads go to /downloads')
  expect(app.texts()).toContain('Only the voice detection model needs downloading (2 MB).')
  expect(app.enabled('id:speech-prepare-local')).toBe(false)
  await app.press('id:speech-storage-check-local'); await app.waitUntil(() => app.enabled('id:speech-prepare-local'))
  await app.press('id:speech-prepare-local'); await app.waitFor('id:speech-cancel-local')
  const both = await start('configured'); await both.waitFor('text:Nothing needs downloading.')
  expect(both.enabled('id:speech-prepare-local')).toBe(true)
  expect(both.shows('id:speech-storage-check-local')).toBe(false)
})

test('a single-source HTTP failure names the source and offers the other; storage failure says what to fix instead', async () => {
  const app = await open('./fixtures/speech-settings.tsx', { locale: 'zh-CN', host: {} })
  await app.press('id:speech-source-local'); await app.press('id:action-speech-source-local-0'); await app.press('id:speech-prepare-local')
  await app.waitFor('text:来源：Hugging Face（huggingface.co）')
  await app.host.send('fixture.failed', { reason: 'http', status: 503, source: 'https://huggingface.co' })
  await app.waitFor('text:下载服务返回 HTTP 503。请稍后重试，或换用其他下载源。'); expect(app.texts()).toContain('尝试国内镜像（hf-mirror.com）')
  expect(app.texts().includes('Synthetic untranslated message')).toBe(false)
  await app.host.send('fixture.failed', { reason: 'network', source: 'https://huggingface.co' })
  await app.waitFor('text:无法连接下载服务。请确认电脑能访问下载源，必要时设置代理后重试。')
  await app.press('id:speech-other-local'); await app.waitFor('text:来源：国内镜像（hf-mirror.com）')
  expect(app.texts().join('\n')).toContain('"downloadSource":"https://hf-mirror.com"')
  await app.host.send('fixture.failed', { reason: 'storage', source: 'https://hf-mirror.com' })
  await app.waitFor('text:无法保存模型。请在电脑上腾出磁盘空间，或检查模型文件夹的写入权限。'); expect(app.shows('id:speech-other-local')).toBe(false)
})

test('a view-only phone can read space but cannot prepare', async () => {
  const app = await open('./fixtures/speech-settings.tsx', { host: { params: { viewOnly: true } } })
  await app.waitFor('text:Free on that disk: 1.0 GB'); try { await app.press('id:speech-prepare-local') } catch {}
  expect(app.texts().join('\n').includes('speech/prepare:')).toBe(false)
})

test('speech settings selects host language, prepares from selected source, and cancels with authoritative state', async () => {
  const app = await open('./fixtures/speech-settings.tsx')
  await app.waitFor('id:speech-language-local')
  expect(app.shows('id:speech-provider')).toBe(false)
  expect(app.shows('id:speech-phase-cloud')).toBe(false)
  await app.press('id:speech-language-local'); await app.waitFor('id:action-speech-language-local-auto-on')
  await app.press('id:action-speech-language-local-zh')
  await app.waitUntil(() => app.texts().some(t => t.includes('speech/configure:{"patch":{"language":"zh"}}')))
  await app.press('id:speech-source-local'); await app.press('id:action-speech-source-local-1')
  await app.press('id:speech-prepare-local')
  await app.waitFor('text:Downloading… 120.0 / 241.4 MB')
  expect(app.texts().some(t => t.includes('"downloadSource":"https://hf-mirror.com"'))).toBe(true)
  await app.press('id:speech-cancel-local'); await app.waitFor('id:speech-prepare-local')
  expect(app.texts().some(t => t.includes('speech/cancelPreparation:{"providerId":"local"}'))).toBe(true)
})

test('lost speech acknowledgement confirms configured language by catalog, but does not silently repeat preparation', async () => {
  const app = await open('./fixtures/speech-settings.tsx')
  await app.waitFor('id:speech-language-local'); await app.press('id:speech-lost')
  await app.press('id:speech-language-local'); await app.press('id:action-speech-language-local-en')
  await app.press('id:speech-language-local'); await app.waitFor('id:action-speech-language-local-en-on')
  await app.press('id:action-speech-language-local-en')
  expect(app.texts().includes('The computer has not confirmed this value. Refresh before trying again.')).toBe(false)
  await app.press('id:speech-prepare-local'); await app.waitFor('id:speech-settings-error')
  expect(app.texts().includes('The computer has not confirmed this value. Refresh before trying again.')).toBe(true)
  expect(app.texts().filter(t => t.includes('speech/prepare')).join('').split('speech/prepare').length).toBe(2)
})

test('the provider chooser offers only host-local providers and configures a supported language', async () => {
  const app = await open('./fixtures/speech-settings.tsx', { host: { params: { multiple: true } } })
  await app.press('id:speech-provider'); await app.waitFor('id:action-speech-provider-local-on')
  expect(app.shows('id:action-speech-provider-cloud')).toBe(false)
  await app.press('id:action-speech-provider-alternate'); await app.waitFor('id:speech-language-alternate')
  expect(app.shows('id:speech-language-local')).toBe(false)
  expect(app.texts().some(t => t.includes('speech/configure:{"patch":{"providerId":"alternate","language":"fr"}}'))).toBe(true)
})

test('a provider waiting for sign-in on the computer says where to sign in, and an unknown state its code, never Preparing or Cancel', async () => {
  const app = await open('./fixtures/speech-settings.tsx')
  await app.waitFor('id:speech-prepare-local')
  await app.press('id:speech-signed-out')
  await app.waitFor('text:Needs a DeepSeek sign-in on your computer (DSH Desktop › Settings › Account)')
  expect(app.texts().includes('Preparing')).toBe(false)
  expect(app.shows('id:speech-cancel-local')).toBe(false)
  expect(app.shows('id:speech-prepare-local')).toBe(false)
  await app.press('id:speech-unknown')
  await app.waitFor('text:Unavailable right now (paused-by-host)')
  expect(app.shows('id:speech-cancel-local')).toBe(false)
})

for (const [failure, title] of [['http/404', 'Voice input is off on your computer'], ['network', 'Can’t reach your computer']]) {
  test(`speech settings recovers from ${failure} with a single action`, async () => {
    const app = await open('./fixtures/speech-settings.tsx', { host: { params: { failure } } })
    await app.waitFor(`text:${title}`)
    expect(app.texts().filter(t => t === title).length).toBe(1)
    expect(app.shows('id:speech-settings')).toBe(false)
    expect(app.texts().some(t => /Unavailable on this host|Could not read computer settings|Cloud is disabled/.test(t))).toBe(false)
    if (failure === 'network') { await app.press('id:speech-online'); await app.press('id:voice-retry') }
    else await app.press('id:voice-enable')
    await app.waitFor('id:speech-prepare-local')
    expect(app.texts()).toContain('Download speech model (about 241 MB, once)')
    expect(app.shows('id:voice-status')).toBe(false)
    expect(app.texts().includes('Try again')).toBe(false)
    if (failure === 'http/404') expect(app.texts().join('\n')).toContain('pluginManager/setBundleEnabled:{"name":"@deepseek-ai/dsh-experimental-voice-input-bundle","enabled":true}')
  })
}
