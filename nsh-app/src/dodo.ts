import { signal } from 'nsh'
import { isArchived, listedChats } from './chat-store.ts'
import type { Dsh } from './dsh.ts'
import { connection, offlineCache, readOnly, refreshLists } from './state.ts'

export type Card = { session: string }
export type NoteName = 'AGENTS.md' | 'MEMORY.md'
export type NoteFile = { name: NoteName; content: string; version: string; chars: number; limit: number; change: string | null }
export type NoteChange = { file: NoteName; version: string; change: string; removed: string[]; added: string[]; more?: string }
export const localId = (session: string) => session.split('/')[1]!
export const fromDodo = (rpcId?: string) => rpcId?.startsWith('dodo-') === true
const qualified = (id: unknown): id is string => typeof id === 'string' && /^[^/\s]+\/[^/\s]+$/.test(id)
export const dodoTools = ['sessions_start', 'sessions_list', 'sessions_send', 'sessions_read', 'sessions_stop', 'interactions_list', 'interactions_respond', 'events_subscribe', 'events_unsubscribe', 'events_emit', 'memory_write', 'models_list', 'sessions_model', 'memory_read'] as const
export function noteChange(text: string): NoteChange | undefined {
  const [header, ...lines] = text.replace(/\r?\n$/, '').split(/\r?\n/)
  let meta; try { meta = JSON.parse(header ?? '') } catch { return }
  if ((meta?.file !== 'AGENTS.md' && meta?.file !== 'MEMORY.md') || typeof meta.version !== 'string' || !meta.version
    || typeof meta.change !== 'string' || !meta.change
    || !Number.isSafeInteger(meta.chars) || meta.chars < 0 || !Number.isSafeInteger(meta.limit) || meta.limit <= 0) return
  if (lines.at(-1)?.startsWith('Note: ')) lines.pop()
  const change: NoteChange = { file: meta.file, version: meta.version, change: meta.change, removed: [], added: [] }
  for (const [i, line] of lines.entries()) {
    if (line.startsWith('- ')) change.removed.push(line.slice(2))
    else if (line.startsWith('+ ')) change.added.push(line.slice(2))
    else if (i === lines.length - 1 && line.startsWith('…')) change.more = line
    else return
  }
  return change
}
export function sessionCards(tool: string, text: string): Card[] {
  if (!(dodoTools as readonly string[]).includes(tool)) return []
  const cards = new Set<string>(), lines = text.trimEnd().split('\n')
  for (const line of tool === 'sessions_read' ? lines.slice(-1) : lines) {
    let c; try { c = JSON.parse(line) } catch { continue }
    // Session-only and pre-link cards are valid too; additive host fields never hide the link.
    if (qualified(c?.session)) cards.add(c.session)
  }
  return [...cards].map(session => ({ session }))
}

export type EventNotice = { file?: string; actor: string; action: string; time?: number }
/** Call only for an inbox delivery identified by its transport origin, never owner-authored prose. */
export function inboxReport(text: string) {
  const [header, ...lines] = text.split('\n'), match = /^\[Dodo inbox: (\d+) events\]$/.exec(header ?? '')
  if (!match) return
  const groups = new Map<string, string[]>()
  const entries: EventNotice[] = []
  let category: string | undefined, uniform = true
  for (const line of lines) {
    let v; try { v = JSON.parse(line) } catch { continue }
    if (typeof v?.event !== 'string') continue
    // Metadata controls presentation; no matching against human/model prose. Legacy notes have unknown attribution.
    const p = v.presentation ?? (['notes.changed', 'notes.undone'].includes(v.event) ? { group: 'notes' } : undefined)
    if (typeof p?.group !== 'string' || !p.group || category && category !== p.group) uniform = false
    else {
      category = p.group
      if (p.actor !== 'dodo') {
        let file = p.file
        if (!file && typeof v.detail === 'string') { try { file = JSON.parse(v.detail).file } catch { /* Truncated legacy detail. */ } }
        entries.push({ ...(typeof file === 'string' && { file }), actor: typeof p.actor === 'string' ? p.actor : 'unknown',
          action: p.action === 'undone' ? 'undone' : 'changed', ...(Number.isSafeInteger(p.time) && p.time > 0 && { time: p.time }) })
      }
    }
    let session = !v.event.startsWith('notes.') && qualified(v.session) ? v.session : ''
    if (!groups.has(session) && groups.size - Number(groups.has('')) >= 50) session = ''
    const events = groups.get(session)
    if (events) events.push(v.event); else groups.set(session, [v.event])
  }
  return { count: Number(match[1]), groups: [...groups].map(([session, events]) => ({ session, events })), ...(uniform && category ? { category, entries } : {}) }
}
export type InboxReport = NonNullable<ReturnType<typeof inboxReport>>

type Status = { state: 'ready'; conversations: { session: string; title: string; running: boolean; updatedAt?: number }[]; workspaceId: string; running: boolean; waiting: number; watching: Record<string, string[]>; workspaceNames?: Record<string, string> }
  | { state: 'unloaded' | 'unsupported' | 'old' | 'hidden' | 'forbidden' | 'off'; workspaceId?: string }
export const status = signal<Status>({ state: 'unloaded' }), busy = signal(false)
type Setting = { kind: 'loading' | 'unsupported' | 'failed' } | { kind: 'ready'; enabled: boolean }
export const dodoSetting = signal<Setting>({ kind: 'loading' }), savingDodo = signal(false)
export const ready = () => { const s = status(); return s.state === 'ready' ? s : undefined }
export function dodoConversations() {
  const s = ready()
  if (!s) return status().state === 'unloaded' && connection() !== 'online' && offlineCache()?.data.dodoEnabled !== false
    ? listedChats().filter(c => c.agentPreset === 'dodo' && !isArchived(c.sessionId)).sort((a, b) => b.updatedAt - a.updatedAt) : []
  const rows = new Map(listedChats().map(c => [c.sessionId, c]))
  return s.conversations.map(c => {
    const sessionId = localId(c.session), row = rows.get(sessionId)
    return { sessionId, title: row?.title || c.title, running: c.running, updatedAt: row?.updatedAt ?? c.updatedAt ?? 0, preview: row?.preview }
  }).sort((a, b) => b.updatedAt - a.updatedAt)
}
export const conversation = (id: string) => ready()?.conversations.find(c => localId(c.session) === id)
export const watched = (id: string) => ready()?.watching[conversation(id)?.session ?? ''] ?? []
// Status can advertise a conversation whose snapshot this phone was refused.
export const refusedSnapshots = signal<ReadonlyMap<string, 'http/403' | 'http/404'>>(new Map())
let client: Dsh | undefined, revision = 0
export function linkDodo(next?: Dsh) {
  refusedSnapshots.set(new Map())
  client = next; revision++; status.set({ state: 'unloaded' }); busy.set(false)
  dodoSetting.set({ kind: 'loading' }); savingDodo.set(false)
  // The replacement screen can mount before the previous link's screen is cleaned up.
  return () => { if (client === next) linkDodo() }
}
async function request(method: 'status' | 'new-conversation') {
  if (!client || busy() || method !== 'status' && readOnly()) return
  const api = client, cache = offlineCache(), seq = ++revision, change = method !== 'status'
  const before = change ? new Set(ready()?.conversations.map(c => c.session)) : undefined
  if (change) busy.set(true)
  const setStatus = (next: Status) => status.set({ workspaceId: status().workspaceId, ...next })
  let advertised = change
  let confirmed: boolean | undefined
  try {
    if (!change) {
      const caps = await api.computer(); if (seq !== revision) return
      advertised = caps.dodo
      if (!caps.dodoSettings) dodoSetting.set({ kind: 'unsupported' })
      else if (!savingDodo()) void api.companion<{ enabled: boolean }>('dodo/settings', {}).then(v => {
        if (seq === revision && confirmed === undefined && !savingDodo()) {
          cache?.setDodoEnabled(v.enabled)
          dodoSetting.set({ kind: 'ready', enabled: v.enabled })
        }
      }, () => { if (seq === revision && confirmed === undefined && !savingDodo()) dodoSetting.set({ kind: 'failed' }) })
      if (!caps.dodo) { status.set({ state: 'old' }); return }
    }
    const next = await api.companion<Status & { created?: string }>(`dodo/${method}`, {})
    if (seq === revision) {
      if (next.state === 'ready' || next.state === 'off') {
        confirmed = next.state === 'ready'
        cache?.setDodoEnabled(confirmed)
        if (!change && dodoSetting().kind !== 'unsupported' && !savingDodo()) dodoSetting.set({ kind: 'ready', enabled: confirmed })
      }
      setStatus(next.state === 'ready' || next.state === 'unsupported' || next.state === 'off' ? next : { state: 'old' })
      if (change && next.state === 'ready') {
        refreshLists.update(n => n + 1)
        if (qualified(next.created)) return localId(next.created)
        const added = next.conversations.filter(c => !before!.has(c.session))
        return added.length === 1 ? localId(added[0]!.session) : null
      }
    }
  } catch (e) {
    if (seq !== revision) return
    const code = (e as { code?: string }).code
    if (['forbidden', 'http/403', 'unauthorized'].includes(code ?? '')) setStatus({ state: advertised && code !== 'unauthorized' ? 'forbidden' : 'hidden' })
    else if (change) throw e // Status reads retry on the existing foreground refresh.
  } finally { if (change && seq === revision) busy.set(false) }
}
export const refreshDodo = () => request('status')
export const newConversation = () => request('new-conversation')
export async function stopWatching(id: string, session: string) {
  const api = client, coordinator = conversation(id)?.session
  if (!api || !coordinator || readOnly() || connection() !== 'online') return
  const seq = ++revision
  const next = await api.companion<Status>('dodo/unwatch', { coordinator, session })
  if (client === api && revision === seq) status.set(next)
}
export async function setDodoEnabled(on: boolean) {
  if (!client || readOnly() || client.computerInfo()?.control === false || dodoSetting().kind !== 'ready' || savingDodo()) return
  const api = client, cache = offlineCache()
  savingDodo.set(true)
  try {
    const v = await api.companion<{ enabled: boolean }>('dodo/settings', { enabled: on })
    if (client !== api) return
    cache?.setDodoEnabled(v.enabled)
    dodoSetting.set({ kind: 'ready', enabled: v.enabled })
    await refreshDodo()
    if (client === api) refreshLists.update(n => n + 1)
  } finally { if (client === api) savingDodo.set(false) }
}

export async function readNotes() { return (await client!.companion<{ files: NoteFile[] }>('dodo/notes', {})).files }
export async function writeNote(file: NoteName, version: string, content: string) { return client!.companion<NoteFile>('dodo/notes-write', { file, version, content }) }
export async function undoNote(file: NoteName, change: string) { return client!.companion<NoteFile>('dodo/notes-undo', { file, change }) }
