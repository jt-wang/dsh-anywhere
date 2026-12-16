import { expect, open, test } from 'nsh/test'

const phone = (dodoEnabled?: boolean, dodo = 'idle') => open('../dodo-fixture.tsx', {
  host: { params: { dodo, dodoEnabled, toast: false } }, colorScheme: 'light',
})
type App = Awaited<ReturnType<typeof phone>>

async function shot(app: App, state: string) {
  try { await app.screenshot(`build/shots/dodo-toggle-${state}.png`) } catch (e) {
    if (!String(e).includes('needs a real platform')) throw e
  }
}

async function settings(app: App) {
  await app.waitFor('id:more', { timeout: 90_000 })
  await app.press('id:more')
  await app.waitFor('id:menu-settings')
  await app.press('id:menu-settings')
  await app.waitFor('id:dodo-enabled')
  await app.scroll('id:settings', 650)
}

const toggle = 'id:dodo-enabled'
const firstChat = 'id:session-child >> text:Fix login redirect'
const dodoRow = 'id:dodo-row-dodo'

test('Dodo off in Settings and Chats, then back on', async () => {
  const app = await phone(false)
  await app.waitFor(firstChat, { timeout: 90_000 })
  await app.waitFor('id:session-draft >> text:Release notes draft')
  expect(app.shows(dodoRow)).toBe(false)
  await shot(app, '4-list-off')

  await settings(app)
  await app.waitFor('text:Dodo starts and watches sessions in your projects. Turning it off keeps its chats and memory.')
  await app.waitUntil(() => app.enabled(toggle))
  await shot(app, '1-settings-off')
  await app.press(toggle)
  await app.back()
  await app.waitFor(dodoRow)
  await app.waitFor(firstChat)
  await shot(app, '5-list-on-again')
}, 180_000)

for (const [state, readOnly, reason] of [
  ['2-settings-readonly', true, 'Only a phone that may change this computer can turn Dodo on or off.'],
  ['3-settings-old', false, 'Update DSH Anywhere on the computer to turn Dodo on or off.'],
] as const) test(state, async () => {
  const app = await phone(readOnly ? true : undefined, readOnly ? 'readonly' : 'idle')
  await settings(app)
  await app.waitFor(`text:${reason}`)
  expect(app.enabled(toggle)).toBe(false)
  await shot(app, state)
}, 180_000)

test('first open of an empty Dodo conversation', async () => {
  const app = await phone(true)
  await app.waitFor(dodoRow, { timeout: 90_000 })
  await app.press('id:more')
  await app.waitFor('id:menu-dodo-new')
  await app.press('id:menu-dodo-new')
  await app.waitFor('id:dodo-row-extra')
  await app.press('id:dodo-row-extra')
  await app.waitFor('id:dodo-intro-dismiss')
  await app.waitFor('id:composer')
  await shot(app, '6-intro')
}, 180_000)
