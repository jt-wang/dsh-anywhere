import { expect, open, test } from 'nsh/test'

const chat = () => open('./fixtures/streaming/App.tsx', { locale: 'en-US' })

test('jumping to latest during a long sent reply follows subsequent text', async () => {
  const app = await chat()
  await app.waitFor('text:Current question')
  await app.type('id:composer', 'Sent from phone'); await app.press('id:send')
  await app.waitFor('id:stop')
  for (let i = 0; i < 9; i++) { await app.press('id:tick'); await app.wait(100) }
  await app.waitFor('id:latest'); await app.press('id:latest'); await app.wait(400)
  await app.press('id:tick'); await app.wait(400)
  expect(app.shows('id:latest')).toBe(false)
  await app.waitFor('text:Streamed paragraph 1.10.7.')
}, 120000)

test('reading earlier thinking stays in place across streamed steps; scrolling to the end resumes following', async () => {
  const app = await chat()
  await app.waitFor('text:Current question')
  for (let i = 0; i < 2; i++) { await app.press('id:step'); await app.wait(250) }
  await app.press('id:process'); await app.wait(400)
  // Start the read from the same end position whether opening the process followed its growth or not.
  await app.scroll('id:thread', -150); await app.wait(400)
  await app.scroll('id:thread', 2000); await app.wait(400)
  await app.scroll('id:thread', -500); await app.wait(400)
  await app.waitFor('id:latest')
  const paragraphs = app.texts().filter(t => t.startsWith('Thought ') && t.includes('.0:'))
  expect(paragraphs.length > 0).toBe(true)
  for (let i = 0; i < 3; i++) {
    await app.press('id:step'); await app.wait(400)
    for (const paragraph of paragraphs) expect(app.shows(`text:${paragraph}`)).toBe(true)
    expect(app.shows('id:latest')).toBe(true)
  }
  // Newly visible markdown cells can be taller than the list's initial estimates.
  for (let i = 0; i < 6 && app.shows('id:latest'); i++) {
    await app.scroll('id:thread', 10000); await app.wait(400)
  }
  await app.waitFor('id:latest', { state: 'gone' })
  await app.press('id:step'); await app.wait(400)
  expect(app.shows('id:latest')).toBe(false)
  await app.waitFor('id:step-c6')
}, 180000)
