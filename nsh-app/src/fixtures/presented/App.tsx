import { host, mount, signal, Text, View } from 'nsh'
import { ChatScreen } from '../../chat.tsx'
import { bytesOf } from '../../attach.ts'
import { catalogAnswered, dsh, heard, network, settings } from '../../state.ts'
import { ActionSheetHost } from '../../ui.tsx'
import { createComputerStore, SELF } from '../../computer-settings.ts'
import { SelfSection } from '../../computer-settings.tsx'
import { ComputerGroupRow } from '../../settings.tsx'
import { CompanionUpdateHost } from '../../companion-update.tsx'
import { enableAuto, loadPrefs } from '../../prefs.ts'
import { PresentedCard } from '../../presented.tsx'
import { SessionsScreen } from '../../sessions.tsx'
import { png, zip } from './sample.ts'

const origin = 'http://127.0.0.1:40001/dsh', params = host.params ?? {}
const cases = ['Ready', 'Loading', 'Failed', 'Missing', 'Preview limit', 'Send limit', 'Old companion', 'Offline']
const update = String(params.update ?? ''), scenario = signal(String(params.scenario ?? (update ? 'Old companion' : 'Ready')))
const sessions = params.surface === 'sessions' || update === 'banner'
const pin = { version: String(params.requiredVersion ?? '0.8.17'), integrity: params.noIntegrity ? undefined : 'sha512-' + 'A'.repeat(86) + '==' }
const timing = { pollMs: Number(params.pollMs ?? 50), timeoutMs: Number(params.timeoutMs ?? 1200) }
let running = update === 'command' ? '0.8.6' : update === 'legacy' ? '0.8.12' : update === 'npm' ? pin.version : '0.8.16', down = false, lastRequest: unknown, chatRunning = update === 'running' || params.activeChat === true
const files = [{ path: '/sample/chart.png', description: 'Colour study (PNG)' }, { path: '/sample/archive.zip' }]
let seq = 0, fail = true
const event = (type: string, data: unknown) => ({ type: 'event', event: { seq: ++seq, time: 1700000000000 + seq * 1000, type, data } })
const records = [event('turn/start', { turn: 1 }), event('user/message', { id: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Show me the colour study.' }] }),
  event('tool/call', { turn: 1, name: 'present', callId: 'p', arguments: JSON.stringify({ files }) }), event('deliverables/presented', { turn: 1, callId: 'p', files }), event('tool/result', { message: { toolCallId: 'p' } }),
  event('assistant/message', { turn: 1, step: 1, message: { id: 'answer', content: [{ type: 'text', text: 'Here is the colour study and the source archive.' }] } }), event('turn/end', { turn: 1, reason: { kind: 'completed' } })]
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })
const ok = (value: unknown) => json({ result: { ok: true, value } })
const refused = (code: string) => json({ result: { ok: false, error: { code } } })
const external = globalThis.fetch
globalThis.fetch = (async (input, init) => {
  const url = String(input), mode = scenario()
  if (params.record && init?.body) {
    const request = JSON.parse(String(init.body)); void host.call('fixture.request', { method: url.split('/dsh/')[1], args: request.payload.args }).catch(() => {})
  }
  if (params.external && (url.includes('/companion/presented/') || url.endsWith('/capabilities'))) return external(input, init)
  if (url.endsWith('/capabilities')) {
    if (down) throw Error('disconnected')
    if (update === 'offline') setTimeout(() => network.set(false), 100)
    return json({ hostVersion: running, capabilities: { dodo: sessions, presented: mode !== 'Old companion' || running === pin.version, selfUpdate: !['legacy','command'].includes(update), control: update !== 'readOnly' } })
  }
  if (url.endsWith('/dodo/status')) return ok({ state: 'ready', workspaceId: 'private', conversations: [], running: false, waiting: 0, watching: {} })
  if (url.endsWith('/session/list')) return ok({ items: [{ sessionId: 'sample-task', running: chatRunning, ...(sessions ? { projections: { values: { title: 'Colour study' } } } : { origin: 'subagent' }) }] })
  if (url.endsWith('/v1/workspaces') || url.includes('/v1/sessions?')) return json({ items: [] })
  if (url.endsWith('/listBundles')) return ok([{ name: SELF, version: running, update: 'registry' }])
  if (url.endsWith('/listVersions')) return ok({ status: 'listed', registry: 'https://registry.npmjs.org/', versions: [{ version: '0.8.18', bundle: update === 'npm' }, { version: pin.version }] })
  if (url.endsWith('/self/status')) return ok({ running, requestId: lastRequest, phase: 'settled', application: 'applied', verified: true })
  if (url.endsWith('/self/update') || url.endsWith('/updateBundle')) {
    lastRequest = JSON.parse(String(init?.body)).payload.args.requestId
    if (update === 'restart') return ok({ result: { application: 'restart-required' }, verified: true })
    // The companion's answers (host/src/self-update.ts): installed but not the pin, turned off or not confirmed off; or
    // npm's package did not match, so nothing was installed.
    if (update === 'verify' || update === 'verifyOpen') return ok({ step: 'verify', result: { application: 'failed', error: { code: 'update_integrity_mismatch' } }, restore: { application: update === 'verify' ? 'disabled' : 'unconfirmed' } })
    if (update === 'mismatch') return refused('update_package_mismatch')
    if (update === 'refused') return refused('update_version_refused')
    if (update === 'override') return refused('update_registry_override')
    // DSH's real shape: the install failure kind is in packageResult.kind, error.code is DSH's own code.
    if (['disk','download','failed'].includes(update)) return ok({ from: '0.8.16', to: '0.8.17', step: 'install', result: { changed: false, application: 'failed', stage: 'install', target: '@jt-wang/dsh-anywhere@0.8.17', error: { code: 'operation-error' }, packageResult: { kind: update === 'disk' ? 'disk-full' : 'network' } }, restore: { changed: true, application: 'applied' } })
    if (update === 'notBack') down = true; else running = JSON.parse(String(init?.body)).payload.args.version
    throw Error('companion stopped before replying')
  }
  if (!url.includes('/companion/presented/')) return ok({ groups: [], values: {} })
  const ref = JSON.parse(String(init?.body)).payload.args
  if (Object.keys(ref).sort().join() !== 'index,seq,sessionId' || ref.seq !== 4 || ref.sessionId !== mode || ![0,1].includes(ref.index)) return refused('invalid-reference')
  const i = ref.index, data = bytesOf(i ? zip : png)
  if (url.endsWith('/stat')) {
    if (!i && mode === 'Loading') return new Promise(() => {})
    if (!i && mode === 'Failed' && fail) { fail = false; return refused('network') }
    if (!i && mode === 'Missing') return refused('workspace-file/not-found')
    return ok({ name: i ? 'archive.zip' : 'chart.png', version: 'sample-1', bytes: !i && mode === 'Preview limit' ? 11 * 1024 ** 2 : !i && mode === 'Send limit' ? 40 * 1024 ** 2 : data.length })
  }
  const meta = JSON.stringify({ result: { ok: true, value: { data: null } }, attachments: [{ path: ['data'], part: 'file' }] })
  return new Response(new Blob([`--b\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${meta}\r\n--b\r\nContent-Disposition: form-data; name="file"; filename="sample"\r\nContent-Type: application/octet-stream\r\n\r\n`, data, '\r\n--b--\r\n']), { headers: { 'content-type': 'multipart/form-data; boundary=b' } })
}) as typeof fetch
class Socket {
  readyState = 0; onopen?: () => void; onmessage?: (e: { data: string }) => void
  constructor() { setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0) }
  send(raw: string) { const m = JSON.parse(raw); if (m.type === 'open' && m.endpoint === 'session/follow') setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'item', streamId: m.streamId, value: { type: 'snapshot', records, projections: { values: { title: 'Colour study' } }, assistantStream: { revision: 0 } } }) }), 0) }
  close() { this.readyState = 3 }
}
;(globalThis as any).WebSocket = Socket
function App() {
  settings.set({ origin, key: 'synthetic' })
  catalogAnswered(true)
  if (sessions) {
    const ready = signal(false)
    if (params.neverConnected) network.set(false)
    void Promise.all([loadPrefs(), params.neverConnected ? undefined : dsh().computer()]).then(() => ready.set(true))
    return <View class="flex-1 bg-background pt-[env(safe-area-inset-top)]">
      <SessionsScreen onOpen={() => {}} newChat={() => false} onNewChatClosed={() => {}} update={{ pin, ...timing }} />
      <If when={params.record && ready()}><View testID="fixture-companion-ready" class="h-px" /></If>
      <CompanionUpdateHost pin={pin} {...timing} /><ActionSheetHost />
    </View>
  }
  if (params.surface === 'settings' || ['settingsRow','switch','autoDone','failed'].includes(update)) {
    const detail = signal(update !== 'settingsRow')
    void loadPrefs().then(() => { if (['autoDone','restart','failed','running','npm'].includes(update) || params.auto) enableAuto() })
    const store = createComputerStore(dsh, { info: () => dsh().computer() }); store.ensure()
    return <View class="flex-1 p-4 bg-background pt-[env(safe-area-inset-top)]">
      <If when={detail()} else={<ComputerGroupRow pin={pin} open={() => detail.set(true)} />}><SelfSection store={store} pin={pin} {...timing} /></If>
      <If when={update === 'running'}><PresentedCard sessionId={scenario()} file={{ path: files[0]!.path, seq: 4, index: 0 }} pin={pin} />
        <View role="button" testID="fixture-stop" onPress={() => { chatRunning = false; heard({ type: 'emit', event: 'api-session/status', args: ['sample-task', false] }) }}><Text>Finish sample task</Text></View></If>
      <CompanionUpdateHost pin={pin} {...timing} /><ActionSheetHost /></View>
  }
  const cycle = () => { const next = cases[(cases.indexOf(scenario()) + 1) % cases.length]!; fail = true; network.set(next !== 'Offline'); scenario.set(next) }
  return <View class="flex-1 bg-background pt-[env(safe-area-inset-top)]"><View role="button" testID="scenario" onPress={cycle} class="p-3"><Text class="text-foreground">{scenario()}</Text></View>
    <Each of={[scenario()]} key={s => s}>{s => <ChatScreen sessionId={s()} onTitle={() => {}} update={{ pin, ...timing }} />}</Each>
    <ActionSheetHost />
  </View>
}
mount(App)
