import { expect, open, test } from 'nsh/test'

const banner = 'id:companion-update-banner'
const reminder = 'text:DSH Anywhere on your computer needs an update'
const automatic = 'text:Update automatically from now on'
const fixture = (params = {}, storage = {}) => open('./fixtures/presented/App.tsx', {
  locale: 'en-US', storage, host: { params: { surface: 'sessions', update: 'banner', record: true, ...params }, handlers: { 'fixture.request': null } },
})
const writes = (app: Awaited<ReturnType<typeof fixture>>) => app.host.calls()
  .filter(c => c.name === 'fixture.request').map(c => c.data as { method: string; args: Record<string, unknown> })
  .filter(c => /\/self\/update$|\/updateBundle$/.test(c.method))

test('the chat-list Update confirms, shows reconnecting and sends only the pinned companion update', async () => {
  const app = await fixture({ pollMs: 1500, timeoutMs: 4000 })
  await app.waitFor(reminder)
  await app.press(`${banner} >> role:button[Update]`)
  await app.waitFor('text:Update DSH Anywhere on your computer to 0.8.17?')
  expect(writes(app)).toEqual([])
  await app.press('id:action-yes')
  await app.waitFor('text:Reconnecting…')
  expect(app.shows(banner)).toBe(true)
  expect(app.shows(reminder)).toBe(false)
  await app.waitUntil(() => !app.shows(banner))
  const requestId = writes(app)[0]?.args.requestId
  expect(typeof requestId === 'string' && requestId.length > 0).toBe(true)
  expect(writes(app)).toEqual([{ method: 'companion/self/update', args: { version: '0.8.17', integrity: 'sha512-' + 'A'.repeat(86) + '==', requestId } }])
})

test('an automatic update shows progress instead of the reminder and surfaces a failure inline', async () => {
  const app = await fixture({ update: 'notBack', pollMs: 200, timeoutMs: 1500 }, { prefs: JSON.stringify({ autoUpdate: true }) })
  await app.waitFor('text:Reconnecting…')
  expect(app.shows(reminder)).toBe(false)
  expect(app.shows('id:action-sheet-message')).toBe(false)
  await app.waitFor('text:dsh plugin --profile desktop add @jt-wang/dsh-anywhere@0.8.16')
  expect(app.shows(reminder)).toBe(true)
  expect(writes(app)).toHaveLength(1)
})

test('dismissing a reminder survives a fresh mount for that pin only; the Settings dot remains', async () => {
  const app = await fixture()
  await app.waitFor(automatic)
  await app.press(`${banner} >> role:button[Dismiss]`)
  await app.waitUntil(() => !app.shows(banner) && JSON.parse(app.storage().prefs || '{}').updateReminder?.dismissedVersion === '0.8.17')
  const cold = await fixture({}, app.storage())
  await cold.waitFor('id:fixture-companion-ready')
  expect(cold.shows(banner)).toBe(false)
  const settings = await fixture({ surface: 'settings', update: 'settingsRow' }, app.storage())
  await settings.waitFor('id:settings-update-dot')
  const newer = await fixture({ requiredVersion: '0.8.18' }, app.storage())
  await newer.waitFor(reminder)
  expect(newer.shows(automatic)).toBe(false)
})

test('the first-show link enables the auto preference used by Settings and never returns after it is turned off', async () => {
  const app = await fixture({ activeChat: true })
  await app.waitFor(automatic)
  await app.press(automatic)
  await app.waitUntil(() => !app.shows(automatic) && JSON.parse(app.storage().prefs || '{}').autoUpdate === true)
  expect(app.shows(reminder)).toBe(true)
  const settings = await fixture({ surface: 'settings', update: 'switch' }, app.storage())
  await settings.waitFor('id:computer-auto-update')
  await settings.press('id:computer-auto-update')
  await settings.waitUntil(() => JSON.parse(settings.storage().prefs).autoUpdate === false)
  const next = await fixture({}, settings.storage())
  await next.waitFor(reminder)
  expect(next.shows(automatic)).toBe(false)
})

test('a companion at the pin or an offline phone with no version info has no update reminder', async () => {
  const current = await fixture({ update: 'npm' })
  await current.waitFor('id:fixture-companion-ready')
  expect(current.shows(banner)).toBe(false)
  const offline = await fixture({ neverConnected: true })
  await offline.waitFor('id:sessions')
  expect(offline.shows(banner)).toBe(false)
})

for (const update of ['command', 'readOnly']) test(`chat-list Update opens a copyable command for ${update}`, async () => {
  const app = await fixture({ update })
  await app.waitFor(reminder)
  await app.press(`${banner} >> role:button[Update]`)
  await app.waitFor('text:dsh plugin --profile desktop add @jt-wang/dsh-anywhere@0.8.17')
  expect(app.shows('role:button[Copy command]')).toBe(true)
  expect(writes(app)).toEqual([])
})
