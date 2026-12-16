// Settings › Plugins on your computer (src/plugins.tsx): DSH Desktop's plugins, changed from the phone.
import { expect, open, test, type App } from 'nsh/test'
import { computerDsh, ORIGIN, SELF, VOICE } from './fixtures/computer-dsh.ts'

const start = (params: Record<string, unknown> = {}, locale = 'en-US') => open('./fixtures/plugins/App.tsx', { locale, host: { params, handlers: { 'fixture.rpc': null } } })
// What the page asked the computer to change: its reads (the list, versions, settings) are not changes.
const writes = (app: App) => app.host.posts().filter(p => p.name === 'fixture.rpc').map(p => (p.data as { name: string }).name).filter(n => n.startsWith('pluginManager/') && !/\/list/.test(n))

async function linked(options: Parameters<typeof computerDsh>[0], auto?: boolean) {
  const fake = computerDsh({ selfVersion: '0.8.17', pluginUpdates: 1, ...options })
  const app = await open('./fixtures/connected/App.tsx', { locale: 'en-US', network: fake.network, storage: { prefs: JSON.stringify({ autoUpdatePlugins: auto }) }, host: { handlers: {
    'link.state': { paired: true, origin: ORIGIN, token: 'synthetic-device-token' }, 'link.path': { kind: 'direct' }, 'network.state': { online: true }, 'app.state': { active: true }, 'app.info': { version: '0.1.27', build: '28' }, 'notify.watch': null, 'notify.clear': null, 'notify.permission': { granted: true }, haptic: null,
  } } })
  await app.waitFor('id:more')
  const calls = (method: string) => fake.calls.filter(c => c.method === `pluginManager/${method}`).map(c => c.args)
  const openComputer = async () => { await app.press('id:more'); await app.press('text:Settings'); await app.press('id:settings-computer'); await app.waitFor('id:computer-plugins') }
  return { app, calls, openComputer }
}
const rowUpdate = 'id:plugin-dsh-experimental-voice-input-bundle-update'
test('checks registry plugins after linking, excludes the companion and updates only the confirmed row from its listed registry', async () => {
  const { app, calls, openComputer } = await linked({})
  await app.waitUntil(() => calls('listVersions').length >= 2)
  expect(calls('listVersions').some(a => a.name === SELF)).toBe(false)
  expect(calls('updateBundle')).toEqual([])
  await openComputer(); await app.waitFor('id:computer-plugins-update-dot'); await app.press('id:computer-plugins')
  await app.waitFor('text:0.1.0 → 0.2.0'); expect(app.shows('id:plugin-dsh-cua-bundle-update')).toBe(false)
  await app.press(rowUpdate); await app.press('id:action-yes'); await app.waitFor('text:Updated to 0.2.0')
  expect(calls('updateBundle')).toEqual([{ name: VOICE, version: '0.2.0', options: { registry: 'https://registry.example/plugins/' } }])
  await app.back(); await app.waitFor('id:computer-plugins'); expect(app.shows('id:computer-plugins-update-dot')).toBe(false)
})

test('Update all waits for each answer and asks once', async () => {
  const { app, calls, openComputer } = await linked({ pluginUpdates: 2, updateDelay: 900 })
  await openComputer(); await app.press('id:computer-plugins'); await app.waitFor('text:Updates available: 2'); await app.press('id:plugins-update-all'); await app.press('id:action-yes')
  await app.waitUntil(() => calls('updateBundle').length > 0); expect(calls('updateBundle').map(a => a.name)).toEqual([VOICE])
  await app.waitFor('text:Updated to 0.3.0'); expect(calls('updateBundle').map(a => a.name)).toEqual([VOICE, '@deepseek-ai/dsh-cua-bundle'])
})

test('a view-only phone sees installed versions only, makes no registry query and shows no update controls or dot', async () => {
  const { app, calls, openComputer } = await linked({ control: false }, true)
  await openComputer(); expect(app.shows('id:computer-plugins-update-dot')).toBe(false)
  await app.press('id:computer-plugins'); await app.waitFor('text:0.1.0')
  for (const id of [rowUpdate, 'id:plugins-update-all', 'id:plugins-auto-update']) expect(app.shows(id)).toBe(false)
  expect(app.texts().some(t => t.includes('→'))).toBe(false); expect(calls('listVersions')).toEqual([]); expect(calls('updateBundle')).toEqual([])
})

for (const mode of ['idle', 'running', 'no-hmr']) test(`automatic updates need confirmed hot reload and idle sessions: ${mode}`, async () => {
  const { app, calls, openComputer } = await linked({ pluginUpdates: 2, running: mode === 'running', noHmr: mode === 'no-hmr' }, true)
  await openComputer(); await app.press('id:computer-plugins'); await app.waitFor('text:Updates available: 2')
  expect(calls('updateBundle')).toEqual([])
  await app.press(rowUpdate); await app.press('id:action-yes')
  if (mode === 'idle') await app.waitFor('text:Updated to 0.3.0')
  else { await app.waitFor('text:Updates available: 1'); await app.wait(300) }
  expect(calls('updateBundle').map(a => a.name)).toEqual(mode === 'idle' ? [VOICE, '@deepseek-ai/dsh-cua-bundle'] : [VOICE])
})

test('an unanswered automatic update keeps its row note and does not retry when Plugins checks again', async () => {
  const { app, calls, openComputer } = await linked({ pluginUpdates: 2, lostUpdate: true }, true)
  await openComputer(); await app.press('id:computer-plugins'); await app.waitFor(rowUpdate)
  await app.press(rowUpdate); await app.press('id:action-yes'); await app.waitFor('text:Couldn’t confirm how the update ended. Open this page again to see the version.')
  await app.back(); await app.press('id:computer-plugins'); await app.waitFor('id:plugin-dsh-cua-bundle-update')
  expect(calls('updateBundle').map(a => a.name)).toEqual([VOICE, '@deepseek-ai/dsh-cua-bundle'])
})

test('lists the plugins in DSH Desktop\'s groups, by their own names, with what each is', async () => {
  const app = await start()
  await app.waitFor('id:plugin-dsh-experimental-voice-input-bundle')
  expect(app.texts()).toContain('Extensions')
  expect(app.texts()).toContain('Voice input')
  expect(app.texts()).toContain('Not installed (available version: 0.2.2)')
  expect(app.texts()).toContain('More plugins')
  expect(app.texts()).toContain('Computer use')
  expect(app.texts()).toContain('Transcribe recordings locally with SenseVoice; first use requires installing dependencies.')
})

test('no plugin shows its package id, also in a language DSH\'s bundles lack or when DSH has no metadata for one', async () => {
  for (const [locale, voice, cua] of [['en-US', 'Voice input', 'Computer use'], ['ko-KR', '음성 입력', '컴퓨터 사용'], ['zh-Hant-TW', '語音輸入', 'Computer Use']]) {
    const app = await start({}, locale)
    await app.waitFor('id:plugin-dsh-cua-bundle')
    expect(app.texts()).toContain(voice)
    expect(app.texts()).toContain(cua)
    expect(app.texts().filter(t => /dsh-|@deepseek-ai/.test(t))).toEqual([])
  }
})

test('turning a shipped plugin on changes the computer at once and reads the answer back', async () => {
  const app = await start()
  await app.press('id:plugin-dsh-experimental-voice-input-bundle-switch')
  await app.waitUntil(() => writes(app).length === 1)
  expect(writes(app)).toEqual(['pluginManager/setBundleEnabled'])
  expect(app.shows('id:action-sheet')).toBe(false)
})

test('installing a plugin and turning one off ask first; Cancel changes nothing', async () => {
  const app = await start()
  await app.press('id:plugin-dsh-experimental-auto-review-switch'); await app.waitFor('id:action-yes')
  expect(app.texts()).toContain('Install Auto authorization review?')
  expect(app.texts()).toContain('Auto authorization review 0.2.2 downloads to DSH Desktop on your computer and turns on.')
  expect(app.texts()).toContain('Install Auto authorization review')
  await app.press('id:action-no'); await app.wait(300)
  expect(writes(app)).toEqual([])
  await app.press('id:plugin-dsh-experimental-auto-review-switch'); await app.press('id:action-yes')
  await app.waitUntil(() => writes(app).length === 1)
  expect(writes(app)).toEqual(['pluginManager/installBundle'])
  await app.press('id:plugin-dsh-cua-bundle-switch'); await app.waitFor('id:action-yes')
  expect(app.texts()).toContain('Turn off Computer use?')
  expect(app.texts()).toContain('Turn off Computer use')
  await app.press('id:action-yes')
  await app.waitUntil(() => writes(app).length === 2)
})

test('a change that needs a restart, or that fails, says so on its row', async () => {
  const restart = await start({ answer: 'restart' })
  await restart.press('id:plugin-dsh-experimental-voice-input-bundle-switch')
  await restart.waitFor('text:Done. Restart DSH Desktop on your computer to finish.')
  const failed = await start({ answer: 'fail' })
  await failed.press('id:plugin-dsh-experimental-voice-input-bundle-switch')
  await failed.waitFor('text:This plugin doesn’t work with the DSH Desktop version on your computer. Update DSH Desktop, then try again.')
  expect(failed.texts().filter(t => t.includes('incompatible-version'))).toEqual([])
  const unknown = await start({ answer: 'fail', code: 'operation-error' })
  await unknown.press('id:plugin-dsh-experimental-voice-input-bundle-switch')
  await unknown.waitFor('text:Your computer couldn’t make the change. Try again, or open Plugins in DSH Desktop to see why.')
  expect(unknown.texts().filter(t => t.includes('operation-error'))).toEqual([])
})

test('a phone that only reads, an old DSH and an unreachable computer each say why; the last can try again', async () => {
  const readOnly = await start({ mode: 'forbidden' })
  await readOnly.waitFor('id:plugins-readOnly')
  expect(readOnly.texts()).toContain('This phone can only view')
  expect(readOnly.texts().some(t => t.startsWith('This phone can read chats but can’t see or change your computer’s plugins'))).toBe(true)
  expect(readOnly.shows('id:plugins-view-only')).toBe(false)
  expect(readOnly.shows('id:plugins-retry')).toBe(false)
  const old = await start({ mode: 'old' })
  await old.waitFor('id:plugins-unsupported')
  expect(old.texts()).toContain('This DSH Desktop can’t manage plugins from a phone')
  expect(old.texts()).toContain('Update DSH Desktop on your computer to 0.2.2 or later.')
  expect(old.shows('id:plugins-retry')).toBe(false)
  const down = await start({ mode: 'down' })
  await down.waitFor('id:plugins-failed')
  expect(down.texts()).toContain('Can’t reach your computer')
  await down.host.send('fixture.mode', {})
  await down.press('id:plugins-retry')
  await down.waitFor('id:plugin-dsh-experimental-voice-input-bundle')
  expect(down.shows('id:plugins-failed')).toBe(false)
})
