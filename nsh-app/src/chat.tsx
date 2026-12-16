// One chat, as DSH Desktop draws it: the person's messages in bubbles, the agent's answers as markdown, and
// between them the turn process ("Running commands" while it works, "Completed, 3 tool calls" after), which
// opens to the Think text and one row per tool call. Everything comes from DSH's own session/follow stream.
import { BlankChat } from './blankchat.tsx'
import { conversation, fromDodo, type Card, type NoteChange } from './dodo.ts'
import { dodoWords } from './dodo-strings.ts'
import { DodoEmpty, DodoIntro, plainReportLinks, Report, reportSession, SessionLink, WatchedAsks, type OpenSession } from './dodo.tsx'
import { WorkingText } from './working.tsx'
import { PresentedCard } from './presented.tsx'
import type { UpdateOptions } from './companion-update.tsx'
import { cleanup, computed, createMotion, effect, Image, untracked, keyboardFrame, LayoutAnimation, List, platform, reduceMotion, safeAreaInsets, signal, Text, View, type InputRef, type ListRef } from 'nsh'
import { Input, TextView } from 'nsh/base'
import { continuableCode, finishedTitle, Fold, headline, keepUnchanged, liveText, toolLabel, turnEnds, type Attached, type Entry, type LiveLine, type Row, type Step, type Todo } from './fold.ts'
import { appActive, asks, connection, dsh, interfaceError, offlineCache, openInterface, pending, trying } from './state.ts'
import { readable, S } from './strings.ts'
import { ModelPicker } from './picker.tsx'
import { Asks } from './asks.tsx'
import { ConnectionBar, SavedCopy } from './status.tsx'
import { ComposerFrame, haptic, Chevron, Icon, IconButton, LiveDot } from './ui.tsx'
import { appear, FRESH_MS, rise, STANDARD } from './motion.ts'
import { copyText, messageMenu } from './copy.tsx'
import { addAttachment, DraftChips, forget, SentAttachments } from './attachments.tsx'
import { createVoiceInput } from './voice.tsx'
import { promptContent } from './attach.ts'
import { awaitingFirstStep, outgoing, retext, settle, type Outgoing } from './outbox.ts'
import { Bubble, OutgoingView, WorkingRow } from './sent.tsx'
import { steady } from './live.ts'
import { inboxOf, waiting, type Waiting } from './queue.ts'
import { QueueBar } from './queuebar.tsx'
import { TodoDock } from './todos.tsx'
import { FailureView } from './failure.tsx'
import { followJobs, JobsDock, JobsSheet } from './jobs.tsx'
import type { Job } from './jobs.ts'
import { commandsOf, insertMention, isSuggestion, mentionAt, referencesOf, referenceText, route, skillsOf, slashQuery, suggest, type Command, type Reference, type Skill, type Suggestion } from './commands.ts'
import { ControlsSheet, followReferences, Suggestions, type Run } from './commandbar.tsx'
import type { Selection } from './models.ts'
import { addressOf, composerOf, followUp, interruptChild, type Child, type Subagent } from './subagents.ts'
import { followChildren, SubagentsDock, SubagentsSheet } from './subagents.tsx'
import { ActivityDock, ActivityPanel, followDetails, type ChatActivity } from './activity.tsx'
import { mentionsInto } from './files.ts'
import { END_SLACK, followsEnd, showLatest } from './scroll.ts'
import { Continuation, type ContinuationView as ContinuationState } from './continuation.ts'
import { ContinuationView } from './continuation-view.tsx'
import { C } from './continuation-strings.ts'
import { conversationInset } from './layout.ts'
import { composerState } from './chat-state.ts'
import { dodoIntroSeen, markDodoIntroSeen } from './prefs.ts'

type Process = Extract<Row, { kind: 'process' }>
type CommandRow = Extract<Row, { kind: 'command' }>
/** A cell: a row, or, while its turn is open, one entry of that turn. Small cells keep the list's measuring cheap and its scroll position steady. */
type Item = Row | { kind: 'entry'; id: string; processId: string; entry: Entry; cards?: Card[]; last: boolean } | { kind: 'outgoing'; id: string; message: Outgoing } | { kind: 'working'; id: string }
const openBySession = new Map<string, Set<string>>()
const LINE = 22
const ESTIMATED_ROW = 48, TOP_PADDING = 21, BOTTOM_PADDING = 4
let requestCounter = 0

/** A child chat: a subagent of `parentSessionId`, read and continued through its parent, as Desktop opens it. */
export interface ChildOf { parentSessionId: string; subagent: Subagent }

export function ChatScreen(props: { sessionId: string; onOpenSession?: OpenSession; onNoteChange?: (change: NoteChange) => void; onTitle: (t: string) => void; onComputer?: () => void; update?: UpdateOptions; isCurrent?: () => boolean; child?: ChildOf; onOpenChild?: (child: Child) => void; activity?: ChatActivity; where?: { title: string; path: string }; at?: string; introShown?: () => boolean; onIntroDismiss?: () => void }) {
  const child = props.child
  const composer = child ? composerOf(child.subagent.mode) : 'compose'
  const message = () => conversation(props.sessionId) ? dodoWords().message : S.message
  const cache = offlineCache()
  const saved = cache?.chat(props.sessionId)
  const copiedAt = signal(saved?.at ?? 0)
  const live = signal(false)
  effect(() => { if (connection() !== 'online') live.set(false) })
  const fold = new Fold({ sample: trying(), dodo: !!conversation(props.sessionId) })
  const rows = signal<Row[]>(saved?.rows ?? [])
  const running = signal(false)
  const model = signal<Selection | undefined>(undefined)
  const loaded = signal(Boolean(saved?.at))
  const error = signal('')
  const showIntro = () => loaded() && conversation(props.sessionId) && (props.introShown?.() || (!rows().length && dodoIntroSeen() === false))
  effect(() => {
    if (loaded() && conversation(props.sessionId) && rows().length && dodoIntroSeen() === false) markDodoIntroSeen()
  })
  const dismissIntro = () => { props.onIntroDismiss?.(); markDodoIntroSeen() }
  const { draft, attached, uploading, outbox } = composerState(cache ?? dsh(), child ? [child.parentSessionId, child.subagent.id] : [props.sessionId], saved?.draft)
  // A subagent's chat takes text only; a take is cancelled whenever sending could not reach the computer.
  // A tap without a computer to transcribe explains why (the sample, or the computer out of reach) instead of recording.
  const voice = createVoiceInput({ disabled: () => !!child || !appActive(),
    blocked: () => trying() ? 'sample' : connection() !== 'online' || !live() ? 'offline' : undefined,
    onText: (text) => draft.set(draft() + (draft().trim() ? ' ' : '') + text) })
  effect(() => { cache?.draft(props.sessionId, draft()) })
  const inbox = signal(inboxOf(undefined))
  const todos = signal<Todo[]>([])
  const todosOpen = signal(false) // the to-do list folds when the chat is touched
  const subagents = signal<Subagent[]>([])
  const jobs = signal<Job[]>([])
  followJobs(props.sessionId, (j) => jobs.set(j))
  const { kids, load: loadKids } = followChildren(subagents)
  const jobsOpen = signal(false)
  const kidsOpen = signal(false)
  const openKids = () => { loadKids(); kidsOpen.set(true) }
  // The header's activity button reads what this chat follows; a chat without one (a child) docks its items instead.
  const activity = props.activity
  let refreshActivity: (() => Promise<void>) | undefined
  if (activity) {
    effect(() => activity.todos.set(todos()))
    effect(() => activity.jobs.set(jobs()))
    effect(() => activity.children.set(kids()))
    refreshActivity = followDetails(props.sessionId, activity)
  }
  const commands = signal<Command[]>([])
  const skills = signal<Skill[]>([])
  const controlsOpen = signal(false)
  const caret = signal(0)
  const references = signal<Reference[]>([])
  const composerHeight = signal(LINE)
  const paneWidth = signal(0)
  const contentInset = () => conversationInset(paneWidth())
  const open = signal(openBySession.get(props.sessionId) ?? new Set<string>())
  const firstVisibleId = signal<string | undefined>(undefined)
  const following = signal(!props.at)
  let userMoved = false, touching = false
  const insets = safeAreaInsets()
  let list: ListRef | undefined
  let input: InputRef | undefined
  let scheduled = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  const arrivedAs = new Map<string, string>() // a sent message's row → the outgoing id its cell keeps
  const bornAt = new Map<string, number>() // when a row first showed; the rows of the opening snapshot count as old
  const fresh = (id: string) => Date.now() - (bornAt.get(id) ?? 0) < FRESH_MS
  const line = signal<LiveLine>({ detail: '' })
  const showLine = steady<LiveLine>((l) => line.set(l))
  const continuationState = signal<ContinuationState>({ status: 'loading' })
  const historyRevision = signal(0)
  const continuation = new Continuation(dsh(), props.sessionId, (v) => continuationState.set(v))
  cleanup(() => continuation.dispose())
  // Like Desktop, ordinary sessions only; never send a child an empty follow-up.
  const lastFailure = computed(() => { const last = rows().at(-1); return !child && !running() && last?.kind === 'failure' ? last : undefined })
  const failedEnding = computed(() => { const last = lastFailure(); return last && !trying() && continuableCode(last.code) ? Number(last.id.slice('failure:'.length)) : undefined })
  const continuationBlocked = (): 'offline' | 'draft' | undefined => !appActive() || connection() !== 'online' || !live() ? 'offline' : draft().trim() || attached().length || uploading() || outbox().length ? 'draft' : undefined
  const refreshContinuation = () => { const ending = failedEnding(); if (ending !== undefined && !continuationBlocked()) void continuation.refresh(ending) }
  const continueGeneration = () => { const ending = failedEnding(); if (ending !== undefined) void continuation.send(ending, () => failedEnding() === ending && !continuationBlocked() && !fold.running) }
  effect(() => {
    historyRevision()
    const ending = failedEnding(), blocked = continuationBlocked()
    untracked(() => { continuation.invalidate(); if (ending !== undefined && !blocked) void continuation.refresh(ending) })
  })
  // Frames arrive token by token; the screen redraws at most every 60 ms.
  const flush = () => {
    scheduled = false
    const now = loaded() ? Date.now() : 0
    for (const r of fold.rows()) if (!bornAt.has(r.id)) bornAt.set(r.id, now)
    showLine(fold.live())
    rows.set(keepUnchanged(rows(), fold.rows())); running.set(fold.running); model.set(fold.model); inbox.set(fold.inbox); todos.set(fold.todos); if (fold.subagents !== subagents()) subagents.set(fold.subagents); if (fold.title) props.onTitle(fold.title); loaded.set(true)
    for (const r of rows()) if (r.kind === 'notice' && r.source === 'retry') continuation.receipt(r.rpcId)
    live.set(true); copiedAt.set(Date.now()); cache?.history(props.sessionId, rows())
    const s = settle(outbox(), rows())
    for (const [row, id] of s.arrived) { arrivedAs.set(row, id); outbox().find((o) => o.id === id)?.drafts.forEach(forget) }
    if (s.outbox !== outbox()) outbox.set(s.outbox)
    historyRevision.update((n) => n + 1)
    // A queued message that starts its turn goes to the top of the screen, as one just sent does.
    for (const id of s.started) pin(id)
  }
  const stop = dsh().stream('session/follow', { request: { address: child ? addressOf(child.parentSessionId, child.subagent) : { kind: 'session', sessionId: props.sessionId }, assistantStream: true, maxMessages: 100 } },
    (frame) => {
      const f = frame as { type?: string; event?: { type?: string } }
      if (f?.type === 'snapshot' || (f?.type === 'event' && ['team/task', 'team/mode', 'subagent/catalog'].includes(f.event?.type ?? ''))) void refreshActivity?.()
      continuation.invalidate(); fold.apply(frame); error.set(''); if (!scheduled) { scheduled = true; flushTimer = setTimeout(flush, 60) }
    },
    (e) => error.set(readable(e)))
  cleanup(stop)
  cleanup(() => { clearTimeout(flushTimer); if (scheduled) flush(); cache?.flush() })
  effect(() => {
    if (!appActive()) untracked(() => { clearTimeout(flushTimer); if (scheduled) flush(); cache?.flush() })
  })

  // Opened at the end. A sent message and its reply stay at the end, right above the composer, while they fit on
  // screen (followsEnd); a reply longer than the screen goes on below the sent message, which stays at the top, and
  // the person scrolls, with a way down to the latest.
  let first = true
  // It shows once it is there, as v0's app does, instead of flashing the top of the chat first.
  const placed = signal(false)
  // Opened from Progress at a job: its first message at the top; a job older than the loaded messages, at the oldest loaded.
  const scrollEnd = (animated: boolean) => { userMoved = false; list?.scrollToEnd({ animated }) }
  const scrollTop = (index: number) => { userMoved = false; list?.scrollToIndex({ index, animated: false, viewPosition: 0 }) }
  effect(() => {
    if (!first || !rows().length) return
    first = false
    setTimeout(() => {
      if (props.at) { following.set(false); scrollTop(Math.max(0, items().findIndex((x) => x.kind === 'user' && x.id === props.at))) }
      else scrollEnd(false)
      setTimeout(() => placed.set(true), 32)
    }, 30)
  })
  effect(() => { if (loaded() && !rows().length) placed.set(true) })
  if (platform.os !== 'android') effect(() => { if (keyboardFrame().height > 0 && untracked(following)) setTimeout(() => { if (following() && !touching) scrollEnd(true) }, 80) })
  const toEnd = () => { following.set(true); scrollEnd(true) }
  effect(() => {
    if (!props.introShown?.() || !showIntro()) return
    following.set(false)
    const timer = setTimeout(() => list?.scrollToOffset({ offset: 0, animated: !reduceMotion() }), 80)
    cleanup(() => clearTimeout(timer))
  })
  let previous: Item[] = []
  const items = computed<Item[]>(() => {
    const next = rows().flatMap((r): Item[] => {
      if (r.kind === 'user' && arrivedAs.has(r.id)) return [{ ...r, id: arrivedAs.get(r.id)! }]
      if (r.kind !== 'process' || !open().has(r.id)) return [r]
      // Keep the link on the action that first introduced the session, not a later listing.
      const owner = new Map(r.steps.flatMap(s => (s.cards ?? []).map(c => [c.session, s.callId] as const)).reverse())
      return [r, ...r.entries.map((entry, index): Item => ({ kind: 'entry', id: `${r.id}/${entry.id}`, processId: r.id, entry, last: index === r.entries.length - 1,
        cards: entry.kind === 'step' ? entry.step.cards?.filter(c => owner.get(c.session) === entry.step.callId) : undefined }))]
    })
    if (awaitingFirstStep(rows(), running())) next.push({ kind: 'working', id: 'working' })
    for (const o of outbox()) if (!o.held) next.push({ kind: 'outgoing', id: o.id, message: o })
    previous = keepUnchanged(previous, next)
    return previous
  })
  // NSH splices by object identity. Give it stable cells; changes to a cell's content are not removals.
  const wrappers = new Map<string, { id: string }>()
  const cells = computed(() => items().map(({ id }) => {
    let cell = wrappers.get(id)
    if (!cell) { cell = { id }; wrappers.set(id, cell) }
    return cell
  }))
  const byId = computed(() => new Map(items().map(item => [item.id, item])))
  const viewport = signal(0)
  const heights = new Map<string, number>()
  const measured = signal(0)
  const measure = (id: string, h: number) => {
    if (heights.get(id) !== h) {
      heights.set(id, h); measured.update((n) => n + 1)
    }
  }
  // NSH has no list content-size event, so apply row height changes to the last reported content size.
  const measuredContent = computed(() => {
    measured()
    return items().reduce((h, item) => h + (heights.get(item.id) ?? ESTIMATED_ROW), TOP_PADDING + BOTTOM_PADDING)
  })
  const scrollGeometry = signal({ offset: 0, content: 0, measured: 0 })
  const latest = computed(() => {
    const { offset, content, measured } = scrollGeometry()
    return loaded() && placed() && showLatest({ offset, viewport: viewport(), content: content + measuredContent() - measured })
  })
  // The first visible cell owns the header only while it is inside an open process.
  const pinned = computed(() => {
    const id = firstVisibleId(), item = id === undefined ? undefined : byId().get(id)
    const process = item?.kind === 'entry' ? byId().get(item.processId) : undefined
    return process?.kind === 'process' ? [process] : []
  })
  const anchor = signal<string | undefined>(undefined)
  const below = () => {
    measured(); const a = anchor(), all = items(); const i = a ? all.findIndex((x) => x.id === a) : -1
    if (i < 0) return -1
    let h = 0
    for (let j = i; j < all.length; j++) h += heights.get(all[j]!.id) ?? ESTIMATED_ROW
    return h
  }
  // While the turn fits, each growth keeps the end in sight; a reply that outgrew the screen goes on out of sight: offer
  // the way down (scrolling there takes it away).
  let followTimer: ReturnType<typeof setTimeout> | undefined
  effect(() => {
    const h = below(), v = viewport()
    if (h >= 0 && v > 0 && !followsEnd(h, v)) { anchor.set(undefined); following.set(false); return }
    // Android's native list follows the end through an IME resize; a timer can scroll to the old viewport.
    if (platform.os !== 'android' && following() && !touching && followTimer === undefined) followTimer = setTimeout(() => {
      followTimer = undefined
      if (following() && !touching) scrollEnd(false)
    }, 30)
  })
  cleanup(() => clearTimeout(followTimer))
  const pin = (id: string) => { following.set(true); anchor.set(id); scrollEnd(true) }

  // The last answer of each finished turn carries its Copy button, as in ChatGPT's and Claude's apps.
  const ends = computed(() => turnEnds(rows(), running()))
  const footers = computed(() => {
    const map = new Map<string, string>(), list = rows()
    list.forEach((row, i) => { if (row.kind === 'assistant' && ends().has(row.id)) { const next = list[i + 1]; map.set(next?.kind === 'presented' ? next.id : row.id, row.text) } })
    return map
  })
  const lastProcess = computed(() => { const r = rows(); for (let i = r.length - 1; i >= 0; i--) if (r[i]!.kind === 'process') return i === r.length - 1 || r.slice(i + 1).every((x) => x.kind !== 'user') ? r[i]!.id : ''; return '' })
  const workRow = computed(() => awaitingFirstStep(rows(), running()) ? 'working' : lastProcess())
  // Pending human input is not Working, even if DSH still marks the turn running. Covered native pages stay mounted.
  const workActive = () => { asks(); return running() && appActive() && props.isCurrent?.() !== false && !error() && (trying() || connection() === 'online') && !pending.sessionsWaiting().includes(props.sessionId) }
  const toggle = (id: string, fromPinned = false) => {
    following.set(false)
    LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'))
    const next = new Set(open()); next.has(id) ? next.delete(id) : next.add(id)
    if (next.size) openBySession.set(props.sessionId, next); else openBySession.delete(props.sessionId)
    open.set(next)
    if (fromPinned) setTimeout(() => { const i = items().findIndex(item => item.id === id); if (i >= 0) scrollTop(i) }, 30)
  }
  const canSend = computed(() => (Boolean(draft().trim()) || attached().length > 0) && !uploading())
  let guardNextStop = false, stopAfter = 0
  // Stop replaces Send under the finger. Ignore a second tap for 1.5 s from that swap.
  effect(() => { if (running() && !canSend() && guardNextStop) { guardNextStop = false; stopAfter = Date.now() + 1500 } })
  const mark = (id: string, change: Partial<Outgoing>) => outbox.update((l) => l.map((o) => (o.id === id ? { ...o, ...change } : o)))
  // The outgoing id is the prompt's requestId, so sending it again after an unclear failure is the same request.
  const deliver = async (o: Outgoing) => {
    mark(o.id, { state: 'sending', error: undefined, sentAt: Date.now(), acceptedAt: undefined })
    try {
      const content = promptContent(o.text, o.drafts)
      // A child's follow-up joins its inbox using this computer's released control contract.
      if (child) await followUp(dsh(), child.parentSessionId, props.sessionId, o.id, content)
      else await dsh().rpc('session/prompt', { request: { requestId: o.id, sessionId: props.sessionId, mode: 'queue', content } })
      haptic('confirm')
      if (outbox().some((x) => x.id === o.id)) mark(o.id, { state: 'queued', acceptedAt: Date.now() })
    } catch (e) { haptic('reject'); mark(o.id, { state: 'failed', error: readable(e) }) }
  }
  const enqueue = (text: string, drafts: Outgoing['drafts']) => {
    if (conversation(props.sessionId)) dismissIntro()
    const o = outgoing(`phone-${Date.now().toString(36)}-${requestCounter++}`, text, drafts, rows(), outbox(), running())
    outbox.update((l) => [...l, o]); if (!o.held) pin(o.id)
    void deliver(o)
  }
  const resent = signal('')
  const resendPrompt = computed(() => {
    const last = lastFailure()
    if (!last?.promptId || last.id === resent() || outbox().length || !live() || (!trying() && connection() !== 'online')) return
    if (failedEnding() !== undefined && (continuationBlocked() || !['unavailable', 'unsupported'].includes(continuationState().status))) return
    const prompt = rows().find(r => r.id === last.promptId)
    if (prompt?.kind === 'user' && !prompt.attachments.length) return prompt
  })
  const resend = () => {
    const prompt = resendPrompt()
    if (!prompt || fold.running) return
    resent.set(lastFailure()!.id); enqueue(prompt.text, [])
  }
  const submit = () => {
    if (!canSend()) return
    // A line naming one of DSH's commands runs it, as the Desktop composer does; a skill is sent as a message.
    if (!attached().length && route(draft(), commands()) === 'command') return void runTyped(draft().trim())
    // Sent while the agent works, it waits in the queue above the composer; the chat stays where it is.
    guardNextStop = !running()
    enqueue(draft(), attached())
    draft.set(''); attached.set([]); composerHeight.set(LINE)
  }
  const queue = computed(() => waiting(inbox(), outbox()))
  const drop = (id: string) => {
    outbox().find((o) => o.id === id)?.drafts.forEach(forget)
    outbox.update((l) => l.filter((o) => o.id !== id))
  }
  // An item the agent took meanwhile is no longer DSH's to change: nothing to report.
  const updateQueue = async (w: Waiting, action: Record<string, unknown>) => {
    if (!w.item) return true
    try { await dsh().rpc('session/updateQueue', { request: { sessionId: props.sessionId, itemId: w.item.id, action } }); return true }
    catch (e) { if ((e as { code?: string }).code !== 'session/queue-item-not-found') { haptic('reject'); error.set(readable(e)) } return false }
  }
  const steer = async (w: Waiting) => { if (await updateQueue(w, { kind: 'steer' })) haptic('confirm') }
  const unqueue = async (w: Waiting) => { if (await updateQueue(w, { kind: 'remove' })) { haptic('tick'); drop(w.id) } }
  const edit = async (w: Waiting, text: string) => {
    if (!(await updateQueue(w, { kind: 'edit', content: [{ type: 'text', text }] }))) return
    outbox.update((l) => l.map((o) => (o.id === w.id ? retext(o, text, rows(), l) : o)))
  }
  // Commands and skills for "/", reloaded when the controls open (a skill or plugin may have come since).
  const loadCommands = async () => {
    const [c, k] = await Promise.all([dsh().rpc('commands/list', { agentId: props.sessionId }).catch(() => undefined), dsh().rpc('skills/list', { request: { sessionId: props.sessionId } }).catch(() => undefined)])
    if (c !== undefined) commands.set(commandsOf(c)); if (k !== undefined) skills.set(skillsOf(k))
  }
  if (!child) loadCommands() // a child's composer sends messages only
  const execute: Run = async (line) => {
    try {
      const v = await dsh().rpc<{ result?: { kind?: string; text?: string } } | undefined>('commands/execute', { agentId: props.sessionId, line, submittedAttachments: [] })
      if (!v) return S.unknownCommand(line)
      return v.result?.kind === 'error' ? v.result.text || S.unknownCommand(line) : undefined
    } catch (e) { return readable(e) }
  }
  const runTyped = async (line: string) => {
    draft.set(''); composerHeight.set(LINE)
    const failed = await execute(line)
    if (failed) { haptic('reject'); error.set(failed) } else haptic('confirm')
  }
  const mention = computed(() => mentionAt(draft(), Math.min(caret(), draft().length)))
  followReferences(props.sessionId, () => (slashQuery(draft()) === undefined ? mention()?.query : undefined), (r) => references.set(r), referencesOf)
  const suggestions = computed<(Suggestion | Reference)[]>(() => {
    const q = slashQuery(draft())
    if (q !== undefined) return suggest(q, commands(), skills())
    return mention() ? references() : []
  })
  const setDraft = (text: string, at = text.length) => { draft.set(text); caret.set(at); setTimeout(() => { input?.focus(); input?.setSelection(at) }, 30) }
  if (composer === 'compose') cleanup(mentionsInto(props.sessionId, draft, setDraft)) // "Mention in chat" from the workspace browser
  const pick = (i: Suggestion | Reference) => {
    if (isSuggestion(i)) return setDraft(`/${i.name} `)
    const at = mention(); if (!at) return
    const next = insertMention(draft(), at, referenceText(i)); setDraft(next.text, next.caret)
  }
  const cancel = async () => {
    if (!canSend() && Date.now() < stopAfter) return
    try {
      if (child) await interruptChild(dsh(), child.parentSessionId, props.sessionId)
      else await dsh().rpc('session/cancel', { request: { sessionId: props.sessionId } })
    } catch (e) { error.set(readable(e)) }
  }

  return (
    <View class="flex-1 bg-background pb-[env(keyboard-inset-height)]" onLayout={(e) => paneWidth.set(e.bounds.size.width)}>
      <ConnectionBar />
      <SavedCopy at={!live() || connection() !== 'online' ? copiedAt() : 0} failed={cache?.failed() ?? false} />
      <View class="flex-1" onTouchStart={() => { userMoved = true; touching = true; if (todosOpen()) todosOpen.set(false) }} onTouchEnd={() => { touching = false }} onTouchCancel={() => { touching = false }}>
      <List ref={list} each={cells()} keyExtractor={(r) => r.id} estimatedItemSize={ESTIMATED_ROW} testID="thread" style={{ flex: 1, opacity: placed() ? 1 : 0 }} class="transition-opacity duration-150" scrollbar={false}
        onLayout={(e) => viewport.set(e.bounds.size.height)}
        header={() => <If when={showIntro()}><DodoIntro onExample={setDraft} onDismiss={dismissIntro} /></If>}
        footer={() => <>
          <If when={conversation(props.sessionId) && props.onOpenSession}><WatchedAsks id={props.sessionId} onOpen={props.onOpenSession!} onError={m => error.set(m)} /></If>
        </>}
        maintainVisibleContentPosition={platform.os === 'android' && following() ? { autoscrollToBottomThreshold: END_SLACK } : {}} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        contentStyle={{ paddingHorizontal: contentInset(), paddingTop: TOP_PADDING, paddingBottom: BOTTOM_PADDING }} scrollEventThrottle={50}
        onScrollDragStart={() => { userMoved = true }}
        onViewableItemsChange={({ viewableItems }) => firstVisibleId.set(viewableItems[0]?.key)}
        onScroll={(e) => {
          scrollGeometry.set({ offset: e.offset.y, content: e.contentSize.height, measured: measuredContent() })
          if (e.offset.y + e.size.height >= e.contentSize.height - END_SLACK) following.set(true); else if (userMoved) following.set(false)
        }}>
        {(r) => {
          let last: Item
          const item = computed(() => last = byId().get(r().id) ?? last)
          return <RowView onOpenSession={props.onOpenSession} onNoteChange={props.onNoteChange} sessionId={props.sessionId} item={item} line={line} live={() => running() && r().id === lastProcess()} open={() => open().has(r().id)} toggle={() => toggle(r().id)}
          animateWork={() => workActive() && r().id === workRow()}
          canResend={() => lastFailure()?.id === r().id && !!resendPrompt()} resend={resend}
          continuation={{ visible: () => failedEnding() !== undefined && r().id === `failure:${failedEnding()}`, state: continuationState, blocked: continuationBlocked, send: continueGeneration, refresh: refreshContinuation }}
          onHeight={(h) => measure(r().id, h)} busy={running} retry={(o) => deliver(o)} discard={drop} update={props.update} footer={() => footers().get(r().id) ?? ''} fresh={fresh} /> }}
      </List>
      <Each of={pinned()} key={p => p.id}>{p => (
        <View class="absolute top-0 left-0 right-0 bg-background border-b border-border" style={{ paddingHorizontal: contentInset() }}>
          <ProcessView pinned dodo={!!conversation(props.sessionId)} process={p} line={line} live={() => running() && p().id === lastProcess()} animateWork={() => workActive() && p().id === workRow()} open={() => true} toggle={() => toggle(p().id, true)} />
        </View>
      )}</Each>
      </View>
      <View role="button" accessibilityLabel={S.latest} testID={latest() ? 'latest' : undefined} onPress={toEnd}
        class={`absolute self-center w-[34px] h-[34px] rounded-full border border-border bg-card shadow-sm items-center justify-center active:opacity-70 transition-all ${latest() ? 'opacity-100 scale-100 duration-[180ms]' : 'opacity-0 scale-90 duration-[120ms]'}`}
        style={{ bottom: 116 + (keyboardFrame().height > 0 ? 0 : insets().bottom), transitionTimingFunction: STANDARD, pointerEvents: latest() ? 'auto' : 'none' }}>
        <Icon name="chevronDown" size={18} class="tint-foreground" />
      </View>
      <If when={loaded() && !items().length}>
        <If when={conversation(props.sessionId)} else={<If when={props.where}><BlankChat title={props.where!.title} path={props.where!.path} /></If>}>
          <If when={!showIntro() && dodoIntroSeen() === true}><DodoEmpty id={props.sessionId} /></If>
        </If>
      </If>
      <If when={!loaded() && !error() && connection() !== 'offline'}><View class="absolute inset-0 items-center justify-center pointer-events-none"><Text class="text-muted-foreground text-[15px]">{S.connecting}</Text></View></If>
      <If when={!loaded() && connection() === 'offline'}><View class="absolute inset-0 items-center justify-center px-6 pointer-events-none"><Text class="text-muted-foreground text-[15px] text-center">{S.noSavedHistory}</Text></View></If>
      <If when={(error() || interfaceError()) && connection() !== 'offline'}>
        <View class="mx-4 mb-1 rounded-[10px] bg-secondary px-3 py-2"><Text class="text-muted-foreground text-[13px] leading-[18px] line-clamp-2">{error() || interfaceError()}</Text></View>
      </If>
      <JobsSheet open={jobsOpen} onClose={() => jobsOpen.set(false)} sessionId={props.sessionId} jobs={jobs} />
      <SubagentsSheet open={kidsOpen} onClose={() => kidsOpen.set(false)} kids={kids} onOpen={(c) => props.onOpenChild?.(c)} />
      <If when={activity}><ActivityPanel activity={activity!} openJobs={() => jobsOpen.set(true)} openChildren={openKids} onOpenChild={(c) => props.onOpenChild?.(c)} /></If>
      <voice.Sheet />
      <ControlsSheet open={controlsOpen} onClose={() => controlsOpen.set(false)} sessionId={props.sessionId} commands={commands} skills={skills} run={execute} insert={(t) => setDraft(t)} reload={loadCommands} />
      <View class="px-3 pt-1" style={{ marginHorizontal: contentInset() - 22, paddingBottom: 8 + (keyboardFrame().height > 0 ? 0 : insets().bottom) }}>
        <Asks sessionId={props.sessionId} onError={(m) => error.set(m)} />
        {/* Typing "/" or "@" shows only what can be picked: the docks step aside until the pick or the text is gone. */}
        {/* A chat with the header's activity button pins its whole panel here; a subagent's chat has its own docks. */}
        <If when={!suggestions().length && activity}>
          <ActivityDock activity={activity!} openJobs={() => jobsOpen.set(true)} openChildren={openKids} onOpenChild={(c) => props.onOpenChild?.(c)} />
        </If>
        <If when={!suggestions().length && !activity}>
          <JobsDock jobs={jobs} onOpen={() => jobsOpen.set(true)} />
          <TodoDock todos={todos} open={todosOpen} />
          <SubagentsDock kids={kids} onOpen={openKids} />
        </If>
        <Suggestions items={suggestions} onPick={pick} />
        <If when={!suggestions().length}><QueueBar items={queue} running={running} steer={steer} remove={unqueue} edit={edit} retry={(w) => { const o = outbox().find((x) => x.id === w.id); if (o) deliver(o) }} /></If>
        <If when={composer !== 'compose'}>
          <View class="rounded-[16px] border border-border bg-card px-[14px] py-[12px] gap-1" testID="read-only">
            <Text class="text-foreground text-[15px] font-medium">{composer === 'one-shot' ? S.oneShotTitle : S.readOnlyTitle}</Text>
            <If when={composer === 'one-shot'}><Text class="text-muted-foreground text-[13px] leading-[18px]">{S.oneShotBody}</Text></If>
          </View>
        </If>
        <If when={composer === 'compose'}>
        <ComposerFrame>
          <DraftChips items={attached} uploading={uploading} remove={(d) => { forget(d); attached.update((l) => l.filter((x) => x.id !== d.id)) }} />
          {/* Native inputs opt into focus tracking so the enclosing focus-within border receives it. */}
          <Input ref={input} placeholder={message()} accessibilityLabel={message()} value={draft()} onChange={(e) => draft.set(e.value)} multiline submitBehavior="newline" testID="composer"
            onSelectionChange={(e) => caret.set(e.end)}
            onContentSizeChange={(e) => composerHeight.set(Math.min(Math.max(e.size.height, LINE), LINE * 6))}
            style={{ height: composerHeight() + 16 }} class="bg-transparent focus:bg-transparent px-[14px] pt-[10px] pb-[6px] text-foreground placeholder:text-muted-foreground text-[15px] leading-[22px]" />
          <voice.Status />
          {/* While a take is under way its bar takes the toolbar's place: Cancel, timer and level, Done. */}
          <View class="flex-row items-center px-[6px] pb-[6px] gap-[2px] min-h-[42px]">
            <If when={voice.active()} else={<>
            {/* A child takes text: no uploads, commands or model of its own from the phone. */}
            <If when={!child}>
              <IconButton name="plus" label={S.attach} testID="attach" iconClass="tint-muted-foreground"
                onPress={() => addAttachment(props.sessionId, (d) => attached.update((l) => [...l, d]), (m) => error.set(m), (on) => uploading.set(on))} />
              <IconButton name="sliders" label={S.controls} testID="controls-open" iconClass="tint-muted-foreground" onPress={() => controlsOpen.set(true)} />
              <ModelPicker sessionId={props.sessionId} selection={model} onSelected={(s) => { fold.model = s; model.set(s) }} onError={(m) => error.set(m)} />
            </If>
            <View class="flex-1" />
            {/* The microphone sits beside Send, as in DSH's own composer (voice-design.md). */}
            <If when={!child}><voice.Button /></If>
            {/* While the agent works, Stop stays and a typed message queues beside it (t3code's Queue + Stop). */}
            <If when={running()}>
              <View role="button" accessibilityLabel={S.stop} testID="stop" onPress={cancel} hitSlop={8} class={`w-[32px] h-[32px] rounded-full items-center justify-center active:opacity-80 ${canSend() ? 'bg-secondary' : 'bg-primary'}`}>
                <View class={`w-[10px] h-[10px] rounded-[2.5px] ${canSend() ? 'bg-foreground' : 'bg-primary-foreground'}`} />
              </View>
            </If>
            <If when={!running() || canSend()}>
              <View role="button" accessibilityLabel={running() ? S.queue : S.send} accessibilityState={{ disabled: !canSend() }} testID="send" onPress={submit} hitSlop={8} class={`ml-[6px] w-[32px] h-[32px] rounded-full items-center justify-center ${canSend() ? 'bg-primary active:opacity-80' : 'bg-secondary'}`}>
                <Icon name="arrowUp" size={18} class={canSend() ? 'tint-primary-foreground' : 'tint-muted-foreground'} />
              </View>
            </If>
            </>}><voice.Bar /></If>
          </View>
        </ComposerFrame>
        </If>
      </View>
    </View>
  )
}

/** One cell; it reads `props.item()` where it is used because the List reuses cells for other rows. */
function RowView(props: { onOpenSession?: OpenSession; onNoteChange?: (change: NoteChange) => void; sessionId: string; item: () => Item; line: () => LiveLine; live: () => boolean; animateWork: () => boolean; open: () => boolean; toggle: () => void; onHeight: (h: number) => void; busy: () => boolean; retry: (o: Outgoing) => void; discard: (id: string) => void; update?: UpdateOptions; footer: () => string; fresh: (id: string) => boolean; canResend: () => boolean; resend: () => void; continuation: { visible: () => boolean; state: () => ContinuationState; blocked: () => 'offline' | 'draft' | undefined; send: () => void; refresh: () => void } }) {
  const kind = () => props.item().kind
  const sent = () => { const i = props.item(); return i.kind === 'outgoing' ? [i.message] : [] }
  const text = () => (props.item() as { text?: string }).text ?? ''
  const process = () => (kind() === 'process' ? [props.item() as Process] : [])
  const entry = () => { const i = props.item(); return i.kind === 'entry' ? [i] : [] }
  const reported = () => { const i = props.item(); return i.kind === 'user' && i.report ? [{ id: i.id, report: i.report }] : [] }
  const options = () => ({ streaming: Boolean((props.item() as { streaming?: boolean }).streaming) })
  const dodo = () => !!conversation(props.sessionId)
  const linkedSpeech = () => { const i = props.item(); return i.kind === 'entry' && i.entry.kind === 'say' && props.onOpenSession && dodo() ? i.entry : undefined }
  const target = (url: string) => props.onOpenSession ? reportSession(url, props.sessionId) : undefined
  const openReportLink = ({ url }: { url: string }) => { const session = target(url); if (session) props.onOpenSession?.(session) }
  const reportDocument = computed(() => {
    const i = props.item()
    const reply = i.kind === 'assistant' ? i : linkedSpeech()
    if (reply) return plainReportLinks(reply.text, url => !!target(url), i.kind === 'assistant' ? options() : undefined)
  })
  return (
    <View class={kind() === 'entry' && (props.item() as Extract<Item, { kind: 'entry' }>).last ? 'pb-3' : kind() === 'entry' || (kind() === 'process' && props.open()) ? 'pb-[6px]' : 'pb-4'} onLayout={(e) => props.onHeight(e.bounds.size.height)}>
      <Each of={entry()} key={(e) => e.id}>{(e) => <EntryView dodo={dodo()} entry={() => e().entry} cards={() => e().cards ?? []} onOpen={props.onOpenSession}
        document={reportDocument} onLinkPress={linkedSpeech() ? openReportLink : undefined} />}</Each>
      <Each of={reported()} key={r => r.id}>{r => <Report report={r().report} onOpen={props.onOpenSession} />}</Each>
      <If when={kind() === 'user' && !reported().length}>
        <View class="items-end">
          <If when={fromDodo((props.item() as { rpcId?: string }).rpcId)}><Text testID="from-dodo" class="text-muted-foreground text-[12px] mb-1">{dodoWords().from}</Text></If>
          <SentAttachments sessionId={props.sessionId} items={() => (props.item() as { attachments?: Attached[] }).attachments ?? []} />
          <If when={text()}><Bubble text={text()} /></If>
        </View>
      </If>
      <If when={kind() === 'working'}><WorkingRow title={() => liveText(props.line(), 'analyzing')} active={props.animateWork} /></If>
      <Each of={sent()} key={(o) => o.id}>{(o) => <OutgoingView message={o} busy={props.busy} retry={() => props.retry(o())} discard={() => props.discard(o().id)} />}</Each>
      <Each of={kind() === 'command' ? [props.item() as CommandRow] : []} key={(c) => c.id}>{(c) => <CommandView command={c} />}</Each>
      <Each of={kind() === 'failure' ? [props.item() as Extract<Row, { kind: 'failure' }>] : []} key={(f) => f.id}>{(f) => <FailureView failure={f} />}</Each>
      <If when={props.continuation.visible()}><ContinuationView {...props.continuation} /></If>
      <If when={props.canResend()}><View role="button" testID="resend" accessibilityLabel={S.resend} onPress={props.resend} class="mt-2 self-start rounded-[10px] border border-border bg-secondary px-3 py-3 active:opacity-60"><Text class="text-foreground text-[14px] font-medium">{S.resend}</Text></View></If>
      <If when={kind() === 'notice'}>
        <Text testID={(props.item() as Extract<Row, { kind: 'notice' }>).source === 'retry' ? 'continuation-receipt' : undefined} class="text-muted-foreground text-[13px] leading-[18px] line-clamp-3">{(props.item() as Extract<Row, { kind: 'notice' }>).source === 'retry' ? C.receipt : text()}</Text>
      </If>
      <Each of={kind() === 'assistant' ? [props.item().id] : []} key={(id) => id}>{(id) => { const m = createMotion(props.fresh(id()) ? { enter: appear } : {}); return (
        <View class="self-stretch" onLongPress={() => messageMenu(text(), true)} testID="reply" style={m.style}>
          <TextView markdown={reportDocument() ? undefined : text()} document={reportDocument()} codeBlockActions={[{ id: 'copy', label: S.copy }]} options={options()} links="open"
            onLinkPress={openReportLink}
            classes={{ root: 'text-foreground text-[15px] leading-[23px]', code: 'font-mono text-[13px] bg-secondary rounded-[4px]', codeBlock: 'font-mono text-[12px] leading-[18px] bg-card border border-border rounded-[10px]' }} />
        </View>
      ) }}</Each>
      <If when={kind() === 'presented'}><View class="gap-2"><Each of={(props.item() as Extract<Row, { kind: 'presented' }>).files ?? []} key={f => `${f.seq}:${f.index}`}>{f => <PresentedCard sessionId={props.sessionId} file={f()} {...props.update} />}</Each></View></If>
      <If when={props.footer()}><CopyButton text={props.footer} /></If>
      <Each of={process()} key={(p) => p.id}>{(p) => <ProcessView dodo={dodo()} process={p} line={props.line} live={props.live} animateWork={props.animateWork} open={props.open} toggle={props.toggle} onNoteChange={props.onNoteChange} />}</Each>
    </View>
  )
}

/** A command as DSH logged it: the line, then what it did. */
function CommandView(props: { command: () => CommandRow }) {
  const c = props.command
  return (
    <View class="flex-row items-start gap-2" testID={`command-${c().state}`}>
      <Text class="text-foreground text-[13px] leading-5 font-mono">{c().line}</Text>
      <Text class={`flex-1 text-[13px] leading-5 line-clamp-3 ${c().state === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>{c().state === 'running' ? S.sending : c().text}</Text>
    </View>
  )
}

/** Copies a whole answer; the icon turns to a check for a moment. */
function CopyButton(props: { text: () => string }) {
  const done = signal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(timer))
  const press = async () => { if (await copyText(props.text())) { done.set(true); clearTimeout(timer); timer = setTimeout(() => done.set(false), 1500) } }
  return (
    <View class="flex-row -ml-2 mt-1">
      <IconButton name={done() ? 'check' : 'copy'} label={done() ? S.copied : S.copy} testID="copy-reply" onPress={press} size={16} class="w-[32px] h-[32px]" iconClass="tint-muted-foreground" />
    </View>
  )
}

/** Built interfaces of a turn, one card per title: a rebuilt interface replaces the card of the version before it. */
function latestInterfaces(steps: Step[]): Step[] {
  const byTitle = new Map<string, Step>()
  for (const s of steps) if (s.tool === 'show_interface' && s.status === 'completed') { byTitle.delete(s.title); byTitle.set(s.title, s) }
  return [...byTitle.values()]
}

function ProcessView(props: { pinned?: boolean; dodo: boolean; process: () => Process; line: () => LiveLine; live: () => boolean; animateWork: () => boolean; open: () => boolean; toggle: () => void; onNoteChange?: (change: NoteChange) => void }) {
  const h = () => headline(props.process(), props.live() && props.process().endedAt === undefined)
  const title = () => props.dodo && props.process().steps.length ? `${S.done.tools} ${props.process().steps.length}` : h().label === 'done' ? finishedTitle(props.process()) : liveText(props.line(), h().label)
  return (
    <View class="self-stretch">
      <View role="button" testID={props.pinned ? 'process-pinned' : 'process'} accessibilityLabel={title()} accessibilityState={{ expanded: props.open() }} onPress={props.toggle} hitSlop={{ top: 8, bottom: 8 }} class="self-stretch flex-row items-center gap-[6px] py-[4px] active:opacity-60">
        <WorkingText title={title} active={() => props.animateWork() && h().label !== 'done'} />
        <View class={`transition-transform duration-200 ${props.open() ? 'rotate-90' : 'rotate-0'}`}><Chevron dir="right" font={13} class={props.live() ? 'tint-foreground' : 'tint-muted-foreground'} /></View>
      </View>
      {(props.pinned ? [] : latestInterfaces(props.process().steps)).map((s) => (
        <View role="button" testID={`interface-${s.callId}`} onPress={() => openInterface(s.callId, s.title)} class="mt-2 self-stretch flex-row items-center gap-3 rounded-[12px] border border-border bg-card px-[14px] py-[12px] active:bg-secondary">
          <Text class="flex-1 text-foreground text-[15px] leading-[21px] font-medium line-clamp-1">{s.title}</Text>
          <Chevron dir="right" font={14} />
        </View>
      ))}
      <Each of={props.dodo && props.onNoteChange ? props.process().steps.filter(s => s.change) : []} key={s => s.callId}>{s => (
        <View role="button" testID={`notes-change-${s().callId}`} onPress={() => props.onNoteChange?.(s().change!)} hitSlop={{ top: 8, bottom: 8 }} class="self-stretch flex-row items-center gap-[6px] py-[4px] active:opacity-60">
          <Text class="shrink-0 text-muted-foreground text-[12px] leading-5">{s().change!.file === 'MEMORY.md' ? dodoWords().note.updatedMemory : dodoWords().note.updatedInstructions}</Text>
          <Chevron dir="right" font={13} class="tint-muted-foreground" />
          <Text class="shrink min-w-0 text-muted-foreground text-[12px] leading-5 line-clamp-1">{s().change!.added[0] ?? s().change!.removed[0]}</Text>
        </View>
      )}</Each>
    </View>
  )
}

/** Each entry is indented under the turn's single disclosure. */
function EntryView(props: { entry: () => Entry; dodo: boolean; cards: () => Card[]; onOpen?: OpenSession; document: () => ReturnType<typeof plainReportLinks>; onLinkPress?: (event: { url: string }) => void }) {
  const text = () => { const e = props.entry(); return e.kind !== 'step' ? [e] : [] }
  const step = () => { const e = props.entry(); return e.kind === 'step' ? [e.step] : [] }
  return (
    <View class="ml-[2px] pl-[14px] border-l border-border">
      <Each of={text()} key={(e) => e.id}>{(e) => (
        <TextView markdown={props.document() ? undefined : e().text} document={props.document()} onLinkPress={props.onLinkPress}
          classes={{ root: e().kind === 'think' ? 'text-muted-foreground text-[13px] leading-5' : 'text-foreground text-[14px] leading-[21px]', code: 'font-mono text-[12px]', codeBlock: 'font-mono text-[12px] bg-card border border-border rounded-[8px]' }} />
      )}</Each>
      <Each of={step()} key={(st) => st.callId}>{(st) => <If when={props.dodo} else={<StepView step={st()} />}>
        <View testID={`step-${st().callId}`} class="flex-row flex-wrap items-center gap-[6px]"><Text class="text-foreground text-[13px] leading-[18px] font-medium">{dodoWords().action(st().tool, st().status)}</Text>
          <Each of={props.cards()} key={c => c.session}>{c => <SessionLink session={c().session} onOpen={props.onOpen!} />}</Each></View>
      </If>}</Each>
    </View>
  )
}

function StepView(props: { step: Step }) {
  const s = props.step
  return (
    <View class="flex-row items-start gap-2" testID={`step-${s.callId}`}>
      <Text class="text-foreground text-[13px] leading-[18px] font-medium">{toolLabel(s.tool)}</Text>
      <Text class={`flex-1 text-[13px] leading-[18px] line-clamp-2 ${s.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>{s.title === s.tool ? '' : s.title}</Text>
      <If when={s.status !== 'completed' && s.status !== 'failed'}><LiveDot class="mt-[6px]" /></If>
    </View>
  )
}
