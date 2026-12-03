import { expect, open, test } from 'nsh/test'

const chat = () => open('./fixtures/thinking/App.tsx', { locale: 'en-US' })
const finished = 'label:Ran commands · 12s', running = 'role:button[Analyzing the request]'
const long = 90_000

test('one thinking control per reply; only the final answer stays outside', async () => {
  const app = await chat()
  await app.waitFor('id:process'); await app.press('id:finish'); await app.waitFor('text:Final answer.')
  expect(app.count('id:process')).toBe(2)
  expect(app.count('label:Thought for 12s')).toBe(1)
  expect(app.count(finished)).toBe(1)
  expect(app.shows('text:Interim message.')).toBe(false)
  await app.press(finished); await app.waitFor('text:First thought paragraph 0.')
  expect(app.count('id:think-toggle-thought:a1')).toBe(0)
  await app.scroll('id:thread', 1000); await app.waitFor('id:process-pinned')
  expect(app.count('id:process-pinned >> text:Ran commands · 12s')).toBe(1)
  expect(app.count('id:think-collapse-reading')).toBe(0)
  await app.scroll('id:thread', 10000); await app.waitFor('text:Interim message.')
  expect(app.count('id:think-collapse-thought:a2')).toBe(0)
  expect(app.count('id:think-summary-process:t6')).toBe(0)
}, long)

test('streaming and remounting respect disclosure; the pinned header collapses to the answer', async () => {
  const app = await chat()
  await app.waitFor('text:Analyzing the request'); await app.press(running)
  await app.waitFor('text:First thought paragraph 0.')
  await app.press('id:grow'); await app.scroll('id:thread', 10000); await app.waitFor('text:New thought 1.')
  await app.press('id:mount-chat'); await app.waitFor('id:thread', { state: 'gone' }); await app.press('id:mount-chat')
  await app.waitFor('text:First thought paragraph 0.')
  await app.press(running); await app.press('id:grow'); await app.wait(250)
  expect(app.count('text:First thought paragraph 0.')).toBe(0)
  expect(app.count('text:New thought 2.')).toBe(0)
  await app.press('id:finish')
  await app.waitFor('text:Final answer.')
  expect(app.shows('text:New thought 2.')).toBe(false)
  await app.press(finished); await app.scroll('id:thread', 1000); await app.waitFor('id:process-pinned')
  await app.press('id:process-pinned'); await app.waitFor('text:Final answer.')
  expect(app.count('id:process-pinned')).toBe(0)
  expect(app.shows('text:First thought paragraph 0.')).toBe(false)
}, long)
