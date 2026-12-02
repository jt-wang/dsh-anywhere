import { expect, open, test } from 'nsh/test'

// An expired provider key failed three turns and the chat showed nothing under the messages.
test('a failed turn shows Desktop’s row: the title, the reason in words, and the code (none for an interruption)', async () => {
  const app = await open('./fixtures/failure.tsx', { locale: 'en-US' })
  await app.waitFor('text:API key is invalid')
  const texts = app.texts()
  expect(texts.includes('This turn failed')).toBe(true)
  expect(texts.includes('AUTH')).toBe(true)
  expect(texts.includes('Task stopped')).toBe(true)
  expect(texts.includes('INTERRUPTED')).toBe(false)
})

async function scenario(name: string) {
  const app = await open('./continuation-fixture/App.tsx', { locale: 'en' })
  await app.waitFor('id:continue-generation'); await app.host.send('fixture.scenario', { name }); await app.wait(300)
  return app
}

test('a user stop is neutral and resends the original prompt only once', async () => {
  const app = await scenario('stopped')
  expect(app.texts()).toContain('Stopped'); expect(app.texts()).not.toContain('Task stopped')
  for (const id of ['continuation', 'continuation-refresh', 'continue-generation']) expect(app.count(`id:${id}`)).toBe(0)
  await app.press('id:resend'); expect(app.count('id:resend')).toBe(0)
  await expect(() => app.press('id:resend')).rejects.toThrow()
  expect(app.texts()).toContain('stopped · writes: 1')
  expect(app.texts()).toContain('[{"type":"text","text":"Summarize the synthetic report."}]')
})

for (const [name, reason, instruction] of [ ['auth', 'API key is invalid', 'Update the API key in DSH’s model provider settings on the computer, then resend.'], ['other', 'Synthetic provider error.', 'Resend to try again. If it keeps failing, switch the model.'] ]) {
  test(`non-continuable ${name} gives a reason, next step and resend`, async () => {
    const app = await scenario(name)
    expect(app.texts()).toContain(reason); expect(app.texts()).toContain(instruction)
    expect(app.count('id:resend')).toBe(1); expect(app.count('id:continuation')).toBe(0)
  })
}

test('Stop ignores a second tap in the Send position, then accepts deliberate cancellation', async () => {
  const app = await scenario('stopped')
  await app.type('id:composer', 'New prompt'); await app.press('id:send'); await app.waitFor('id:stop')
  await app.press('id:stop'); expect(app.texts()).toContain('Cancels: 0')
  await app.wait(1550); await app.press('id:stop'); expect(app.texts()).toContain('Cancels: 1')
})

test('queueing a follow-up during a running turn does not delay Stop', async () => {
  const app = await scenario('stopped')
  await app.type('id:composer', 'Start a turn'); await app.press('id:send'); await app.waitFor('id:stop')
  await app.wait(1550)
  await app.type('id:composer', 'Queue a follow-up')
  expect(app.shows('id:stop')).toBe(true)
  await app.press('id:send'); await app.press('id:stop')
  expect(app.texts()).toContain('stopped · writes: 2')
  expect(app.texts()).toContain('Cancels: 1')
})
