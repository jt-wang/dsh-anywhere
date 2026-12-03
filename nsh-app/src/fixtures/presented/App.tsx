import { host, mount, signal, Text, View } from 'nsh'
import { ChatScreen } from '../../chat.tsx'
import { bytesOf } from '../../attach.ts'
import { network, settings } from '../../state.ts'
import { png, zip } from './sample.ts'

const origin = 'http://127.0.0.1:40001/dsh', params = host.params ?? {}
const cases = ['Ready', 'Loading', 'Failed', 'Missing', 'Preview limit', 'Send limit', 'Old companion', 'Offline']
const scenario = signal(String(params.scenario ?? 'Ready')), computer = signal(false)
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
  if (params.external && (url.includes('/companion/presented/') || url.endsWith('/capabilities'))) return external(input, init)
  if (url.endsWith('/capabilities')) return json({ capabilities: { presented: mode !== 'Old companion' } })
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
  const cycle = () => { const next = cases[(cases.indexOf(scenario()) + 1) % cases.length]!; fail = true; computer.set(false); network.set(next !== 'Offline'); scenario.set(next) }
  return <View class="flex-1 bg-background pt-[env(safe-area-inset-top)]"><View role="button" testID="scenario" onPress={cycle} class="p-3"><Text class="text-foreground">{scenario()}</Text></View>
    <If when={computer()}><Text>Computer settings</Text></If>
    <Each of={[scenario()]} key={s => s}>{s => <ChatScreen sessionId={s()} onTitle={() => {}} onComputer={() => computer.set(true)} />}</Each>
  </View>
}
mount(App)
