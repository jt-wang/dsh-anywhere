// Real screens, entirely synthetic transport and shell (including on a device).
import '../header/fake.ts'
import { host, keyboardFrame, Storage, windowSize, type ViewRef } from 'nsh'
import { INSTRUCTIONS_LIMIT, MEMORY_LIMIT } from '../../../../host/src/dodo-limits.ts'
import { notifyPrefs } from '../../prefs.ts'
import { refreshLists } from '../../state.ts'
import type { NoteName } from '../../dodo.ts'
import type { Selection } from '../../models.ts'
import { noteUsageProbe } from '../../dodo-notes.tsx'
const params = (host.params ?? {}) as { dodo?: string; open?: string; report?: string; notices?: 'group' | 'external' | 'undo'; empty?: boolean; recoverMs?: number; toast?: boolean; watched?: number; watchedBy?: string; contextPercent?: number; dodoEnabled?: boolean; notes?: 'sample' | 'conflict' | 'stale'; modelRefused?: boolean }, mode = params.dodo ?? 'ready', open = params.open
const scoped = mode.startsWith('readonly') || mode === 'forbidden'
let enabled = params.dodoEnabled ?? true
// The app interprets this launch parameter as a notification session ID. Open only after status has arrived.
delete params.open
let notify: ((v: unknown) => void) | undefined, network: ((v: unknown) => void) | undefined
const on = host.on.bind(host)
;(host as any).on = (event: string, fn: (v: unknown) => void) => { if (event === 'notify.open') notify = fn; if (event === 'network') network = fn; return on(event, fn) }
const archivedSessionIds = new Set<string>(mode === 'readonly-session-links' ? ['draft'] : mode.includes('archived') ? ['dodo'] : [])
const multi = mode.startsWith('multi-'), idle = mode === 'idle' || mode === 'undo-context' || archivedSessionIds.size > 0 || ['multi-idle', 'multi-three', 'multi-long-name'].includes(mode), approval = !idle && mode !== 'dispatching'
const workers = [{ id: 'child', title: 'Fix login redirect', running: !idle, waitingForAnswer: false }, { id: 'draft', title: 'Release notes draft', running: !idle, waitingForAnswer: approval }].map((c, i) => ({ ...c, running: typeof params.watched === 'number' ? i < params.watched : c.running, workspaceId: 'sample-app', updatedAt: Date.now(), canExecute: !scoped }))
const coordinator = { ...workers[0], id: 'dodo', title: mode === 'multi-three' ? 'Release checks' : mode === 'multi-long-name' ? 'Release readiness and follow-up for next week’s launch' : 'Dodo', workspaceId: 'private', running: !idle }
const dodos = [{ ...coordinator, preview: idle && !multi ? '' : 'Latest update' }]
function addConversation(updatedAt: number, fresh = false) {
  const n = dodos.length + 1, id = n === 2 ? 'extra' : n === 3 ? 'third' : `dodo-${n}`
  dodos.push({ ...coordinator, id, title: fresh ? '' : n === 2 ? 'Planning' : n === 3 ? (mode === 'multi-three' ? 'Weekly triage' : 'Release checks') : `Conversation ${n}`, running: false, updatedAt, preview: fresh ? '' : n === 2 ? 'Outline the next milestone' : 'Review the release checklist' })
  return `sample/${id}`
}
if (multi) addConversation(coordinator.updatedAt - 2000)
if (mode === 'multi-three') addConversation(coordinator.updatedAt - 1000)
const unwatched = new Set<string>()
const ready = () => {
  const watching = params.watched !== undefined ? { 'sample/dodo': [], [`sample/${params.watchedBy ?? 'dodo'}`]: workers.slice(0, params.watched).map(c => `sample/${c.id}`) } : { 'sample/dodo': idle ? [] : ['sample/child', 'sample/draft'], ...(multi && !idle ? { 'sample/extra': ['sample/draft', 'sample/review'] } : {}) }
  return { state: 'ready', workspaceId: mode.endsWith('explicit-workspace-id') ? 'mobile-private' : 'private', conversations: dodos.filter(c => !archivedSessionIds.has(c.id)).map(c => ({ session: `sample/${c.id}`, title: c.title, running: c.running, updatedAt: c.updatedAt })), running: !idle, waiting: approval ? 1 : 0, watching: Object.fromEntries(Object.entries(watching).map(([owner, ids]) => [owner, ids.filter(id => !unwatched.has(`${owner}:${id}`))])), ...(mode === 'explicit-watching' ? { workspaceNames: Object.fromEntries(workers.map(w => [`sample/${w.id}`, 'Configured project'])) } : {}) }
}
const pendingStatus = mode === 'pending-status'
const hasDodo = !['unsupported', 'old-companion', 'readonly-old', 'forbidden'].includes(mode)
let first = true, changes = 0, answers = 0
const workerModels = new Map<string, Selection>([
  ['child', { provider: 'sample', model: 'sample-pro' }],
  ['draft', { provider: 'sample', model: 'sample-flash' }],
])
const modelProjection = (id: string) => {
  const next = workerModels.get(id)
  return next ? { modelSelection: { lastUsed: null, next } } : {}
}
const rpc = (value: unknown) => new Response(JSON.stringify({ result: { ok: true, value } }))
const content = (text: string) => [{ type: 'text', text }]
const charsOf = (text: string) => [...text].length
const memory = '# Memory\n\n## Tasks\n- Fix login redirect: waiting for review.\n\n## Owner preferences\nPrefers short reports.'
const memoryChange = 'sample-memory-change'
let noteChanges = 0
const notes: Record<NoteName, { content: string; version: number; limit: number; previous?: { content: string; id: string } }> = {
  'AGENTS.md': { content: '# Rules\n- Use the Sample project for docs work.\n- Report only when a task is done or stuck.', version: 1, limit: INSTRUCTIONS_LIMIT },
  'MEMORY.md': { content: memory, version: 2, limit: MEMORY_LIMIT, previous: { content: memory.replace('short', 'detailed'), id: params.notes === 'stale' ? 'later-change-at-same-version' : memoryChange } },
}
const note = (name: NoteName) => {
  const { content, limit, version, previous } = notes[name]
  return { name, content, limit, version: String(version), chars: charsOf(content), change: previous?.id ?? null }
}
const noteRefused = (code: string, message: string) => new Response(JSON.stringify({ result: { ok: false, error: { code, message } } }))
let noteConflict = params.notes === 'conflict'
if (params.notes === 'conflict') {
  let footer: ViewRef
  noteUsageProbe.ref = node => { footer = node }
  on('fixture.notes-geometry', async () => {
    const measured = await footer?.measure()
    const keyboardHeight = keyboardFrame().height
    await Storage.setItem('fixture.notes-geometry', JSON.stringify({ keyboardHeight, keyboardTop: windowSize().height - keyboardHeight,
      footerBottom: measured ? measured.pagePosition.y + measured.bounds.size.height : null }))
  })
}
const request = 'Check the two sessions.'
const snapshotReply = mode === 'readonly-session-links' ? '[Open redirect worker](#dsh-session/sample/child)\n\n[Unknown session](#dsh-session/sample/missing)\n\n[Other computer](#dsh-session/elsewhere/child)\n\n[Archived worker](#dsh-session/sample/draft)' : mode === 'idle' && params.watched === undefined ? 'Nothing is running and nothing needs you.' : mode === 'idle' && params.watched === 1 ? 'The redirect fix is running. Nothing needs you.' : 'The redirect fix is running. The release notes need your approval.'
const foldedLinks = mode === 'folded-session-links'
const reply = mode === 'undo-context' ? '[Fix login redirect](#dsh-session/sample/child) is ready for review in Sample project.' : mode === 'idle' && params.watched === undefined ? 'Nothing is running and nothing needs you.' : mode === 'idle' && params.watched === 1 ? 'Still running: [Fix login redirect](#dsh-session/sample/child). Nothing needs you.' : `Still running: [${foldedLinks ? 'Open redirect worker' : 'Fix login redirect'}](#dsh-session/sample/child). The release notes need your approval.` + (mode === 'session-links' || foldedLinks ? '\n\n[Unknown session](#dsh-session/sample/missing)\n\n[Other computer](#dsh-session/elsewhere/child)' : '')
const outcomes = mode.endsWith('tool-outcomes')
const steps = outcomes ? [['memory_write', 'completed'], ['events_emit', 'completed'], ['sessions_stop', 'failed'], ['sessions_send', 'in_progress']] as const : [['sessions_start', 'completed'], ['sessions_list', 'completed']] as const
const report = ['[Dodo inbox: 2 events]', ...['session.turn_end', 'session.report'].map(event => JSON.stringify({ event, session: 'sample/child', workspace: 'sample-app', title: 'Earlier title', detail: 'Sample report detail' }))].join('\n')
const noticeReports = Array.from({ length: params.notices === 'group' ? 16 : 1 }, (_, i) => '[Dodo inbox: 1 events]\n' + JSON.stringify({
  event: params.notices === 'undo' ? 'notes.undone' : 'notes.changed',
  presentation: { group: 'notes', file: i % 2 ? 'AGENTS.md' : 'MEMORY.md', actor: i === 15 ? 'dodo' : params.notices === 'undo' || i % 2 ? 'editor' : 'external', action: params.notices === 'undo' ? 'undone' : 'changed', time: Date.UTC(2025, 0, 1, 9, i) },
}))
let unavailable = mode === 'cold-offline', socket: FakeSocket | undefined, recovery: ReturnType<typeof setTimeout> | undefined
const recover = () => { clearTimeout(recovery); recovery = undefined; unavailable = false; network?.({ online: true }) }
const disconnect = () => { unavailable = true; socket?.close(); network?.({ online: true }); if (params.recoverMs && mode !== 'computer-offline') recovery = setTimeout(recover, params.recoverMs) }
// Count the capture window from the diagnosis, not from the brief drop the connection bar hides.
const call = host.call.bind(host)
;(host as any).call = (name: string, ...args: [unknown?, { timeout?: number }?]) => {
  if (name === 'link.diagnose' && mode === 'computer-offline' && unavailable && params.recoverMs && recovery === undefined) recovery = setTimeout(recover, params.recoverMs)
  return call(name, ...args)
}
on('fixture.recover', recover)
on('fixture.disconnect', disconnect)
let snapshotRefused = mode.startsWith('readonly-refused-')
on('fixture.snapshot-readable', () => { snapshotRefused = false })
let promptedDodo: string | undefined
on('fixture.autotitle', () => {
  const chat = dodos.at(-1)
  if (chat && !chat.title && chat.id === promptedDodo) {
    chat.title = 'Release checks'
    refreshLists.update(n => n + 1)
  }
})
;(globalThis as any).fetch = async (url: string, init: RequestInit = {}) => {
  if (unavailable) throw new Error('No answer')
  if (scoped && url.includes('/dsh/api/')) { await Storage.setItem('fixture-relay', 'rpc'); return new Response('', { status: 403 }) }
  if (url.endsWith('/v1/capabilities')) return new Response(JSON.stringify({ computerName: 'Sample computer', capabilities: { ...(['old-companion', 'readonly-old'].includes(mode) ? {} : { dodo: true }), ...(params.dodoEnabled === undefined ? {} : { dodoSettings: true }), control: !scoped } }))
  if (url.endsWith('/api/$events/result')) {
    const { eventId, outcome } = JSON.parse(String(init.body)).payload.args
    await Storage.setItem('fixture-answer', `${++answers}:${eventId}:${outcome.value}`); return rpc({})
  }
  if (url.endsWith('/dodo/settings')) {
    const args = JSON.parse(String(init.body)).payload.args
    if (typeof args.enabled === 'boolean') {
      if (scoped) return new Response('', { status: 403 })
      enabled = args.enabled
    }
    return rpc({ enabled })
  }
  if (url.endsWith('/dodo/unwatch')) {
    if (scoped) return new Response('', { status: 403 })
    const { coordinator, session } = JSON.parse(String(init.body)).payload.args
    unwatched.add(`${coordinator}:${session}`)
    await Storage.setItem('fixture-unwatch', `${coordinator}:${session}`)
    return rpc(ready())
  }
  if (url.endsWith('/dodo/status')) {
    if (pendingStatus) return new Promise(() => {})
    if (first) { first = false; setTimeout(() => { if (open === 'dodo' || open === 'child') notify?.({ id: open }); if (mode === 'offline') network?.({ online: false }); if (mode === 'computer-offline') disconnect() }, 100) }
    return mode === 'forbidden' ? new Response('', { status: 403 }) : rpc(!enabled ? { state: 'off', workspaceId: 'private' } : mode === 'unsupported' ? { state: 'unsupported', reason: 'no-tools' } : ready())
  }
  if (url.endsWith('/companion/dodo/notes')) return rpc({ files: [note('AGENTS.md'), note('MEMORY.md')] })
  if (url.endsWith('/dodo/notes-write') || url.endsWith('/dodo/notes-undo')) {
    if (scoped) return new Response('', { status: 403 })
    const { file, version, change, content } = JSON.parse(String(init.body)).payload.args as { file: NoteName; version?: string; change?: string; content: string }
    const current = notes[file], undo = url.endsWith('/notes-undo')
    if (undo ? !current.previous || current.previous.id !== change : version !== String(current.version)) return noteRefused('conflict', 'changed')
    if (!undo && noteConflict) {
      noteConflict = false
      notes[file] = { ...current, content: current.content + '\nKeep review notes in the Sample project.', previous: { content: current.content, id: `sample-change-${++noteChanges}` }, version: current.version + 1 }
      return noteRefused('conflict', 'changed')
    }
    if (!undo && charsOf(content) > current.limit) return noteRefused('too_large', 'too large')
    notes[file] = { ...current, version: current.version + 1, content: undo ? current.previous!.content : content,
      previous: undo ? undefined : { content: current.content, id: `sample-change-${++noteChanges}` } }
    return rpc(note(file))
  }
  if (url.endsWith('/api/workspace/archiveSession') || url.endsWith('/api/workspace/unarchiveSession')) {
    const { sessionId } = JSON.parse(String(init.body)).payload.args.request
    const restore = url.endsWith('/unarchiveSession')
    if (restore) archivedSessionIds.delete(sessionId); else archivedSessionIds.add(sessionId)
    await Storage.setItem(restore ? 'fixture-unarchive' : 'fixture-archive', sessionId)
    return rpc({ archivedSessionIds: [...archivedSessionIds] })
  }
  if (url.endsWith('/dodo/new-conversation')) {
    changes++; await Storage.setItem('fixture-' + url.split('/').at(-1), String(changes)); await new Promise(r => setTimeout(r, 200))
    const created = addConversation(Date.now(), true)
    if (mode === 'old-new-conversation-ambiguous') addConversation(Date.now(), true)
    return rpc(mode.startsWith('old-new-conversation') ? ready() : { ...ready(), created })
  }
  if (url.endsWith('/api/session/prompt')) { const { sessionId, content } = JSON.parse(String(init.body)).payload.args.request; promptedDodo = sessionId; await Storage.setItem('fixture-prompt', sessionId + ':' + content[0].text); return rpc({ accepted: true }) }
  if (url.endsWith('/api/session/projections')) return rpc({ values: { contextPressure: { projectedTokens: params.contextPercent ?? 1, contextWindow: 100 } } })
  if (url.endsWith('/api/session/rename')) {
    const { sessionId, title } = JSON.parse(String(init.body)).payload.args.request
    const chat = dodos.find(c => c.id === sessionId)
    if (chat) chat.title = title
    return rpc({ title })
  }
  if (url.endsWith('/api/session/modelCatalog')) return rpc({
    default: { provider: 'sample', model: 'sample-flash' },
    groups: [{ id: 'sample', name: 'Sample provider', models: [{ id: 'sample-pro', name: 'Sample Pro' }, { id: 'sample-flash', name: 'Sample Flash' }] }],
  })
  if (url.endsWith('/api/session/selectModel')) {
    if (params.modelRefused) return new Response(JSON.stringify({ result: { ok: false, error: { code: 'session/model-unavailable', message: 'Select an available model before sending a message.' } } }))
    const { sessionId, provider, model, reasoningEffort } = JSON.parse(String(init.body)).payload.args.request
    if (workerModels.has(sessionId)) workerModels.set(sessionId, { provider, model, reasoningEffort })
    return rpc({})
  }
  if (url.endsWith('/api/session/list')) return rpc({ items: [...workers, ...(hasDodo ? dodos : [])].map(w => ({ sessionId: w.id, projections: { values: { title: w.title || undefined, ...modelProjection(w.id), ...('preview' in w ? { agentPreset: 'dodo', turnOutline: [{ response: w.preview }] } : {}) } }, updatedAt: w.updatedAt, running: w.running })) })
  if (url.endsWith('/v1/workspaces')) return new Response(JSON.stringify({ items: [{ id: 'sample-app', name: 'Sample project', canExecute: !scoped }, ...(mode === 'readonly' ? [{ id: 'private', name: 'Dodo', canExecute: false }] : [])] }))
  if (url.includes('/v1/sessions?')) {
    if (mode === 'readonly-large') {
      const offset = Number(/[?&]cursor=(\d+)/.exec(url)?.[1] ?? 0), size = Math.min(100, 501 - offset)
      const items = Array.from({ length: size }, (_, i) => ({ ...workers[0], id: `sample-${offset + i + 1}`, title: `Catalog chat ${offset + i + 1}` }))
      return new Response(JSON.stringify({ items, nextCursor: offset + size < 501 ? String(offset + size) : null }))
    }
    const next = url.includes('cursor=page2'); return new Response(JSON.stringify({ items: (next ? [...workers.slice(1), ...(['readonly', 'readonly-explicit-A'].includes(mode) ? [coordinator] : [])] : workers.slice(0, 1)).filter(w => !archivedSessionIds.has(w.id)), nextCursor: next ? null : 'page2' }))
  }
  if (url.endsWith('/events')) {
    if (url.endsWith('/dodo/events') && snapshotRefused) return new Response('', { status: Number(mode.split('-').at(-1)) })
    const id = url.split('/').at(-2), messages = id === 'dodo' ? [{ role: 'user', text: request }, ...(params.notices ? noticeReports.map(text => ({ role: 'user', origin: 'dodo-inbox', text })) : steps.map(([tool, status]) => ({ role: 'assistant', kind: 'step', text: tool, step: { tool, status, callId: tool, kind: 'other' } }))), { role: 'assistant', text: params.report ?? snapshotReply }, ...(!params.notices ? [{ role: 'user', origin: 'dodo-inbox', text: report }] : [])] : [{ role: 'user', text: 'Check the redirect.', origin: 'dodo' }]
    const frame = 'event: snapshot\ndata: ' + JSON.stringify({ session: id === 'dodo' ? coordinator : workers.find(w => w.id === id), messages: (params.empty && id === 'dodo' ? [] : messages).map((m,i) => ({ ...m, id: String(i), createdAt: i })), cursor: messages.length, activity: 'running', hasMore: false }) + '\n\n'
    const bytes = new TextEncoder().encode(frame); let i = 0
    return { ok: true, body: { getReader: () => ({ read: async () => i++ < 2 ? { value: i === 1 ? bytes.slice(0, 30) : bytes.slice(30) } : new Promise(r => init.signal?.addEventListener('abort', () => r({ done: true }))) }) } }
  }
  return rpc({})
}
class FakeSocket {
  readyState = 0; onopen?: () => void; onmessage?: (v: { data: string }) => void; onclose?: () => void
  constructor() { socket = this; if (scoped) void Storage.setItem('fixture-relay', 'socket'); setTimeout(() => { if (scoped || unavailable) return this.close(); this.readyState = 1; this.onopen?.() }, 0) }
  send(raw: string) {
    const m = JSON.parse(raw); if (m.type !== 'open') return
    const push = (value: unknown) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'item', streamId: m.streamId, value }) }), 0)
    if (m.endpoint === 'workspace/follow') push({ type: 'baseline', value: { archivedSessionIds: [...archivedSessionIds], items: [{ workspaceId: 'sample-app', title: 'sample-app', path: '/sample-app', sessionIds: mode === 'explicit-watching' ? [] : workers.map(w => w.id) }, ...(hasDodo ? [{ workspaceId: 'private', title: 'Dodo', path: '/private-dodo', sessionIds: dodos.map(c => c.id) }] : [])] } })
    if (m.endpoint === '$events') {
      if (params.toast === false) notifyPrefs.update(p => ({ ...p, banners: false }))
      push({ type: 'ready', clientId: 'sample' }); if (approval) push({ type: 'waterfall', event: 'approval/request', agentId: 'draft', eventId: 'sample-approval', request: { toolName: 'publish', reason: 'Publish the release notes?' } })
    }
    if (m.endpoint === 'session/follow') {
      const id = m.payload.args.request.address.sessionId, event = (seq: number, type: string, data: unknown) => ({ type: 'event', event: { seq, type, time: seq, data, surfaceOp: 'append' } })
      const other = dodos.find(c => c.id !== 'dodo' && c.id === id)
      if (other) return push({ type: 'snapshot', header: { id }, projections: { values: { title: other.title } }, records: [] })
      if (params.empty && id === 'dodo') return push({ type: 'snapshot', header: { id }, records: [] })
      const list = [JSON.stringify({ workspaces: [{ id: 'sample-app', title: 'sample-app' }], truncated: false }), ...workers.map(w => JSON.stringify({ session: 'sample/' + w.id, workspace: w.workspaceId, title: w.title, updatedAt: w.updatedAt, state: w.waitingForAnswer ? 'waiting' : 'running' }))].join('\n')
      const records = params.notices ? [
        ...noticeReports.map((text, i) => event(i + 2, 'user/message', { id: `notice-${i}`, source: { kind: 'user', rpcId: `dodo-inbox-sample-${i}` }, content: content(text) })),
        event(noticeReports.length + 2, 'assistant/message', { message: { id: 'reply', content: content(reply) } }),
      ] : params.notes ? [
        event(2, 'tool/call', { callId: 'memory-change', name: 'memory_write' }),
        event(3, 'tool/result', { message: { toolCallId: 'memory-change', content: content([
          JSON.stringify({ file: 'MEMORY.md', version: '2', change: memoryChange, chars: charsOf(memory), limit: MEMORY_LIMIT }), '- Prefers detailed reports.', '+ Prefers short reports.',
        ].join('\n')) } }),
        event(4, 'assistant/message', { message: { id: 'reply', content: content('I’ll keep future reports short.') } }),
      ] : outcomes ? steps.flatMap(([tool, status], i) => [
        event(2 * i + 2, 'tool/call', { callId: tool, name: tool }),
        ...(status === 'in_progress' ? [] : [event(2 * i + 3, 'tool/result', { message: { toolCallId: tool, isError: status === 'failed', content: content('') } })]),
      ]) : [
        event(2, 'tool/call', { callId: 'start', name: 'sessions_start' }), event(3, 'tool/result', { message: { toolCallId: 'start', content: content(JSON.stringify({ session: 'sample/child' })) } }),
        event(4, 'tool/call', { callId: 'list', name: 'sessions_list' }), event(5, 'tool/result', { message: { toolCallId: 'list', content: content(list) } }),
        event(6, 'assistant/message', { message: { id: 'reply', content: content(params.report ?? reply) } }),
        ...(foldedLinks ? [event(7, 'tool/call', { callId: 'save', name: 'memory_write' }), event(8, 'tool/result', { message: { toolCallId: 'save', content: content('') } })] : []),
        event(foldedLinks ? 9 : 7, 'user/message', { id: 'report', source: { kind: 'user', rpcId: 'dodo-inbox-sample' }, content: content(report) }),
      ]
      push({ type: 'snapshot', header: { id }, projections: { values: { title: id === 'dodo' ? coordinator.title : workers.find(w => w.id === id)?.title, ...modelProjection(id) } }, records: [event(1, 'user/message', { id: 'u', content: content(id === 'dodo' ? request : 'Check the redirect.'), source: { kind: 'user', rpcId: id === 'child' ? 'dodo-example' : 'human' } }), ...(id === 'dodo' ? records : [])] })
    }
  }
  close() { this.readyState = 3; this.onclose?.() }
}
;(globalThis as any).WebSocket = FakeSocket
