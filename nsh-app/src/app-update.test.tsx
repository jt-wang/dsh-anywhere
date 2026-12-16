import { expect, open, test } from 'nsh/test'

const available = { state: 'available', latest: '0.1.27', current: '0.1.26', error: '', progress: 0, autoUpdate: false, canInstall: false, verified: false }
test('Android Settings opens the available app update and sends the automatic-update choice', async () => {
  const app = await open('../App.tsx', { platform: 'android', locale: 'en', host: { handlers: {
    'link.state': { paired: false }, 'app.info': { version: '0.1.26', build: '27' }, 'update.state': available, 'update.auto': null, 'update.check': null,
  } } })
  await app.press('id:try-it'); await app.press('id:more'); await app.press('text:Settings')
  await app.waitFor('text:0.1.26 → 0.1.27'); await app.press('id:app-update-open')
  await app.waitFor('text:DSH Anywhere 0.1.27 is available'); await app.press('id:app-update-auto')
  expect(app.host.calls().filter(c => c.name === 'update.auto').map(c => c.data)).toEqual([{ on: true }])
  await app.back(); await app.host.send('update.state', { ...available, state: 'upToDate', latest: '' })
  await app.waitFor('text:0.1.26 (27)'); await app.press('id:settings-app-version')
  await app.waitFor('text:You’re up to date'); await app.press('text:Check for updates')
  expect(app.host.calls().some(c => c.name === 'update.check')).toBe(true)
})
test('Internal builds show build numbers and let the phone retry or pair', async () => {
  const internal = { ...available, current: '0.1.27', channel: 'internal', currentCode: 32, latestCode: 33, internalUpdates: true, computer: 'ok' }
  const app = await open('../App.tsx', { platform: 'android', locale: 'en', host: { handlers: {
    'link.state': { paired: false }, 'update.state': internal, 'update.internal': null, 'update.check': null,
  } } })
  await app.press('id:try-it'); await app.press('id:more'); await app.press('text:Settings')
  await app.waitFor('text:0.1.27 (32) → 0.1.27 (33)'); await app.waitFor('text:Internal test build'); await app.press('id:app-update-open')
  await app.waitFor('text:DSH Anywhere 0.1.27 (32) → 0.1.27 (33)'); await app.waitFor('text:Internal test build from your computer'); await app.waitFor('text:Internal test build 0.1.27 (33) is available')
  await app.press('id:app-update-internal'); expect(app.host.calls().filter(c => c.name === 'update.internal').map(c => c.data)).toEqual([{ on: false }])
  await app.host.send('update.state', { ...internal, computer: 'offline', state: 'error', error: 'offline' })
  await app.waitFor("text:Can't reach your computer. Make sure DSH is running on it, then check again."); await app.press('text:Try again')
  expect(app.host.calls().some(c => c.name === 'update.check')).toBe(true)
  await app.host.send('update.state', { ...internal, computer: 'unpaired', latest: '', state: 'upToDate' })
  await app.waitFor('text:Pair this phone with your computer to get internal test builds.'); await app.press('text:Pair'); await app.waitFor('id:try-it')
})
test('a phone with limited workspace access can pair again from the internal builds card', async () => {
  const app = await open('../App.tsx', { platform: 'android', locale: 'en', host: { params: { update: true }, handlers: {
    'link.state': { paired: true, origin: 'https://companion.invalid', token: 'synthetic-device-token' }, 'link.scan': 'synthetic-code',
    'link.pair': { paired: true, origin: 'https://companion.invalid', token: 'synthetic-full-access-token' },
    'update.state': { ...available, latest: '', computer: 'forbidden', state: 'error', error: 'forbidden' },
  } } })
  await app.waitFor('text:This phone is paired without access to all workspaces. Pair it again with full access to get internal test builds.')
  await app.press('text:Pair')
  expect(app.host.calls().filter(c => c.name === 'link.pair').map(c => c.data)).toEqual([{ text: 'synthetic-code' }])
})
test('An update notification works before pairing and explains checksum and install permission failures', async () => {
  const app = await open('../App.tsx', { platform: 'android', locale: 'en', host: { params: { update: true }, handlers: {
    'link.state': { paired: false }, 'update.state': { ...available, state: 'error', error: 'hash' }, 'update.allowInstalls': null, 'update.install': null,
  } } })
  await app.waitFor('text:The download did not match the release checksum. It was not installed.')
  await app.host.send('update.state', { ...available, state: 'error', error: 'permission' })
  await app.waitFor('text:Android needs your permission for DSH Anywhere to install its own updates.')
  await app.press('text:Open settings'); expect(app.host.calls().some(c => c.name === 'update.allowInstalls')).toBe(true)
  await app.host.send('update.state', { ...available, verified: true, state: 'error', error: 'network' })
  await app.press('id:app-update-action'); expect(app.host.calls().some(c => c.name === 'update.install')).toBe(true)
})
test('a failed public check stays secondary to a verified update and has its own retry', async () => {
  const app = await open('../App.tsx', { platform: 'android', locale: 'en', host: { params: { update: true }, handlers: {
    'link.state': { paired: false }, 'update.state': { ...available, state: 'ready', verified: true, channel: 'public', error: 'network', computer: 'ok' },
    'update.check': null, 'update.install': null,
  } } })
  await app.waitFor('text:Ready to install')
  await app.waitFor('text:Could not reach the release server. Check your connection and try again.')
  await app.press('text:Try again'); expect(app.host.calls().some(c => c.name === 'update.check')).toBe(true)
  await app.press('text:Install'); expect(app.host.calls().some(c => c.name === 'update.install')).toBe(true)
})
