import { expect, open, test } from 'nsh/test'

test('a writable phone can also reopen the introduction above existing messages', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'idle', open: 'dodo', toast: false } }, colorScheme: 'light' })
  await app.waitFor('text:Check the two sessions.', { timeout: 90_000 })
  expect(app.shows('id:dodo-intro')).toBe(false)
  await app.press('id:chat-more'); await app.press('id:menu-dodo-about')
  await app.waitFor('id:dodo-intro-example-0')
  await app.wait(800)
  const texts = app.texts()
  expect(texts.indexOf('Talk only to Dodo. It starts sessions in your projects, watches them and tells you when one needs you.')).toBeLessThan(texts.indexOf('Check the two sessions.'))
  await app.press('id:dodo-intro-dismiss')
  expect(app.shows('id:dodo-intro')).toBe(false)
}, 180_000)

// Two affected states per platform, with synthetic data and a fresh phone each time.
test('existing conversation on first open, then manual read-only introduction at the top', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'readonly', open: 'dodo', toast: false } }, colorScheme: 'light' })
  await app.waitFor('text:Check the two sessions.', { timeout: 90_000 })
  await app.waitFor('id:dodo-readonly')
  await app.wait(800) // Finish the native navigation transition before capturing its edges.
  expect(app.shows('id:dodo-intro')).toBe(false)
  expect(JSON.parse(app.storage().prefs!).dodoIntroSeen).toBe(true)
  try { await app.screenshot('build/shots/1-existing-conversation.png') } catch (e) {
    if (!String(e).includes('needs a real platform')) throw e
  }
  await app.press('id:chat-more'); await app.press('id:menu-dodo-about')
  await app.waitFor('id:dodo-intro-dismiss')
  await app.wait(800)
  expect(app.shows('id:dodo-intro-example-0')).toBe(false)
  const texts = app.texts()
  expect(texts.indexOf('Talk only to Dodo. It starts sessions in your projects, watches them and tells you when one needs you.')).toBeLessThan(texts.indexOf('Check the two sessions.'))
  try { await app.screenshot('build/shots/2-manual-introduction.png') } catch (e) {
    if (!String(e).includes('needs a real platform')) throw e
  }
  await app.press('id:dodo-intro-dismiss')
  expect(app.shows('id:dodo-intro')).toBe(false)
}, 180_000)
