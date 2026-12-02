import { expect, open, test } from 'nsh/test'

async function chat() {
  const app = await open('./fixtures/thinking/App.tsx', { locale: 'en-US' })
  await app.waitFor('id:process'); await app.press('id:process')
  await app.waitFor('id:think-toggle-thought:a1')
  return app
}

const summary = 'id:think-summary-process:thought:a1'
// Each test scrolls, folds and remounts a long chat: 8-11 s here, about three times that on CI's Linux runner.
const LONG = 90_000

test('mid-read collapse folds the reply and covers new reasoning until expanded', async () => {
  const app = await chat()
  await app.scroll('id:thread', 1000)
  await app.waitFor('id:think-collapse-reading')
  await app.press('id:think-collapse-reading')
  await app.waitFor(summary)
  await app.press('id:grow')
  await app.waitFor('text:Think · 3')
  expect(app.shows('text:Third streamed thought.')).toBe(false)
  expect(app.shows('id:think-collapse-reading')).toBe(false)
  await app.press(summary)
  await app.scroll('id:thread', 10000)
  await app.waitFor('text:Third streamed thought.')
}, LONG)

test('bottom collapse folds both thoughts across process disclosure and chat navigation', async () => {
  const app = await chat()
  await app.scroll('id:thread', 2000)
  await app.waitFor('id:think-collapse-thought:a2')
  await app.press('id:think-collapse-thought:a2')
  await app.waitFor(summary)
  expect(app.count('text:Think · 2')).toBe(1)
  expect(app.shows('id:step-files')).toBe(true)
  expect(app.shows('text:First thought paragraph 0.')).toBe(false)
  expect(app.shows('text:Second independent thought.')).toBe(false)
  await app.press('id:process')
  await app.waitFor(summary, { state: 'gone' })
  await app.scroll('id:thread', -600)
  await app.press('id:process')
  await app.waitFor(summary)
  await app.press('id:mount-chat')
  await app.waitFor('id:thread', { state: 'gone' })
  await app.press('id:mount-chat')
  await app.waitFor('id:process'); await app.press('id:process')
  await app.waitFor(summary); await app.press(summary)
  await app.waitFor('text:First thought paragraph 0.')
  await app.scroll('id:thread', 2000)
  await app.waitFor('text:Second independent thought.')
}, LONG)
