// A fabricated reply of the reported shape through the real chat/follow renderer, with no computer or private data.
import { host, mount, signal, Storage, Text, View, type TextLayoutLine } from 'nsh'
import { ChatScreen } from './src/chat.tsx'
import { settings } from './src/state.ts'
import './assets/fonts/Geist-Regular.ttf'
import './assets/fonts/GeistMono-Regular.ttf'

const params = (host.params ?? {}) as { measure?: boolean; streaming?: boolean; control?: boolean }
const beforeCode = 'I ran '
const afterCode = ' and counted the entries with '
const sentence = " (the first pass stopped on a stale lock file left by last night's sync, so I removed it and ran the rebuild again). To look up a term, press ⌘K in the Quillmark reader — new entries appear at the top of the results list."
const tail = params.control ? sentence.replace('⌘', 'X') : sentence
const body = `${beforeCode}\`quill index --rebuild\`${afterCode}\`wc -l\`${tail}`
const answer = 'Quillmark\'s glossary is rebuilt — job `58114` wrote `/opt/quillmark/share/glossary.idx` with 3,214 entries.\n\n' + body
const last = 'results list.'
const end = signal(params.streaming ? tail.indexOf(last) : tail.length)
const sockets: FakeSocket[] = []
let seq = 0, revision = 0
const event = (type: string, data: unknown) => ({ type: 'event', event: { type, seq: ++seq, time: 1700000000000 + seq, data, surfaceOp: 'append' } })
const message = () => event('assistant/message', { turn: 1, step: 3, message: { id: 'answer', role: 'assistant', content: [{ type: 'text', text: answer }] } })
const stream = (type: string, extra: Record<string, unknown> = {}) => ({ type: 'assistant-stream', frame: { type, revision: ++revision, attemptId: 'answer-stream', turn: 1, step: 3, ...extra } })
const push = (frame: unknown) => { for (const s of sockets) s.push(frame) }
function append() {
  end.set(tail.length)
  push(stream('chunk', { chunk: { type: 'text-delta', index: 0, text: last } }))
}
function settle() {
  push(message())
  push(stream('end', { outcome: { kind: 'committed', seq } }))
  push(event('turn/end', { turn: 1, reason: { kind: 'completed' } }))
}
class FakeSocket {
  readyState = 0
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  onerror?: () => void
  follow?: string
  constructor(_url: string) { sockets.push(this); setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0) }
  send(raw: string) {
    const m = JSON.parse(raw)
    if (m.type !== 'open' || m.endpoint !== 'session/follow') return
    this.follow = m.streamId
    const records = [
      event('user/message', { id: 'question', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Rebuild the Quillmark glossary index' }] }),
      event('turn/start', { turn: 1 }),
      event('assistant/message', { turn: 1, step: 1, message: { id: 'think-1', role: 'assistant', content: [{ type: 'reasoning', text: 'Check that the glossary CLI is installed before rebuilding.' }] } }),
      event('tool/call', { turn: 1, callId: 'version', name: 'bash', arguments: JSON.stringify({ command: 'quill --version', description: 'Check the glossary CLI' }) }),
      event('tool/result', { message: { toolCallId: 'version', isError: false } }),
      event('assistant/message', { turn: 1, step: 2, message: { id: 'think-2', role: 'assistant', content: [{ type: 'reasoning', text: 'The CLI is present; a stale lock may block the first pass.' }] } }),
    ]
    if (!params.streaming) records.push(message(), event('turn/end', { turn: 1, reason: { kind: 'completed' } }))
    setTimeout(() => {
      this.push({ type: 'snapshot', header: { id: 's1' }, cursor: seq, hasMore: false, projections: { values: { title: 'Reply line spacing' } }, assistantStream: { revision: 0 }, records })
      if (params.streaming) {
        this.push(stream('start'))
        this.push(stream('chunk', { chunk: { type: 'text-delta', index: 0, text: answer.slice(0, -last.length) } }))
      }
    }, 0)
  }
  push(value: unknown) { if (this.follow) this.onmessage?.({ data: JSON.stringify({ type: 'item', streamId: this.follow, value }) }) }
  close() { this.readyState = 3; this.onclose?.() }
}
;(globalThis as any).WebSocket = FakeSocket
globalThis.fetch = async () => new Response(JSON.stringify({ result: { ok: true, value: { groups: [], values: {} } } }), { headers: { 'content-type': 'application/json' } })

function App() {
  settings.set({ origin: 'http://127.0.0.1:40001/dsh', key: 'synthetic' })
  const measured = (e: { lines: TextLayoutLine[] }) => Storage.setItem('reply-lines', JSON.stringify(e.lines))
  return <View class="flex-1 bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
    <View class="flex-row items-center justify-between px-[22px] py-3">
      <Text class="text-foreground text-[17px]">Reply line spacing</Text>
      <If when={params.streaming}>
        <View role="button" testID="append" onPress={append} class="p-2"><Text class="text-foreground">Append</Text></View>
        <View role="button" testID="settle" onPress={settle} class="p-2"><Text class="text-foreground">Finish</Text></View>
      </If>
    </View>
    <If when={params.measure} else={<ChatScreen sessionId="s1" onTitle={() => {}} />}>
      {/* Same public Text engine, fonts and inline sizes as TextView's paragraph. Its line callback exposes baselines. */}
      <View class="px-[22px]">
        <Text testID="measured-reply" onTextLayout={measured} class="text-foreground text-[15px] leading-[23px]">
          {beforeCode}<Text class="font-mono text-[13px]">quill index --rebuild</Text>{afterCode}<Text class="font-mono text-[13px]">wc -l</Text>{tail.slice(0, end())}
        </Text>
      </View>
    </If>
  </View>
}
mount(App)
