import { expect, open, test } from 'nsh/test'
import { DshError } from './dsh.ts'
import { accountIdentity, noticeVisible, performCuaAction, readComputerStatus, readHostDomain, readPresetComposition, readPresetSettings, setDefaultPreset, type HostSettingsClient } from './host-settings.ts'
import { hostSettingsStrings } from './host-settings-strings.ts'
import { settingsStatusStrings } from './settings-status-strings.ts'
import { readFailure } from './read-failure.ts'

test('host settings exact preset wire arguments and revision fence; broken or read-only rejected without write', async () => {
  const calls: any[] = []
  const c = { async rpc(method: string, args: unknown) { calls.push({ method, args }); return method === 'agentPresets/list' ? { presets: [{ id: 'ptc', isDefault: false }, { id: 'broken', broken: 'failure' }] } : method === 'settings/describe' ? { writable: true, namespaces: [{ ns: 'agent-preset-registry', revision: 12 }] } : {} } } as HostSettingsClient
  const snapshot = await readPresetSettings(c)
  await readPresetComposition(c, 'ptc')
  expect(calls[2]).toEqual({ method: 'agentPresets/read', args: { agentPreset: 'ptc' } })
  await setDefaultPreset(c, snapshot, 'ptc')
  expect(calls[3]).toEqual({ method: 'settings/mutate', args: { ns: 'agent-preset-registry', expectedRevision: 12, ops: [{ op: 'set', path: ['selectedDefault'], value: 'ptc' }] } })
  const count = calls.length
  for (const [s, id] of [[snapshot, 'broken'], [{ ...snapshot, writable: false }, 'ptc'], [snapshot, 'missing']] as const) {
    let rejected = false
    try { await setDefaultPreset(c, s, id) } catch { rejected = true }
    expect(rejected).toBe(true)
  }
  expect(calls.length).toBe(count)
})

test('host settings account identity is actual client version, locale and east-positive seconds; no guessed platform', () => {
  expect(accountIdentity('fixture-1', 'zh-Hant', -480)).toEqual({ version: 'fixture-1', locale: 'zh-Hant', timezoneOffsetSeconds: 28800 })
  let rejected = false; try { accountIdentity('', 'en') } catch { rejected = true }
  expect(rejected).toBe(true)
  const n = { displayUntil: null } as any
  expect(noticeVisible(n, 1000)).toBe(true)
  expect(noticeVisible({ ...n, displayUntil: '1970-01-01T00:00:01.000Z' }, 1000)).toBe(false)
  expect(noticeVisible({ ...n, displayUntil: 'invalid' })).toBe(false)
})

test('host settings CUA requires confirmation and sends only real operation arguments, never auto retries', async () => {
  const calls: any[] = []
  const c = { async rpc(method: string, args: unknown) { calls.push({ method, args }); throw new DshError('network', 'lost') } } as HostSettingsClient
  let rejected = false
  try { await performCuaAction(c, { method: 'revoke', id: 'app1' }, 'en', false) } catch { rejected = true }
  expect(rejected).toBe(true); expect(calls.length).toBe(0)
  for (const action of [{ method: 'revoke', id: 'app1' }, { method: 'retryApproval', id: 'app2' }, { method: 'requestPermission', permission: 'accessibility' }, { method: 'openSettings', permission: 'screenRecording' }, { method: 'enablePersistentPtc' }] as const) {
    try { await performCuaAction(c, action, 'ja', true) } catch { /* intentional lost response */ }
  }
  expect(calls).toEqual([
    { method: 'cuaAccess/revoke', args: { id: 'app1' } }, { method: 'cuaAccess/retryApproval', args: { id: 'app2' } },
    { method: 'cuaAccess/requestPermission', args: { permission: 'accessibility', locale: 'ja' } }, { method: 'cuaAccess/openSettings', args: { permission: 'screenRecording', locale: 'ja' } }, { method: 'cuaAccess/enablePersistentPtc', args: {} },
  ])
})

test('host settings missing gateway method is distinct from offline, denial and empty', async () => {
  for (const [code, reason] of Object.entries({ network: 'offline', timeout: 'offline', 'http/503': 'offline', unauthorized: 'unauthorized', 'http/403': 'forbidden', 'gateway/access-denied': 'forbidden', 'gateway/method-unavailable': 'off', 'http/404': 'off', 'unknown_method': 'off', weird: 'failed' })) {
    expect(readFailure(new DshError(code, ''))).toBe(reason)
    const c = { async rpc() { throw new DshError(code, '') } } as HostSettingsClient
    expect(await readHostDomain(c, 'cuaAccess/systemStatus')).toEqual(reason === 'off' ? { kind: 'unavailable', reason } : { kind: 'failed', reason })
  }
})

test('host settings untagged and unknown-platform ready CUA responses are unavailable, not macOS or empty', async () => {
  for (const result of [{ accessibility: true }, { platform: 'linux' }, null]) {
    expect(await readComputerStatus({ async rpc() { return result } } as HostSettingsClient)).toEqual({ kind: 'unavailable' })
  }
})

test('host settings reads the alpha Windows CUA status without a helper PID', async () => {
  const status = { platform: 'windows', sessionLocked: null, captureAvailable: false, elevated: true, helper: { name: 'Synthetic helper' } }
  const client = { async rpc(method: string, args: unknown) {
    expect([method, args]).toEqual(['cuaAccess/systemStatus', {}])
    return status
  } } as HostSettingsClient
  expect(await readComputerStatus(client)).toEqual({ kind: 'ready', value: { ...status, platform: 'win32' } })
})

test('host settings eight dictionaries, Traditional regions and English fallback', () => {
  const en = hostSettingsStrings('en')
  for (const tag of ['zh-CN', 'zh-TW', 'en', 'es', 'fr', 'ko', 'ja', 'ru']) {
    expect(Object.keys(hostSettingsStrings(tag))).toEqual(Object.keys(en))
    expect(Object.values(hostSettingsStrings(tag)).every(v => v.length > 0)).toBe(true)
  }
  expect(hostSettingsStrings('zh-HK')).toEqual(hostSettingsStrings('zh-Hant'))
  expect(hostSettingsStrings('de')).toEqual(en)
  const status = settingsStatusStrings('en')
  for (const tag of ['zh-CN', 'zh-TW', 'es', 'fr', 'ko', 'ja', 'ru']) {
    const actual = settingsStatusStrings(tag)
    expect(Object.keys(actual)).toEqual(Object.keys(status))
    expect(Object.entries(actual).every(([key, text]) => !!text && text !== status[key as keyof typeof status])).toBe(true)
  }
  expect(settingsStatusStrings('de')).toEqual(status)
})

const fixture = () => open('./host-settings-fixture.tsx', { locale: 'en-US', host: { handlers: { haptic: null } } })
test('host settings native cards read composition, account decimals, conditional inventory and confirm CUA before dispatch', async () => {
  const app = await fixture()
  await app.press('id:host-settings-read'); await app.waitFor('id:host-composition-ptc')
  expect(app.texts()).toContain('Balance: USD 1.00000001')
  expect(app.texts()).toContain('Bonus balance: CNY 2.50')
  expect(app.texts()).toContain('Synthetic diagnostic')
  expect(app.texts()).toContain('conditional · conditional · —')
  await app.press('id:host-composition-ptc'); await app.waitFor('id:host-composition')
  expect(app.texts()).toContain('- name: cordis:synthetic\n')
  await app.press('id:host-revoke-allowed1'); await app.waitFor('id:host-confirmation')
  expect(app.texts().join('\n').includes('"method":"cuaAccess/revoke"')).toBe(false)
  await app.press('id:host-cancel'); await app.waitUntil(() => !app.shows('id:host-confirmation'))
  await app.press('id:host-revoke-allowed1'); await app.press('id:host-confirm')
  await app.waitUntil(() => !app.shows('id:host-revoke-allowed1'))
  expect(app.texts().join('\n').includes('"method":"cuaAccess/revoke","args":{"id":"allowed1"}')).toBe(true)
})

test('host settings Windows observations have no invented permission controls; offline clears authority', async () => {
  const app = await fixture()
  await app.press('id:fixture-windows'); await app.press('id:host-settings-read'); await app.waitFor('id:host-windows-status')
  expect(app.shows('id:host-allow-accessibility')).toBe(false)
  expect(app.shows('id:host-allow-screenRecording')).toBe(false)
  expect(app.texts().join('|')).toContain('Desktop unlocked|Unknown|Window capture|No|Admin rights|Yes')
  await app.press('id:fixture-offline'); await app.press('id:host-settings-read')
  await app.waitUntil(() => !app.shows('id:host-revoke-allowed1'))
  await app.waitFor('text:Can’t reach your computer')
})

const cuaPage = (mode: string, control = true, application?: string) => open('./host-settings-fixture.tsx', { locale: 'en-US', host: { params: { section: 'cua', mode, control, application }, handlers: { haptic: null } } })
test('offline account shows only one status card and retries the account read', async () => {
  const app = await open('./host-settings-fixture.tsx', { locale: 'en-US', host: { params: { section: 'account', mode: 'offline' } } })
  await app.waitFor('id:account-status')
  expect(app.texts().filter(t => t === 'Can’t reach your computer' || t === 'Try again')).toEqual(['Can’t reach your computer', 'Try again'])
  expect(app.texts().some(t => /Could not read|Profile:|Balance:/.test(t))).toBe(false)
  expect(app.shows('id:host-account')).toBe(false)
  await app.press('id:fixture-mac'); await app.press('id:account-retry'); await app.waitFor('id:host-profile')
  expect(app.shows('id:account-status')).toBe(false)
})

test('an older DSH without account details does not offer a retry or enable action', async () => {
  const app = await open('./host-settings-fixture.tsx', { locale: 'en-US', host: { params: { section: 'account', mode: 'account-missing' } } })
  await app.waitFor('text:This computer’s DSH doesn’t offer account details')
  expect(app.shows('id:host-account')).toBe(false)
  expect(app.shows('id:account-retry')).toBe(false)
  expect(app.shows('id:account-enable')).toBe(false)
})

test('individual Account reads use one short value per failed row and retain the successful balance', async () => {
  const app = await open('./host-settings-fixture.tsx', { locale: 'en-US', host: { params: { section: 'account', mode: 'account-partial' } } })
  await app.waitUntil(() => app.texts().filter(t => t === 'Couldn’t load').length === 2)
  expect(app.texts()).toContain('Balance: USD 1.00000001')
  expect(app.texts()).toContain('Profile')
  expect(app.texts()).toContain('Account notices')
  expect(app.shows('id:account-status')).toBe(false)
})

test('a missing presets endpoint shows only the unavailable status, with no preset rows', async () => {
  const app = await open('./host-settings-fixture.tsx', { locale: 'en-US', host: { params: { section: 'presets', mode: 'presets-missing' } } })
  await app.waitFor('id:presets-status')
  expect(app.shows('id:host-presets')).toBe(false)
  expect(app.shows('id:host-composition-basic')).toBe(false)
  expect(app.shows('id:presets-retry')).toBe(false)
})

test('three missing CUA endpoints offer one enable action; readback shows both empty app groups', async () => {
  const app = await cuaPage('off')
  await app.waitFor('id:cua-status')
  expect(app.texts().filter(t => t === 'Computer use is off on your computer').length).toBe(1)
  expect(app.texts().some(t => /Could not read|Always allowed|Not allowed|Allowed applications|Blocked applications/.test(t))).toBe(false)
  await app.press('id:cua-enable'); await app.waitFor('id:host-cua')
  expect(app.texts().join('\n')).toContain('"method":"pluginManager/setBundleEnabled","args":{"name":"@deepseek-ai/dsh-cua-bundle","enabled":true}')
  expect(app.texts()).toContain('No apps yet. The first time a task needs an app, your computer asks you.')
  expect(app.texts()).toContain('No blocked apps.')
  expect(app.shows('id:cua-status')).toBe(false)
  expect(app.shows('id:host-allow-screenRecording')).toBe(false)
  expect(app.texts()).toContain('Allowed')
})
test('both macOS permission choices and Turn on PTC still require explicit confirmation', async () => {
  const app = await cuaPage('permissions')
  const calls = () => app.texts().join('\n')
  const macFooter = 'Changes here happen on your computer. macOS asks you there to confirm.'
  for (const [permission, method] of [['accessibility', 'requestPermission'], ['screenRecording', 'openSettings']]) {
    await app.press(`id:host-allow-${permission}`)
    await app.waitFor('id:action-requestPermission'); await app.waitFor('id:action-openSettings')
    expect(app.shows('id:host-confirmation')).toBe(false)
    await app.press(`id:action-${method}`); await app.waitFor('id:host-confirmation')
    expect(app.texts().filter(t => t === macFooter).length).toBe(2)
    expect(calls().includes(`cuaAccess/${method}`)).toBe(false)
    await app.press('id:host-confirm'); await app.waitFor('id:host-cua')
    expect(calls()).toContain(`"method":"cuaAccess/${method}","args":{"permission":"${permission}","locale":"en-US"}`)
  }
  await app.press('id:host-enable-ptc'); await app.waitFor('id:host-confirmation')
  expect(app.texts()).toContain('Changes here happen on your computer.')
  expect(app.texts().filter(t => t === macFooter).length).toBe(1)
  expect(calls().includes('cuaAccess/enablePersistentPtc')).toBe(false)
  await app.press('id:host-confirm'); await app.waitFor('text:On')
  expect(app.shows('id:host-enable-ptc')).toBe(false)
  expect(calls()).toContain('"method":"cuaAccess/enablePersistentPtc","args":{}')
})
test('offline computer use offers one retry and recovers without writing', async () => {
  const app = await cuaPage('offline')
  await app.waitFor('text:Can’t reach your computer')
  expect(app.texts().filter(t => t === 'Try again').length).toBe(1)
  await app.press('id:fixture-mac'); await app.press('id:cua-retry'); await app.waitFor('id:host-revoke-allowed1')
  expect(app.shows('id:cua-status')).toBe(false)
})
test('forbidden computer use explains that settings cannot be opened and offers no action', async () => {
  const app = await cuaPage('forbidden', false)
  await app.waitFor('id:cua-status')
  expect(app.texts()).toContain('This phone can read chats but can’t open your computer’s settings. To manage them from a phone, pair one that may run tasks.')
  expect(app.shows('id:cua-enable')).toBe(false)
  expect(app.shows('id:cua-retry')).toBe(false)
  expect(app.shows('id:host-cua')).toBe(false)
})
test('a view-only phone cannot enable Computer use; restart-required only checks again', async () => {
  const reader = await cuaPage('off', false)
  await reader.waitFor('text:Turn it on in DSH Desktop under Plugins. This phone can only view.')
  expect(reader.shows('id:cua-enable')).toBe(false)
  const app = await cuaPage('off', true, 'restart-required')
  await app.press('id:cua-enable'); await app.waitFor('text:Check again')
  expect(app.texts()).toContain('Computer use is on. Restart DSH Desktop on your computer to finish, then check again.')
  await app.press('id:cua-retry'); await app.waitFor('id:cua-enable')
  expect(app.texts().join('\n').split('pluginManager/setBundleEnabled').length).toBe(2)
})
test('lost CUA readback discards stale rows and never replays the confirmed action', async () => {
  const app = await cuaPage('disconnect-after-write')
  await app.press('id:host-revoke-allowed1'); await app.press('id:host-confirm'); await app.waitFor('id:cua-status')
  expect(app.shows('id:host-cua')).toBe(false)
  expect(app.texts().filter(t => t === hostSettingsStrings('en').uncertain).length).toBe(1)
  await app.press('id:fixture-mac'); await app.press('id:cua-retry'); await app.waitFor('id:host-cua')
  expect(app.texts().join('\n').split('"method":"cuaAccess/revoke"').length).toBe(2)
})

test('host settings lost preset acknowledgement is not replayed and must refresh before another write', async () => {
  const app = await fixture()
  await app.press('id:host-settings-read'); await app.waitFor('id:host-default-ptc')
  await app.press('id:fixture-lost'); await app.press('id:host-default-ptc'); await app.waitFor('id:host-settings-message')
  expect(app.texts().join('\n').split('"method":"settings/mutate"').length - 1).toBe(1)
  let disabled = false
  try { await app.press('id:host-default-ptc') } catch (e) { disabled = String(e).includes('disabled') }
  expect(disabled).toBe(true)
  expect(app.texts().join('\n').split('"method":"settings/mutate"').length - 1).toBe(1)
  await app.press('id:fixture-mac'); await app.press('id:host-settings-read'); await app.waitFor('text:PTC · Default')
})

test('host settings notices read full content and report real events without a login call', async () => {
  const app = await fixture()
  await app.press('id:host-settings-read'); await app.waitFor('id:host-notice-n1')
  await app.press('id:host-notice-n1'); await app.waitFor('id:host-notice-content')
  await app.wait(300)
  expect(app.texts().join('\n').includes('"event":"displayed"')).toBe(false) // Card is still below viewport.
  for (let i = 0; i < 12 && !app.texts().join('\n').includes('"event":"displayed"'); i++) {
    await app.scroll('id:host-notice-content', 350); await app.wait(300)
  }
  await app.waitUntil(() => app.texts().join('\n').includes('"event":"displayed"'))
  await app.press('id:host-notice-action-app_route')
  expect(app.shows('id:host-notice-content')).toBe(true)
  await app.press('id:host-notice-action-dismiss'); await app.waitUntil(() => !app.shows('id:host-notice-n1'))
  expect(app.texts().join('\n').includes('"event":"dismissed"')).toBe(true)
  expect(app.texts().join('\n').includes('account/startSignIn')).toBe(false)
})

test('host settings desktop credential change and foreground/reconnect lifecycle clear authority without manual reads', async () => {
  const app = await fixture()
  await app.press('id:host-settings-read'); await app.waitFor('id:host-profile')
  await app.press('id:fixture-background'); await app.waitUntil(() => !app.shows('id:host-profile'))
  await app.press('id:fixture-resume'); await app.waitFor('id:host-profile')
  await app.press('id:fixture-disconnect'); await app.waitUntil(() => !app.shows('id:host-profile'))
  await app.press('id:fixture-reconnect'); await app.waitFor('id:host-profile')
  await app.press('id:host-notice-n1'); await app.waitFor('id:host-notice-content')
  await app.press('id:fixture-signed-out'); await app.waitUntil(() => !app.shows('id:host-profile'))
  expect(app.shows('id:host-notice-content')).toBe(false)
  expect(app.shows('id:host-signout')).toBe(false)
  expect(app.texts()).toContain('Signed out')
})

test('host settings signout preflight warns, cancellation does not write, lost ACK reads state and never retries', async () => {
  const app = await fixture()
  await app.press('id:host-settings-read'); await app.waitFor('id:host-signout')
  await app.press('id:host-signout'); await app.waitFor('id:host-signout-confirmation')
  expect(app.texts()).toContain('Account tasks are currently running.')
  expect(app.texts().join('\n').includes('"method":"account/signOut"')).toBe(false)
  await app.press('id:host-signout-cancel')
  expect(app.texts().join('\n').includes('"method":"account/signOut"')).toBe(false)
  await app.press('id:fixture-lost-signout'); await app.press('id:host-signout'); await app.press('id:host-signout-confirm')
  await app.waitFor('text:Signed out')
  expect(app.shows('id:host-profile')).toBe(false)
  const log = app.texts().join('\n')
  expect(log.split('"method":"account/signOut"').length - 1).toBe(1)
  expect(log.lastIndexOf('"method":"account/getState"') > log.lastIndexOf('"method":"account/signOut"')).toBe(true)
})
