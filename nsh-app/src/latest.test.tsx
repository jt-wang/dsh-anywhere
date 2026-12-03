import { expect, open, test } from 'nsh/test'

const finishedChat = async () => {
  const app = await open('./fixtures/thinking/App.tsx', { locale: 'en-US', width: 390, height: 844 })
  await app.waitFor('id:process'); await app.press('id:finish'); await app.waitFor('text:Final answer.')
  return app
}

test('opening a short finished turn does not offer Jump to latest when the chat still fits', async () => {
  const app = await finishedChat()
  await app.press('label:Thought for 12s'); await app.waitFor('text:Earlier thought.')
  expect(app.shows('text:Earlier question')).toBe(true)
  expect(app.shows('text:Final answer.')).toBe(true)
  expect(app.count('id:latest')).toBe(0)
}, 90_000)

test('a long chat offers Jump to latest only away from the end', async () => {
  const app = await finishedChat()
  await app.press('label:Ran commands · 12s'); await app.waitFor('text:First thought paragraph 0.')
  await app.waitFor('id:latest') // Opening the long process grows the list without a drag.
  await app.scroll('id:thread', 10000); await app.waitFor('text:Final answer.')
  await app.waitFor('id:latest', { state: 'gone' })
  await app.scroll('id:thread', -500); await app.waitFor('id:latest')
  await app.scroll('id:thread', 10000); await app.waitFor('id:latest', { state: 'gone' })
}, 90_000)
