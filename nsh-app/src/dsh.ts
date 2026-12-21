// DSH's web-client protocol, as the Desktop's own web app speaks it, through the companion's owner proxy.
// Calls: POST /api/<method> {type:'client-request', rpcId, method, payload:{args}} → {result:{ok, value|error}}.
// Streams: one WebSocket at /api/remote.mux carrying {type:'open'|'item'|'cancel', streamId, endpoint, payload:{args}}
// up and {type:'item'|'error'|'end', streamId, value|error} down. A reopened follow starts with a fresh snapshot.
// NSH's WebSocket cannot set headers, so the socket carries the device key in the query (the proxy strips it).
// The phone's link to the computer can die without a word (a tunnel kept while the app was away): a socket that does
// not open within `connectMs` and a call or a /v1 read not answered within `rpcMs` count as failures, and after two
// failures in a row the shell is asked to rebuild the link (`onStuck`) before the next try. A rebuilt link can die the
// same way (the app went away again while the computer was still out of reach), so while the failures go on it is
// rebuilt again, at most once every `rebuildMs`.
import { diagnostics } from './diagnostics.ts'
import { signal } from 'nsh'

export interface SocketLike {
  onopen: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
  readyState: number
  send(data: string): void
  close(): void
}
export class DshError extends Error { constructor(public code: string, message: string) { super(message) } }
/** A refusal in a complete RPC answer, as distinct from losing the answer during a write. */
export class DshRefusal extends DshError {}
export type ConnectionState = 'connecting' | 'online' | 'offline'

const diagnosticOutcome = (e: unknown) => e instanceof DshError ? e.code === 'timeout' ? 'timeout' : e.code === 'unauthorized' ? 'unauthorized' : e.code.startsWith('http/') ? 'http_error' : e.code === 'network' ? 'network_error' : 'rpc_error' : 'network_error'
const contentLength = (res: Response) => { const n = res.headers?.get?.('content-length'); return n && /^\d{1,12}$/.test(n) ? Number(n) : undefined }

interface Stream { id: string; endpoint: string; args: unknown; onItem: (v: unknown) => void; onError?: (e: DshError) => void }

/** A value holding bytes (workspaceFiles/readBytes) comes as multipart (dsh-client-connection `fullResponse`): the
 * envelope in `metadata` with null where each byte array sat, and `attachments` naming the part that fills each place. */
async function withBytes(res: Response): Promise<any> {
  const form = await res.formData()
  const meta = form.get('metadata')
  const body = JSON.parse(typeof meta === 'string' ? meta : await (meta as Blob | null)?.text() ?? '')
  for (const a of Array.isArray(body?.attachments) ? body.attachments : []) {
    const part = form.get(a?.part), path: (string | number)[] = Array.isArray(a?.path) ? a.path : []
    if (part === null || !path.length) continue
    const bytes = typeof part === 'string' ? new TextEncoder().encode(part) : new Uint8Array(await part.arrayBuffer())
    let at = body?.result?.value
    for (const key of path.slice(0, -1)) at = at?.[key]
    if (at && typeof at === 'object') at[path.at(-1)!] = bytes
  }
  return body
}

let counter = 0
const nextId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}`

export class Dsh {
  readonly computerInfo = signal<Awaited<ReturnType<Dsh['computer']>> | undefined>(undefined)
  private socket: SocketLike | undefined
  private streams = new Map<string, Stream>()
  private retry: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private attempt = 0
  private failures = 0
  private rebuiltAt = -Infinity
  private connecting: ReturnType<typeof setTimeout> | undefined
  private unanswered: ReturnType<typeof setTimeout> | undefined
  onState: (s: ConnectionState) => void = () => {}
  onControl: (allowed: boolean) => void = () => {}
  /** When the next try is; undefined while one is under way, or when none is coming (`hold`). */
  onRetryAt: (at: number | undefined) => void = () => {}
  private held = false
  private foreground = true
  private retryEnabled = true

  constructor(public origin: string, private readonly key: string, private readonly io: { fetch?: typeof fetch; socket?: (url: string) => SocketLike; retryMs?: number; connectMs?: number; rpcMs?: number; rebuildMs?: number; now?: () => number; onStuck?: () => unknown } = {}) {}

  /** Two failures in a row: the link itself may be dead, so the shell rebuilds it. A rebuilt link gets time for a whole
   * try (two of them by default) before two more failures rebuild it again: the calls its rebuilding cut short fail
   * at once and must not take the new link down with them. A clock set back does not hold the next rebuild off. */
  private failed() {
    if (!this.retryEnabled || ++this.failures < 2) return
    const now = (this.io.now ?? Date.now)(), since = now - this.rebuiltAt
    if (since >= 0 && since < (this.io.rebuildMs ?? Math.max(60_000, 2 * (this.io.connectMs ?? 10_000)))) return
    this.rebuiltAt = now; this.failures = 0
    Promise.resolve(this.io.onStuck?.()).catch(() => {})
  }
  private worked() { this.failures = 0; this.rebuiltAt = -Infinity }

  async rpc<T = any>(method: string, args: Record<string, unknown>): Promise<T> { return this.call<T>(`${this.origin}/api/${method}`, method, args) }

  /** A call the companion answers itself (host/src/server.ts, /dsh/companion/*), in the same envelope as DSH's. */
  async companion<T = any>(method: string, args: Record<string, unknown>): Promise<T> { return this.call<T>(`${this.origin}/companion/${method}`, method, args) }

  /** The computer as the companion describes it (host/src/server.ts GET /v1/capabilities): its name (`computerName`,
   * else the companion's configured `hostName`), the companion's and DSH's versions, and whether the companion has the
   * Progress and Dodo calls (`capabilities.progress` and `capabilities.dodo`; older companions omit them), and whether this phone may change the
   * computer (`capabilities.control`: false for a phone that may only read chats; an older companion leaves it out). */
  async computer(): Promise<{ name: string; companionVersion: string; release: string; dshVersion: string; progress: boolean; dodo: boolean; dodoSettings?: boolean; presented?: true; selfUpdate?: true; control?: boolean }> {
    const v = await this.getV1<Record<string, unknown>>('capabilities')
    const text = (x: unknown) => (typeof x === 'string' ? x : '')
    const caps = v.capabilities && typeof v.capabilities === 'object' ? v.capabilities as Record<string, unknown> : {}
    this.onControl(caps.control !== false)
    const info = { name: text(v.computerName) || text(v.hostName), companionVersion: text(v.hostVersion), release: text(v.release), dshVersion: text(v.upstreamVersion), progress: caps.progress === true, dodo: caps.dodo === true, ...(caps.dodoSettings === true ? { dodoSettings: true } : {}), ...(caps.presented === true ? { presented: true as const } : {}), ...(caps.selfUpdate === true ? { selfUpdate: true as const } : {}), ...(typeof caps.control === 'boolean' ? { control: caps.control } : {}) }
    this.computerInfo.set(info)
    return info
  }

  async getV1<T>(path: string): Promise<T> {
    const finish = diagnostics.request(path.split('?')[0]!)
    let outcome = 'network_error', status: number | undefined, bytes: number | undefined
    // Given up after rpcMs, reply body included, as a call is: a body that never comes would otherwise hold whoever
    // waits on it (the reachability check, the chats page's first read) for good.
    const cancel = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { cancel.abort(); reject(new DshError('timeout', 'The computer did not answer')) }, this.io.rpcMs ?? 20_000) })
    try {
      let res: Response
      // These reads count for the link as DSH's calls do: until the computer has described itself (a cold start, a
      // new link) the app makes no other call, and a phone that may only read never does.
      try { res = await Promise.race([(this.io.fetch ?? fetch)(`${this.origin.replace(/\/dsh\/?$/, '')}/v1/${path}`, { method: 'GET', headers: { authorization: `Bearer ${this.key}` }, signal: cancel.signal } as RequestInit), timeout]) }
      catch (e) { this.failed(); throw e instanceof DshError ? e : new DshError('network', 'Can’t reach your computer') }
      this.worked()
      status = res.status; if (diagnostics.accepts('network')) bytes = contentLength(res)
      if (res.status === 401) throw new DshError('unauthorized', 'The computer did not accept this phone')
      if (!res.ok) throw new DshError(`http/${res.status}`, `HTTP ${res.status}`)
      const v = await Promise.race([res.json() as Promise<T>, timeout])
      outcome = 'ok'
      return v
    } catch (e) { outcome = diagnosticOutcome(e); throw e } finally { clearTimeout(timer); finish(outcome, status, bytes) }
  }

  private async call<T>(url: string, method: string, args: Record<string, unknown>): Promise<T> {
    const finish = diagnostics.request(method)
    let outcome = 'network_error', status: number | undefined, bytes: number | undefined
    const rpcId = nextId()
    // Given up after rpcMs, reply body included; the request is cancelled then, so the computer stops the work it was
    // doing for it (a Progress list).
    const cancel = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { cancel.abort(); reject(new DshError('timeout', 'The computer did not answer')) }, this.io.rpcMs ?? 20_000) })
    try {
      let res: Response
      try {
        res = await Promise.race([(this.io.fetch ?? fetch)(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
          body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }),
          signal: cancel.signal,
        } as RequestInit), timeout])
      } catch (e) { this.failed(); throw e instanceof DshError ? e : new DshError('network', 'Can’t reach your computer') }
      this.worked()
      status = res.status; if (diagnostics.accepts('network')) bytes = contentLength(res)
      if (res.status === 401) throw new DshError('unauthorized', 'The computer did not accept this phone')
      if (!res.ok) throw new DshError(`http/${res.status}`, `HTTP ${res.status}`)
      const body = await Promise.race([/^\s*multipart\//i.test(res.headers?.get?.('content-type') ?? '') ? withBytes(res) : res.json(), timeout])
      const result = body?.result
      if (result?.ok === true) { outcome = 'ok'; return result.value as T }
      throw new DshRefusal(result?.error?.code ?? 'unknown', result?.error?.message ?? '')
    } catch (e) { outcome = diagnosticOutcome(e); throw e } finally { clearTimeout(timer); finish(outcome, status, bytes) }
  }

  /** Opens a logical stream on the shared socket; returns its cancel. Reopened after every reconnect. */
  stream(endpoint: string, args: unknown, onItem: (v: unknown) => void, onError?: (e: DshError) => void): () => void {
    const s: Stream = { id: nextId(), endpoint, args, onItem, onError }
    this.streams.set(s.id, s)
    if (this.socket?.readyState === 1) this.sendOpen(s); else this.ensure()
    return () => { if (this.streams.delete(s.id)) this.send({ type: 'cancel', streamId: s.id }) }
  }

  /** A stream that also carries items up (DSH's terminal/attach). `send` is false while the stream is not open on a
   * live socket; after a drop it reopens under a new id, which the host treats as a new attachment. */
  duplex(endpoint: string, args: unknown, onItem: (v: unknown) => void, onError?: (e: DshError) => void): { send: (value: unknown) => boolean; stop: () => void } {
    const s: Stream = { id: nextId(), endpoint, args, onItem, onError }
    this.streams.set(s.id, s)
    if (this.socket?.readyState === 1) this.sendOpen(s); else this.ensure()
    return {
      send: (value) => this.visible(s) && this.streams.get(s.id) === s && this.socket?.readyState === 1 && this.send({ type: 'item', streamId: s.id, value }),
      stop: () => { if (this.streams.delete(s.id)) this.send({ type: 'cancel', streamId: s.id }) },
    }
  }

  /** Tries the socket now instead of waiting for the next retry, with short pauses again. A try still waiting is given
   * up: one begun while the app was away (where Android gives it no network) would only time out. */
  retryNow(): void {
    clearTimeout(this.retry); this.attempt = 0; this.held = false
    if (!this.streams.size) return
    const waiting = this.socket
    if (waiting && waiting.readyState !== 1) {
      this.socket = undefined; clearTimeout(this.connecting); clearTimeout(this.unanswered); this.unanswered = undefined
      waiting.onopen = waiting.onmessage = waiting.onclose = waiting.onerror = null
      try { waiting.close() } catch {}
    }
    this.ensure()
  }

  /** Keep notifications and the terminal's lifetime hold, but stop display traffic until a fresh snapshot is useful. */
  setForeground(active: boolean): void {
    if (this.foreground === active) return
    this.foreground = active
    for (const s of [...this.streams.values()]) {
      if (s.endpoint === '$events' || s.endpoint === 'terminal/retain') continue
      if (!active) this.send({ type: 'cancel', streamId: s.id })
      else {
        this.streams.delete(s.id); s.id = nextId(); this.streams.set(s.id, s)
        if (this.socket?.readyState === 1) this.sendOpen(s)
      }
    }
  }

  /** No offline or idle-background reconnect loop; an already healthy notification socket stays open. */
  setRetryEnabled(enabled: boolean): void {
    if (this.retryEnabled === enabled) return
    this.retryEnabled = enabled
    if (enabled) this.ensure()
    else {
      clearTimeout(this.retry); this.onRetryAt(undefined)
      const socket = this.socket
      if (socket && socket.readyState !== 1) {
        this.socket = undefined; clearTimeout(this.connecting)
        socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
        try { socket.close() } catch {}
      }
    }
  }

  /** No more tries until `retryNow`: trying again can't help, as with a computer that refuses this phone. */
  hold(): void { this.held = true; clearTimeout(this.retry); this.onRetryAt(undefined) }

  close(): void { this.closed = true; clearTimeout(this.retry); clearTimeout(this.connecting); clearTimeout(this.unanswered); this.streams.clear(); this.socket?.close() }

  private visible(s: Stream) { return this.foreground || s.endpoint === '$events' || s.endpoint === 'terminal/retain' }
  /** Every stream starts with a frame (a follow's snapshot, $events' ready). A socket that carries nothing back within
   * `rpcMs` of an open has died without a word (a NAT or proxy that dropped the connection while it was idle, with no
   * close the phone could see): it is dropped, and every stream reopens on a new one. */
  private sendOpen(s: Stream) {
    const socket = this.socket
    if (!this.visible(s) || !socket || !this.send({ type: 'open', streamId: s.id, endpoint: s.endpoint, payload: { args: s.args } }) || this.unanswered !== undefined) return
    this.unanswered = setTimeout(() => { this.unanswered = undefined; if (this.socket === socket) { this.drop(socket); try { socket.close() } catch {} } }, this.io.rpcMs ?? 20_000)
  }

  /** A socket can die before it says so: a failed send drops it, and every stream reopens on the next one. */
  private send(message: unknown): boolean {
    const socket = this.socket
    if (socket?.readyState !== 1) return false
    try { socket.send(JSON.stringify(message)); return true } catch { this.drop(socket); try { socket.close() } catch {} return false }
  }

  private drop(socket: SocketLike) {
    if (this.socket !== socket) return
    this.socket = undefined
    clearTimeout(this.connecting); clearTimeout(this.unanswered); this.unanswered = undefined
    this.failed()
    this.onState('offline')
    if (this.closed || this.streams.size === 0 || this.held || !this.retryEnabled) return
    const wait = this.io.retryMs ?? (this.foreground ? Math.min(15_000, 500 * 2 ** this.attempt++) : 60_000)
    clearTimeout(this.retry); this.retry = setTimeout(() => this.ensure(), wait)
    this.onRetryAt(Date.now() + wait)
  }

  private ensure() {
    if (this.closed || this.held || !this.retryEnabled || this.socket || !this.streams.size) return
    const url = `${this.origin.replace(/^http/, 'ws')}/api/remote.mux?dshm_key=${encodeURIComponent(this.key)}`
    const socket = (this.io.socket ?? ((u: string) => new WebSocket(u) as unknown as SocketLike))(url)
    this.socket = socket
    this.onRetryAt(undefined)
    this.onState('connecting')
    clearTimeout(this.connecting)
    this.connecting = setTimeout(() => { if (this.socket === socket && socket.readyState !== 1) { this.drop(socket); try { socket.close() } catch {} } }, this.io.connectMs ?? 10_000)
    socket.onopen = () => {
      clearTimeout(this.connecting)
      this.attempt = 0
      this.worked()
      this.onState('online')
      // Old stream ids belong to the dead socket: give every stream a new one and reopen it.
      const all = [...this.streams.values()]; this.streams.clear()
      for (const s of all) { s.id = nextId(); this.streams.set(s.id, s); this.sendOpen(s) }
    }
    socket.onmessage = (e) => {
      if (this.socket === socket) { clearTimeout(this.unanswered); this.unanswered = undefined }
      let m: any; try { m = JSON.parse(e.data) } catch { return }
      const s = this.streams.get(m?.streamId); if (!s || !this.visible(s)) return
      if (m.type === 'item') s.onItem(m.value)
      else if (m.type === 'error') { this.streams.delete(s.id); s.onError?.(new DshError(m.error?.code ?? 'unknown', m.error?.message ?? '')) }
      else if (m.type === 'end') this.streams.delete(s.id)
    }
    socket.onclose = () => this.drop(socket)
    socket.onerror = () => { this.drop(socket); try { socket.close() } catch {} }
  }
}
