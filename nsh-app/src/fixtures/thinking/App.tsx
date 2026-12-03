// Synthetic follow frames exercise the real chat/List; no installed DSH or user content.
import { mount, signal, Text, View } from 'nsh'
import { ChatScreen } from '../../chat.tsx'
import { settings } from '../../state.ts'

const origin = 'http://127.0.0.1:40001/dsh'
// Native renders use the same synthetic transport, without a computer or background HTTP errors.
globalThis.fetch = (async () => new Response(JSON.stringify({ result: { ok: true, value: { groups: [], values: {} } } }), { headers: { 'content-type': 'application/json' } })) as typeof fetch
const sockets: FakeSocket[] = []
let seq = 0, turn = 0, grown = 0, finished = false
const event = (type: string, data: unknown) => ({ type: 'event', event: { type, seq: ++seq, time: 1700000000000 + turn * 20000 + (type === 'turn/start' ? 0 : type === 'turn/end' ? 12000 : seq), data, surfaceOp: 'append' } })
const user = (id: string, text: string) => event('user/message', { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })
const assistant = (id: string, type: 'text' | 'reasoning', text: string) => event('assistant/message', { turn, step: 1, message: { id, role: 'assistant', content: [{ type, text }] } })
const records = [event('turn/start', { turn }), user('older', 'Earlier question'), assistant('old', 'reasoning', 'Earlier thought.'), assistant('older-answer', 'text', 'Earlier answer.'), event('turn/end', { turn, reason: { kind: 'completed' } })]
turn++
records.push(event('turn/start', { turn }), user('question', 'Current question'),
  assistant('a1', 'reasoning', Array.from({ length: 55 }, (_, i) => `First thought paragraph ${i}.`).join('\n\n')),
  event('tool/call', { turn, callId: 'files', name: 'bash', arguments: JSON.stringify({ command: 'ls', description: 'List files' }) }),
  event('tool/result', { message: { toolCallId: 'files', isError: false } }),
  assistant('interim', 'text', 'Interim message.'), assistant('a2', 'reasoning', 'Second independent thought.'))
const snapshot = () => ({ type: 'snapshot', header: { id: 's1' }, cursor: seq, hasMore: false, projections: { values: { title: 'Thinking controls' } }, assistantStream: { revision: 0 }, records })
class FakeSocket {
  readyState = 0
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  onerror?: () => void
  follow?: string
  constructor(_url: string) { sockets.push(this); setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0) }
  send(raw: string) { const m = JSON.parse(raw); if (m.type === 'open' && m.endpoint === 'session/follow') { this.follow = m.streamId; setTimeout(() => this.push(), 0) } }
  push(value: unknown = snapshot()) { if (this.readyState === 1 && this.follow) this.onmessage?.({ data: JSON.stringify({ type: 'item', streamId: this.follow, value }) }) }
  close() { this.readyState = 3; this.onclose?.() }
}
;(globalThis as any).WebSocket = FakeSocket
function append(...frames: typeof records) { records.push(...frames); for (const frame of frames) for (const socket of sockets) socket.push(frame) }
const grow = () => { if (!finished) append(assistant(`more${++grown}`, 'reasoning', `New thought ${grown}.`)) }
const finish = () => { if (!finished) append(assistant('answer', 'text', 'Final answer.'), event('turn/end', { turn, reason: { kind: 'completed' } })); finished = true }
function App() {
  const mounted = signal(true)
  settings.set({ origin, key: 'synthetic' })
  return <View class="flex-1 bg-background pt-[env(safe-area-inset-top)]">
    <View class="px-4 py-2 flex-row items-center justify-between"><Text class="text-foreground text-[17px]">Thinking controls</Text><View role="button" testID="grow" onPress={grow} class="p-2"><Text class="text-primary">Append reasoning</Text></View></View>
    <View role="button" testID="mount-chat" onPress={() => mounted.set(!mounted())}><Text>Toggle chat</Text></View>
    <View role="button" testID="finish" onPress={finish}><Text>Finish turn</Text></View>
    <If when={mounted()}><ChatScreen sessionId="s1" at="older" onTitle={() => {}} /></If>
  </View>
}
mount(App)
