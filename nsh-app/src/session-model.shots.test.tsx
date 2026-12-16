import { expect, open, test } from 'nsh/test'

const openFixture = (modelRefused = false) => open('../dodo-fixture.tsx', {
  host: { params: { dodo: 'idle', toast: false, modelRefused } }, colorScheme: 'light',
})

async function shot(app: Awaited<ReturnType<typeof openFixture>>, state: string) {
  try { await app.screenshot(`build/shots/session-model-${state}-light.png`) } catch (e) {
    if (!String(e).includes('needs a real platform')) throw e
  }
}

test('session models on the chat list and after a picker selection', async () => {
  const app = await openFixture()
  await app.waitFor('id:session-child >> text:Sample Pro', { timeout: 90_000 })
  await app.waitFor('id:session-draft >> text:Sample Flash')
  await app.waitFor('id:row-model-child')
  await app.waitFor('id:row-model-draft')
  await shot(app, 'list')

  await app.press('id:session-child')
  await app.waitFor('id:model >> text:Sample Pro')
  await shot(app, 'before')
  await app.press('id:model')
  await app.press('id:model-sample-sample-flash')
  await app.waitFor('id:model >> text:Sample Flash')
  await app.waitUntil(() => !app.shows('id:model-sheet'))
  await shot(app, 'after')
}, 180_000)

test('a refused model selection keeps the current model and shows the reason', async () => {
  const app = await openFixture(true)
  await app.waitFor('id:session-child', { timeout: 90_000 })
  await app.press('id:session-child')
  await app.waitFor('id:model >> text:Sample Pro')
  await app.press('id:model')
  await app.press('id:model-sample-sample-flash')
  await app.waitFor('text:This model isn\'t available on your computer. Choose another model.')
  await app.waitUntil(() => !app.shows('id:model-sheet'))
  expect(app.shows('id:model >> text:Sample Pro')).toBe(true)
  await shot(app, 'refused')
}, 180_000)
