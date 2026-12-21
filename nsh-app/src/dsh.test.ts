// The phone speaks DSH's own web-client protocol through the companion's owner proxy:
// POST /api/<method> with a client-request envelope, and logical streams over /api/remote.mux.
import { expect, test } from 'nsh/test'
import { Dsh, type SocketLike } from './dsh.ts'

class FakeSocket implements SocketLike {
  sent: any[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = 0
  constructor(public url: string) {}
  send(data: string) { this.sent.push(JSON.parse(data)) }
  close() { this.readyState = 3; this.onclose?.() }
  open() { this.readyState = 1; this.onopen?.() }
  push(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }) }
}

test('background cancels display streams, retains notifications and terminal lifetime, and resumes with fresh ids', () => {
  const socket = new FakeSocket('synthetic')
  const dsh = new Dsh('http://h', 'k', { socket: () => socket })
  const got: unknown[] = []
  dsh.stream('$events', {}, (v) => got.push(v))
  dsh.stream('terminal/retain', {}, () => {})
  dsh.stream('session/follow', {}, (v) => got.push(v))
  const terminal = dsh.duplex('terminal/attach', {}, (v) => got.push(v))
  socket.open()
  const old = socket.sent.filter((m) => m.type === 'open')
  dsh.setForeground(false)
  expect(socket.sent.filter((m) => m.type === 'cancel').map((m) => m.streamId)).toEqual(old.slice(2).map((m) => m.streamId))
  for (const m of old) socket.push({ type: 'item', streamId: m.streamId, value: m.endpoint })
  expect(got).toEqual(['$events'])
  expect(terminal.send({ type: 'write', data: 'never replay' })).toBe(false)
  dsh.setForeground(true)
  const resumed = socket.sent.filter((m) => m.type === 'open').slice(4)
  expect(resumed.map((m) => m.endpoint)).toEqual(['session/follow', 'terminal/attach'])
  expect(resumed.every((m) => !old.some((o) => o.streamId === m.streamId))).toBe(true)
  socket.push({ type: 'item', streamId: old[2].streamId, value: 'stale' })
  socket.push({ type: 'item', streamId: resumed[0].streamId, value: 'fresh snapshot' })
  expect(got).toEqual(['$events', 'fresh snapshot'])
  expect(socket.sent.some((m) => m.type === 'item')).toBe(false)
  dsh.close()
})

test('offline or idle background cannot reconnect through new streams or retryNow; authorization hold survives lifecycle resume', async () => {
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s }, retryMs: 1 })
  dsh.stream('$events', {}, () => {})
  sockets[0].open()
  dsh.setRetryEnabled(false)
  sockets[0].close()
  dsh.stream('session/follow', {}, () => {})
  dsh.retryNow()
  await new Promise((r) => setTimeout(r, 10))
  expect(sockets.length).toBe(1)
  dsh.hold()
  dsh.setRetryEnabled(true)
  expect(sockets.length).toBe(1)
  dsh.retryNow()
  expect(sockets.length).toBe(2)
  dsh.close()
})

test('rpc sends the client-request envelope with the device key and unwraps the result', async () => {
  const calls: { url: string; init: any }[] = []
  const fetchImpl = async (url: any, init: any) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ type: 'server-response', rpcId: JSON.parse(init.body).rpcId, result: { ok: true, value: { items: [] } } }) } as any }
  const dsh = new Dsh('http://127.0.0.1:19446', 'k3y', { fetch: fetchImpl, socket: (u) => new FakeSocket(u) })
  expect(await dsh.rpc('session/list', { _request: {} })).toEqual({ items: [] })
  expect(calls[0]!.url).toBe('http://127.0.0.1:19446/api/session/list')
  expect(calls[0]!.init.headers.authorization).toBe('Bearer k3y')
  const body = JSON.parse(calls[0]!.init.body)
  expect([body.type, body.method, body.payload]).toEqual(['client-request', 'session/list', { args: { _request: {} } }])
})

test('a DSH error comes back as an error with its code', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ type: 'server-response', rpcId: 'x', result: { ok: false, error: { code: 'session/not-found', message: 'gone' } } }) }) as any
  const dsh = new Dsh('http://h', 'k', { fetch: fetchImpl, socket: (u) => new FakeSocket(u) })
  let code = ''
  try { await dsh.rpc('session/prompt', {}) } catch (e) { code = (e as { code?: string }).code ?? '' }
  expect(code).toBe('session/not-found')
})

test('streams ride one mux socket keyed by streamId; after a drop they reopen and get a fresh snapshot', async () => {
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://127.0.0.1:19446', 'k3y', { fetch: (async () => { throw new Error('unused') }) as any, socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, retryMs: 0 })
  const got: unknown[] = []
  const stop = dsh.stream('session/follow', { request: { address: { kind: 'session', sessionId: 's1' }, assistantStream: true, maxMessages: 100 } }, (item) => got.push(item))
  expect(sockets[0]!.url).toBe('ws://127.0.0.1:19446/api/remote.mux?dshm_key=k3y')
  sockets[0]!.open()
  const open = sockets[0]!.sent.find((m) => m.endpoint === 'session/follow')
  expect(open.type).toBe('open')
  expect(open.payload.args.request.address.sessionId).toBe('s1')
  sockets[0]!.push({ type: 'item', streamId: open.streamId, value: { type: 'snapshot', n: 1 } })
  sockets[0]!.push({ type: 'item', streamId: 'other', value: { type: 'snapshot', n: 99 } })
  expect(got).toEqual([{ type: 'snapshot', n: 1 }])
  sockets[0]!.close()
  await new Promise((r) => setTimeout(r, 5))
  expect(sockets.length).toBe(2)
  sockets[1]!.open()
  const reopened = sockets[1]!.sent.find((m) => m.endpoint === 'session/follow')
  sockets[1]!.push({ type: 'item', streamId: reopened.streamId, value: { type: 'snapshot', n: 2 } })
  expect(got).toEqual([{ type: 'snapshot', n: 1 }, { type: 'snapshot', n: 2 }])
  stop()
  expect(sockets[1]!.sent.at(-1)).toEqual({ type: 'cancel', streamId: reopened.streamId })
})

test('a socket that died without saying so: opening a stream never throws into the screen, and it reopens on a fresh socket', async () => {
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { fetch: (async () => { throw new Error('unused') }) as any, socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, retryMs: 0 })
  dsh.stream('$events', {}, () => {})
  sockets[0]!.open()
  sockets[0]!.send = () => { throw new Error('WebSocket outbound queue is full or closed') }
  const got: unknown[] = []
  expect(() => dsh.stream('session/follow', { request: {} }, (v) => got.push(v))).not.toThrow()
  await new Promise((r) => setTimeout(r, 5))
  expect(sockets.length).toBe(2)
  sockets[1]!.open()
  expect(sockets[1]!.sent.map((m) => m.endpoint).sort()).toEqual(['$events', 'session/follow'])
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Waits for `ok` (timers run late on a busy machine), failing after `ms`. */
const until = async (ok: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error('condition not met'); await wait(5) } }

test('a socket that never opens is given up after the connect timeout, reported offline, and tried again', async () => {
  const sockets: FakeSocket[] = []; const states: string[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, connectMs: 30, retryMs: 10 })
  dsh.onState = (s) => states.push(s)
  dsh.stream('session/follow', {}, () => {})
  await until(() => sockets.length >= 2)
  expect(sockets[0]!.readyState).toBe(3)
  expect(states.slice(0, 2)).toEqual(['connecting', 'offline'])
  sockets.at(-1)!.open()
  expect(states.at(-1)).toBe('online')
  dsh.close()
})

// Seen on the Android emulator: the app came back while a try begun in the background (where Android gives it no
// network) was still waiting; trying now did nothing, that try timed out, and the next waited the longest pause, 15 s.
test('trying now gives up a try still waiting and starts over, with short pauses again', async () => {
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, connectMs: 10_000 })
  dsh.stream('$events', {}, () => {})
  expect(sockets.length).toBe(1)
  dsh.retryNow()
  expect(sockets.length).toBe(2)
  expect(sockets[0]!.readyState).toBe(3)
  sockets[1]!.close() // the new try fails too: the next one comes after the shortest pause
  await until(() => sockets.length >= 3, 1_500)
  dsh.close()
})

// A link rebuilt once can die again before anything works (the app was away again): one rebuild per run of failures
// left the phone on "Reconnecting" until the app was restarted.
test('while connecting keeps failing, the phone is asked to rebuild its link again, but not before the pause between rebuilds has passed', async () => {
  let rebuilt = 0, clock = 1_000
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, connectMs: 60_000, retryMs: 5, rebuildMs: 500, now: () => clock, onStuck: () => { rebuilt++ } })
  const fail = async () => { const n = sockets.length; sockets.at(-1)!.close(); await until(() => sockets.length > n) }
  dsh.stream('session/follow', {}, () => {})
  await fail(); expect(rebuilt).toBe(0)
  await fail(); expect(rebuilt).toBe(1) // the second failure in a row
  for (let i = 0; i < 6; i++) await fail() // the calls the rebuilding cut short, and tries on the new link
  clock += 499; await fail()
  expect(rebuilt).toBe(1)
  clock += 1; await fail(); await fail() // the pause has passed and it still fails: rebuilt once more
  expect(rebuilt).toBe(2)
  for (let i = 0; i < 6; i++) await fail()
  expect(rebuilt).toBe(2)
  clock -= 10_000; await fail() // a phone clock set back must not hold the next rebuild off until it catches up
  expect(rebuilt).toBe(3)
  dsh.close()
})

test('unless set, the pause between rebuilds is two connection tries, and never under a minute', async () => {
  for (const [connectMs, pause] of [[60_000, 120_000], [15, 60_000]] as const) {
    let rebuilt = 0, clock = 5_000
    const dsh = new Dsh('http://h', 'k', { fetch: (() => Promise.reject(new Error('down'))) as any, socket: (u) => new FakeSocket(u), connectMs, now: () => clock, onStuck: () => { rebuilt++ } })
    const fail = () => dsh.rpc('session/list', {}).catch(() => {})
    await fail(); await fail(); expect(rebuilt).toBe(1)
    clock += pause - 1; await fail(); await fail()
    expect(rebuilt).toBe(1)
    clock += 1; await fail()
    expect(rebuilt).toBe(2)
  }
})

// Until the computer has described itself (a cold start, a new link) the app reads only that description, and a phone
// that may only read chats never makes one of DSH's calls: a link dead from the start was never rebuilt.
test('reads the companion answers itself count for the link as DSH\'s calls do: two unanswered in a row rebuild it, any answer starts the count again', async () => {
  let rebuilt = 0, answer: 'none' | 401 = 'none'
  const fetchImpl = () => answer === 'none' ? Promise.reject(new Error('down')) : Promise.resolve({ ok: false, status: 401, headers: { get: () => null } })
  const dsh = new Dsh('http://h/dsh', 'k', { fetch: fetchImpl as any, socket: (u) => new FakeSocket(u), onStuck: () => { rebuilt++ } })
  const read = () => dsh.computer().then(() => 'answered', (e) => (e as { code?: string }).code)
  expect(await read()).toBe('network')
  answer = 401; expect(await read()).toBe('unauthorized') // the computer answered: the link is alive
  answer = 'none'; expect(await read()).toBe('network')
  expect(rebuilt).toBe(0)
  expect(await dsh.getV1('workspaces').then(() => 'answered', (e) => (e as { code?: string }).code)).toBe('network')
  expect(rebuilt).toBe(1)
})

test('a link that worked again is rebuilt at its next two failures in a row, without waiting out the pause', async () => {
  let rebuilt = 0
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, connectMs: 60_000, retryMs: 5, rebuildMs: 500, now: () => 1_000, onStuck: () => { rebuilt++ } })
  const fail = async () => { const n = sockets.length; sockets.at(-1)!.close(); await until(() => sockets.length > n) }
  dsh.stream('session/follow', {}, () => {})
  await fail(); await fail(); await fail(); await fail()
  expect(rebuilt).toBe(1)
  sockets.at(-1)!.open() // the rebuilt link works
  await fail(); expect(rebuilt).toBe(1) // one failure is not a dead link
  await fail(); expect(rebuilt).toBe(2)
  dsh.close()
})

// When the phone gives up, it cancels the request, so the computer stops the list it was running for it.
test('a call the phone gives up on is cancelled, and a reply body that stalls is given up too', async () => {
  const signals: AbortSignal[] = []
  const never = (_: unknown, init: any) => { signals.push(init.signal); return new Promise<never>(() => {}) }
  const dsh = new Dsh('http://h', 'k', { fetch: never as any, socket: (u) => new FakeSocket(u), rpcMs: 30 })
  let code = ''
  try { await dsh.companion('progress/list', {}) } catch (e) { code = (e as { code?: string }).code ?? '' }
  expect(code).toBe('timeout')
  expect(signals[0]?.aborted).toBe(true)
  const stalls = (_: unknown, init: any) => { signals.push(init.signal); return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: () => new Promise(() => {}) }) }
  const slow = new Dsh('http://h', 'k', { fetch: stalls as any, socket: (u) => new FakeSocket(u), rpcMs: 30 })
  code = ''
  const settled = await Promise.race([slow.companion('progress/list', {}).then(() => 'answered', e => { code = (e as { code?: string }).code ?? ''; return 'failed' }), new Promise(r => setTimeout(() => r('stuck'), 500))])
  expect([settled, code, signals[1]?.aborted]).toEqual(['failed', 'timeout', true])
})

// The app reads the computer's description before anything else and on every reachability check: one whose body never
// came hung that check for good, so the phone stayed on "isn't answering" after the computer was back.
test('a /v1 read whose body stalls after the headers is given up and cancelled, as a call is', async () => {
  const signals: AbortSignal[] = []
  const stalls = (_: unknown, init: any) => { signals.push(init.signal); return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: () => new Promise(() => {}) }) }
  const dsh = new Dsh('http://h/dsh', 'k', { fetch: stalls as any, socket: (u) => new FakeSocket(u), rpcMs: 30 })
  let code = ''
  const settled = await Promise.race([dsh.computer().then(() => 'answered', e => { code = (e as { code?: string }).code ?? ''; return 'failed' }), new Promise(r => setTimeout(() => r('stuck'), 500))])
  expect([settled, code, signals[0]?.aborted]).toEqual(['failed', 'timeout', true])
})

test('a call the computer never answers fails with a timeout instead of waiting forever', async () => {
  const dsh = new Dsh('http://h', 'k', { fetch: () => new Promise(() => {}), socket: (u) => new FakeSocket(u), rpcMs: 30 })
  let code = ''
  try { await dsh.rpc('session/list', {}) } catch (e) { code = (e as { code?: string }).code ?? '' }
  expect(code).toBe('timeout')
})

test('an answer that carries bytes comes as multipart, as DSH sends readBytes: the bytes land where the envelope says', async () => {
  // dsh-client-connection fullResponse: a `metadata` part with null where bytes sat, one `bytes-N` part per array.
  const meta = { type: 'server-response', rpcId: 'x', result: { ok: true, value: { offset: 0, data: null, eof: true, absolutePath: '/w/project/logo.png', version: 'v1', bytes: 4 } },
    attachments: [{ path: ['data'], codec: 'bytes', part: 'bytes-0' }] }
  const body = ['--b', 'Content-Disposition: form-data; name="bytes-0"; filename="blob"', 'Content-Type: application/octet-stream', '', 'GIF8',
    '--b', 'Content-Disposition: form-data; name="metadata"', '', JSON.stringify(meta), '--b--', ''].join('\r\n')
  const fetchImpl = async () => new Response(body, { headers: { 'content-type': 'multipart/form-data; boundary=b' } })
  const dsh = new Dsh('http://h', 'k', { fetch: fetchImpl as any, socket: (u) => new FakeSocket(u) })
  const v = await dsh.rpc<{ data: Uint8Array; version: string }>('workspaceFiles/readBytes', {})
  expect([...v.data]).toEqual([71, 73, 70, 56])
  expect(v.version).toBe('v1')
})

// A connection that a NAT or proxy dropped while idle can stay open on the phone and carry nothing either way: a chat
// opened on it stayed on Connecting… and approvals stopped coming, until the app went to the background and back.
test('a socket that carries nothing back for a stream opened on it is dropped, and every stream reopens on a new one', async () => {
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, rpcMs: 30, retryMs: 0 })
  const got: unknown[] = []
  dsh.stream('$events', {}, () => {})
  sockets[0]!.open()
  sockets[0]!.push({ type: 'item', streamId: sockets[0]!.sent[0].streamId, value: { type: 'ready', clientId: 'c1' } })
  await wait(80) // quiet after answering is fine
  expect(sockets.length).toBe(1)
  dsh.stream('session/follow', {}, (v) => got.push(v)) // the link has died without a word: this open is never answered
  await until(() => sockets.length === 2)
  expect(sockets[0]!.readyState).toBe(3)
  sockets[1]!.open()
  expect(sockets[1]!.sent.map((m) => m.endpoint).sort()).toEqual(['$events', 'session/follow'])
  const follow = sockets[1]!.sent.find((m) => m.endpoint === 'session/follow')
  sockets[1]!.push({ type: 'item', streamId: follow.streamId, value: 'snapshot' })
  expect(got).toEqual(['snapshot'])
  await wait(80)
  expect(sockets.length).toBe(2)
  dsh.close()
})

test('a duplex stream carries items up on its current stream id, and reopens as a new attachment after a drop', async () => {
  const sockets: FakeSocket[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, retryMs: 0 })
  const got: unknown[] = []
  const link = dsh.duplex('terminal/attach', { agentId: 's1', id: 't1' }, (v) => got.push(v))
  expect(link.send({ type: 'write', sequence: 1, data: 'x' })).toBe(false) // not open yet
  sockets[0]!.open()
  const open = sockets[0]!.sent.find((m) => m.type === 'open')
  expect([open.endpoint, open.payload.args]).toEqual(['terminal/attach', { agentId: 's1', id: 't1' }])
  expect(link.send({ type: 'write', sequence: 1, data: 'ls' })).toBe(true)
  expect(sockets[0]!.sent.at(-1)).toEqual({ type: 'item', streamId: open.streamId, value: { type: 'write', sequence: 1, data: 'ls' } })
  sockets[0]!.close()
  await until(() => sockets.length === 2)
  sockets[1]!.open()
  const reopened = sockets[1]!.sent.find((m) => m.type === 'open')
  link.send({ type: 'write', sequence: 1, data: 'again' })
  expect(sockets[1]!.sent.at(-1)).toEqual({ type: 'item', streamId: reopened.streamId, value: { type: 'write', sequence: 1, data: 'again' } })
  link.stop()
  expect(sockets[1]!.sent.at(-1)).toEqual({ type: 'cancel', streamId: reopened.streamId })
  expect(link.send({ type: 'write', sequence: 2, data: 'late' })).toBe(false)
})

// The companion's own route beside DSH's (host/src/server.ts GET /v1/capabilities): the computer's name and versions.
test('the computer\'s own description comes from the companion beside DSH, with the device key', async () => {
  const calls: { url: string; init: any }[] = []
  const fetchImpl = async (url: any, init: any) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ hostName: 'Studio', hostVersion: '0.7.13', upstreamVersion: '0.2.1-rc.3' }) } as any }
  const dsh = new Dsh('http://127.0.0.1:19446/dsh', 'k3y', { fetch: fetchImpl, socket: (u) => new FakeSocket(u) })
  // A companion before 0.8.1 names no release.
  expect(await dsh.computer()).toEqual({ name: 'Studio', companionVersion: '0.7.13', release: '', dshVersion: '0.2.1-rc.3', progress: false, dodo: false })
  expect(calls[0]!.url).toBe('http://127.0.0.1:19446/v1/capabilities')
  expect([calls[0]!.init.method ?? 'GET', calls[0]!.init.headers.authorization]).toEqual(['GET', 'Bearer k3y'])
})

test('says when the next try is, and that none is coming once held; trying now lifts the hold', async () => {
  const sockets: FakeSocket[] = []
  const at: (number | undefined)[] = []
  const dsh = new Dsh('http://h', 'k', { socket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s }, connectMs: 10_000, retryMs: 60 })
  dsh.onRetryAt = (t) => at.push(t)
  dsh.stream('$events', {}, () => {})
  const before = Date.now()
  sockets[0]!.close()
  expect(typeof at.at(-1)).toBe('number')
  expect(at.at(-1)! >= before + 60).toBe(true)
  await until(() => sockets.length === 2) // the try it announced
  expect(at.at(-1)).toBe(undefined)
  dsh.hold()
  sockets[1]!.close()
  expect(at.at(-1)).toBe(undefined)
  await new Promise((r) => setTimeout(r, 120))
  expect(sockets.length).toBe(2)
  dsh.retryNow()
  expect(sockets.length).toBe(3)
  sockets[2]!.close()
  expect(typeof at.at(-1)).toBe('number')
  dsh.close()
})

// A companion with the Progress page's calls says so with capabilities.progress (host/src/server.ts); an older one leaves it out.
test('the computer says whether its companion has the Progress page', async () => {
  const answer = (body: unknown) => new Dsh('http://127.0.0.1:19446/dsh', 'k3y', { fetch: (async () => ({ ok: true, status: 200, json: async () => body })) as any, socket: (u) => new FakeSocket(u) })
  expect((await answer({ hostName: 'Studio', capabilities: { progress: true } }).computer()).progress).toBe(true)
  expect((await answer({ hostName: 'Studio', capabilities: { sessions: true } }).computer()).progress).toBe(false)
  expect((await answer({ hostName: 'Studio', capabilities: { progress: 'yes' } }).computer()).progress).toBe(false)
})
