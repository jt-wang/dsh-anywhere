// A synthetic follow stream driven by buttons on both the headless and native hosts.
import { mount, Text, View } from 'nsh'
import { ChatScreen } from '../../chat.tsx'
import { settings } from '../../state.ts'

const origin = 'http://127.0.0.1:40001/dsh'
let started = false
globalThis.fetch = (async (url: string, init?: { body?: string }) => {
  if (String(url).includes('session/prompt') && !started) {
    started = true
    const req = JSON.parse(init!.body!).payload.args.request
    frames.push(event('user/message', { id: 'sent', role: 'user', source: { kind: 'user', rpcId: req.requestId }, content: [{ type: 'text', text: 'Sent from phone' }] }), event('turn/start', { turn: 1 }))
    frames.push({ type: 'assistant-stream', frame: { type: 'start', revision: ++revision, attemptId: `att${step}`, turn: 1, step } })
    setTimeout(() => { for (const s of sockets) s.flushFrames() }, 0)
  }
  return new Response(JSON.stringify({ result: { ok: true, value: { groups: [], values: {} } } }), { headers: { 'content-type': 'application/json' } }) }) as typeof fetch
const sockets: FakeSocket[] = []
let seq = 0, revision = 0, step = 1, chunkInStep = 0
const event = (type: string, data: unknown) => ({ type: 'event', event: { type, seq: ++seq, time: 1700000000000 + seq, data, surfaceOp: 'append' } })
const user = (id: string, text: string) => event('user/message', { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })
const assistant = (id: string, content: unknown[]) => event('assistant/message', { turn: 1, step: 1, message: { id, role: 'assistant', content } })
function snapshot() {
  const records: unknown[] = []
  for (let t = 0; t < 4; t++) {
    records.push(user(`u${t}`, `Earlier question ${t}`), event('turn/start', { turn: 1 }))
    records.push(assistant(`a${t}`, [{ type: 'text', text: Array.from({ length: 12 }, (_, i) => `Old answer ${t}.${i} with some words to wrap the line a little bit further.`).join('\n\n') }]))
    records.push(event('turn/end', { reason: { kind: 'completed' } }))
  }
  records.push(user('question', 'Current question'))
  return { type: 'snapshot', header: { id: 's1' }, cursor: 100, hasMore: false, projections: { values: { title: 'Streaming' } },
    assistantStream: { revision: 0 }, records }
}
const frames: unknown[] = []
function tick() {
  if (!started) {
    started = true
    frames.push(event('turn/start', { turn: 1 }), { type: 'assistant-stream', frame: { type: 'start', revision: ++revision, attemptId: `att${step}`, turn: 1, step } })
  }
  chunkInStep++
  if (chunkInStep <= 4) frames.push({ type: 'assistant-stream', frame: { type: 'chunk', revision: ++revision, attemptId: `att${step}`, time: 1, chunk: { type: 'reasoning-delta', index: 0, text: `Reasoning ${step}.${chunkInStep} goes on. ` } } })
  else if (chunkInStep <= 12) frames.push({ type: 'assistant-stream', frame: { type: 'chunk', revision: ++revision, attemptId: `att${step}`, time: 1, chunk: { type: 'text-delta', index: 1, text: Array.from({ length: 8 }, (_, i) => `Streamed paragraph ${step}.${chunkInStep}.${i}.`).join('\n\n') + '\n\n' } } })
  else {
    const id = `m${step}`, call = `c${step}`
    frames.push({ type: 'assistant-stream', frame: { type: 'end', revision: ++revision, attemptId: `att${step}` } })
    frames.push(event('assistant/message', { turn: 1, step, message: { id, role: 'assistant', content: [{ type: 'reasoning', text: Array.from({ length: 14 }, (_, i) => `Thought ${step}.${i}: weighing the next move with enough words to wrap onto a second line.`).join('\n\n') }, { type: 'tool-call', id: call, name: 'bash', arguments: '{"command":"ls"}' }] } }))
    frames.push(event('tool/call', { turn: 1, callId: call, name: 'bash', arguments: JSON.stringify({ command: 'ls', description: `List ${step}` }) }))
    frames.push(event('tool/result', { message: { toolCallId: call, isError: false } }))
    step++; chunkInStep = 0
    frames.push(event('step/start', { step }))
    frames.push({ type: 'assistant-stream', frame: { type: 'start', revision: ++revision, attemptId: `att${step}`, turn: 1, step } })
  }
  for (const s of sockets) s.flushFrames()
}
class FakeSocket {
  readyState = 0
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  onerror?: () => void
  follow?: string
  sent = 0
  constructor(_url: string) { sockets.push(this); setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0) }
  send(raw: string) { const m = JSON.parse(raw); if (m.type === 'open' && m.endpoint === 'session/follow') { this.follow = m.streamId; setTimeout(() => { this.onmessage?.({ data: JSON.stringify({ type: 'item', streamId: this.follow, value: snapshot() }) }) }, 0) } }
  flushFrames() { if (!this.follow) return; for (; this.sent < frames.length; this.sent++) this.onmessage?.({ data: JSON.stringify({ type: 'item', streamId: this.follow, value: frames[this.sent] }) }) }
  close() { this.readyState = 3; this.onclose?.() }
}
;(globalThis as any).WebSocket = FakeSocket
function App() {
  settings.set({ origin, key: 'synthetic' })
  return <View class="flex-1 bg-background pt-[env(safe-area-inset-top)]">
    <View role="button" testID="tick" onPress={() => tick()} class="p-2"><Text class="text-primary">Tick</Text></View>
    <View role="button" testID="step" onPress={() => { for (let i = 0; i < 13; i++) tick() }} class="p-2"><Text>Stream step</Text></View>
    <ChatScreen sessionId="s1" onTitle={() => {}} />
  </View>
}
mount(App)
