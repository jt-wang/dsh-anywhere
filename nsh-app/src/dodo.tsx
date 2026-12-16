import { cleanup, effect, reduceMotion, Scroll, signal, Text, View, type ScrollRef, type Signal } from 'nsh'
import { TextView, type MarkdownOptions, type TextViewBlock, type TextViewInline } from 'nsh/base'
import { Asks } from './asks.tsx'
import { isArchived, listedChats, titleOf, workspaces } from './chat-store.ts'
import { busy, conversation, dodoConversations, inboxReport, localId, ready, refusedSnapshots, stopWatching, watched, type InboxReport } from './dodo.ts'
import { dodoWords as words } from './dodo-strings.ts'
import { conversationInset } from './layout.ts'
import { dodoIntroSeen, markDodoIntroSeen } from './prefs.ts'
import { Bubble } from './sent.tsx'
import { appActive, asks, connection, control, network, pending, readOnly, settings } from './state.ts'
import { readable, S } from './strings.ts'
import { Chevron, chooseAction, Icon } from './ui.tsx'
import { WorkingText } from './working.tsx'
import type { ChatSummary } from './workspaces.ts'

export type OpenSession = (chat: ChatSummary) => void
const caption = 'text-muted-foreground text-[13px] leading-[18px]'
const title = 'text-foreground text-[15px] leading-[21px] font-medium'
const listed = (id: string) => listedChats().find(c => c.sessionId === id)
const waiting = (id: string) => readOnly() ? listed(id)?.waitingForAnswer === true : (asks(), pending.forSession(id).length > 0)
export const mayChangeDodo = () => control() === true && network() && connection() === 'online' && !busy()

// TextView reports fragment presses without handing them to the system URL opener.
const reportLink = '#dsh-session/'
export function reportSession(url: string, coordinator: string) {
  if (!url.startsWith(reportLink)) return
  const session = url.slice(reportLink.length)
  const host = conversation(coordinator)?.session.split('/')[0]
  if (!host || !/^[^/\s]+\/[^/\s]+$/.test(session) || session.split('/')[0] !== host) return
  const id = localId(session)
  return isArchived(id) ? undefined : listed(id)
}

export function plainReportLinks(markdown: string, allow?: (url: string) => boolean, options?: MarkdownOptions) {
  if (!markdown.includes(reportLink)) return
  let changed = false
  const inlines = (nodes: TextViewInline[]): TextViewInline[] => nodes.flatMap(node => {
    if (node.type === 'link' && node.url.startsWith(reportLink) && !allow?.(node.url)) {
      changed = true
      return inlines(node.content)
    }
    if ('content' in node && node.content) node.content = inlines(node.content)
    if ('children' in node && node.children) blocks(node.children)
    return [node]
  })
  const blocks = (nodes: TextViewBlock[]) => {
    for (const node of nodes) {
      if ('content' in node && node.content) node.content = inlines(node.content)
      if ('children' in node && node.children) blocks(node.children)
      if (node.type === 'list') for (const item of node.items) blocks(item.children)
      if (node.type === 'details') node.summary = inlines(node.summary)
      if (node.type === 'table') for (const row of [node.head, ...(node.rows ?? [])]) for (const cell of row) cell.content = inlines(cell.content)
    }
  }
  const doc = TextView.parse(markdown, options)
  blocks(doc.blocks)
  for (const footnote of doc.footnotes ?? []) blocks(footnote.children)
  return changed ? doc : undefined
}

export function dodoRows(surface: 'list' | 'header' = 'header') {
  const s = ready(), chats = dodoConversations()
  const copy = words(), online = connection() === 'online', list = surface === 'list'
  return (list ? chats.slice(0, 1) : chats).map(({ sessionId, running: ownRunning, updatedAt, preview }) => {
    const sessions = list ? [...new Set(Object.values(s?.watching ?? {}).flat())] : watched(sessionId)
    const count = sessions.length, waits = list ? s?.waiting ?? 0 : sessions.filter(x => waiting(localId(x))).length
    const running = list ? chats.some(c => c.running) : ownRunning
    const refusal = readOnly() && refusedSnapshots().get(conversation(sessionId)?.session ?? '')
    const snippet = refusal ? (refusal === 'http/403' ? copy.scope : copy.deletedLabel)
      : !online ? copy.offline
      : waits ? (list ? copy.waiting : copy.headerWaiting).replace('{w}', String(waits)).replace('{n}', String(count))
      : running ? (list ? copy.dispatching.replace('{n}', String(count)) : copy.headerDispatching)
      : count ? copy.watching(count) : list ? preview || copy.intro : copy.headerIdle
    return { sessionId, title: 'Dodo', running: !refusal && online && running, waitingForAnswer: !refusal && online && waits > 0, updatedAt, snippet }
  })
}

export function SessionGlyph(props: { waiting?: boolean; running?: boolean }) {
  return <If when={props.running && !props.waiting} else={<View testID={props.waiting ? 'dodo-waiting' : 'dodo-idle'} class={`w-[6px] h-[6px] rounded-full ${props.waiting ? 'bg-amber-500' : 'border border-muted-foreground'}`} />}><View testID="dodo-running" class={`w-[6px] h-[6px] rounded-full border border-muted-foreground ${reduceMotion() ? '' : 'animate-spin'}`} style={{ borderTopColor: 'transparent' }} /></If>
}
export function DodoMark(props: { size: 'list' | 'header'; waiting?: boolean; running?: boolean; ring?: 'bg-secondary' }) {
  return <View testID="dodo-mark" class={`items-center justify-center rounded-full border border-border ${props.size === 'list' ? 'w-[36px] h-[36px]' : 'w-[24px] h-[24px]'}`}>
    <Icon name="layers" size={props.size === 'list' ? 18 : 14} class="tint-foreground" />
    <View class={`absolute bottom-0 right-0 p-[1px] ${props.ring ?? 'bg-background'} rounded-full`}><SessionGlyph waiting={props.waiting} running={props.running} /></View>
  </View>
}
export function DodoEmpty(props: { id: string }) {
  const row = () => dodoRows('header').find(c => c.sessionId === props.id)
  return <View testID="dodo-empty" class="absolute inset-0 items-center justify-center gap-1 px-8 pointer-events-none"><DodoMark size="list" waiting={row()?.waitingForAnswer} running={row()?.running} />
    <Text class="text-foreground text-[15px] font-medium text-center">Dodo</Text><Text class="text-muted-foreground text-[13px] leading-[18px] text-center">{words().empty}</Text>
  </View>
}

export function DodoIntro(props: { onDismiss: () => void; onExample?: (text: string) => void }) {
  const copy = () => words().introduction
  return <View testID="dodo-intro" class="gap-2 rounded-[10px] border border-border bg-card px-4 pt-4 pb-2 my-2">
    <Text class="text-foreground text-[15px]">{copy().description}</Text>
    <If when={props.onExample}><View>
      {copy().examples.map((text, i) => <View role="button" testID={`dodo-intro-example-${i}`} accessibilityLabel={text}
        class="min-h-[44px] justify-center py-2 active:opacity-60" onPress={() => props.onExample?.(text)}>
        <Text class="text-foreground text-[15px] underline">{text}</Text>
      </View>)}
    </View></If>
    <Text class="text-muted-foreground text-[13px]">{copy().approval}</Text>
    <Text class="text-muted-foreground text-[13px]">{props.onExample ? copy().memory : copy().memoryReadOnly}</Text>
    <If when={props.onExample}><Text class="text-muted-foreground text-[13px]">{copy().settings}</Text></If>
    <View role="button" testID="dodo-intro-dismiss" accessibilityLabel={copy().dismiss} class="self-start min-h-[44px] min-w-[44px] justify-center active:opacity-60" onPress={props.onDismiss}>
      <Text class="text-primary text-[14px] font-medium">{copy().dismiss}</Text>
    </View>
  </View>
}

export function SessionLink(props: { session: string; onOpen?: OpenSession; nameOnly?: boolean }) {
  const id = () => localId(props.session), name = () => { const row = listed(id()); return (row && titleOf(id(), row.title)) || words().untitled }
  const ws = () => workspaces().list().find(w => w.sessionIds.includes(id()))?.title
  const state = () => isArchived(id()) ? words().archivedLabel : waiting(id()) ? S.waiting : listed(id())?.running ? S.progress.runningNow : listed(id()) ? S.progress.sections.idle : ''
  return <If when={props.onOpen} else={<View class="shrink flex-row items-center gap-[6px]"><Text class="shrink text-muted-foreground text-[12px] leading-[18px]">{name()}</Text><Text class="text-muted-foreground text-[12px] leading-[18px]">{state()}</Text></View>}><View role="button" testID={`dodo-link-${id()}`} accessibilityLabel={[name(), ws(), !props.nameOnly && state()].filter(Boolean).join(', ')} hitSlop={4} class="shrink min-h-[44px] min-w-[44px] flex-row items-center gap-[6px] active:opacity-60" onPress={() => props.onOpen?.({ sessionId: id(), title: name(), running: !!listed(id())?.running, updatedAt: 0 })}>
    <If when={!props.nameOnly}><SessionGlyph waiting={waiting(id())} running={listed(id())?.running} /></If><Text class="shrink text-muted-foreground text-[12px] leading-[18px]">{name()}</Text><If when={!props.nameOnly}><Text class="text-muted-foreground text-[12px] leading-[18px]">{state()}</Text></If>
  </View></If>
}
export function WatchedAsks(props: { id: string; onOpen: OpenSession; onError: (m: string) => void }) {
  return <Each of={watched(props.id).filter(x => waiting(localId(x)))} key={x => x}>{x => <Asks sessionId={localId(x())} source={() => <SessionLink nameOnly session={x()} onOpen={props.onOpen} />} onError={props.onError} />}</Each>
}

export function DodoWatching(props: { id: string; onOpen: OpenSession }) {
  const saving = signal(''), error = signal('')
  const online = () => connection() === 'online' && network()
  const stop = async (session: string) => {
    if (!mayChangeDodo() || saving()) return
    saving.set(session); error.set('')
    try { await stopWatching(props.id, session) } catch (e) { error.set(readable(e)) } finally { saving.set('') }
  }
  return <Scroll class="flex-1 bg-background" contentStyle={{ paddingBottom: 24 }}>
    <If when={online()} else={<Text testID="watching-offline" class="px-5 py-6 text-muted-foreground text-[15px]">{words().offline}</Text>}>
      <If when={watched(props.id).length} else={<Text testID="watching-empty" class="px-5 py-6 text-muted-foreground text-[15px]">{words().intro}</Text>}>
        <Each of={watched(props.id)} key={session => session}>{session => {
          const id = () => localId(session()), row = () => listed(id()), name = () => titleOf(id(), row()?.title ?? '') || words().untitled
          const workspace = () => ready()?.workspaceNames?.[session()] ?? workspaces().list().find(w => w.sessionIds.includes(id()))?.title
          const state = () => waiting(id()) ? S.waiting : row()?.running ? S.progress.runningNow : S.progress.sections.idle
          return <View class="flex-row items-center px-5">
            <View role="button" testID={`watched-${id()}`} accessibilityLabel={[name(), workspace(), state()].filter(Boolean).join(', ')} class="flex-1 min-h-[72px] py-3 gap-1 active:opacity-60"
              onPress={() => props.onOpen(row() ?? { sessionId: id(), title: name(), running: false, updatedAt: 0 })}>
              <Text class="text-foreground text-[15px] font-medium line-clamp-2">{name()}</Text>
              <View class="flex-row flex-wrap gap-x-3 gap-y-1"><Text class="text-muted-foreground text-[13px]">{workspace()}</Text><Text class="text-muted-foreground text-[13px]">{state()}</Text></View>
            </View>
            <If when={!readOnly()}><View role="button" testID={`unwatch-${id()}`} accessibilityLabel={`${words().stopWatching}, ${name()}`} accessibilityState={{ disabled: !!saving() || !mayChangeDodo() }} class={`min-h-[48px] justify-center pl-4 ${saving() ? 'opacity-50' : 'active:opacity-60'}`} onPress={() => void stop(session())}>
              <Text class="text-foreground text-[13px]">{saving() === session() ? S.loading : words().stopWatching}</Text>
            </View></If>
          </View>
        }}</Each>
      </If>
      <If when={error()}><Text testID="watching-error" class="px-5 py-3 text-destructive text-[13px]">{error()}</Text></If>
    </If>
  </Scroll>
}

export function ProcessToggle(props: { id: string; title: () => string; open: () => boolean; toggle: () => void; active?: () => boolean; live?: () => boolean }) {
  return <View role="button" testID={props.id} onPress={props.toggle} accessibilityState={{ expanded: props.open() }} hitSlop={{ top: 8, bottom: 8 }} class="self-stretch flex-row items-center gap-[6px] py-[4px] active:opacity-60">
    <WorkingText title={props.title} active={() => !!props.active?.()} /><View class={`transition-transform duration-200 ${props.open() ? 'rotate-90' : 'rotate-0'}`}><Chevron dir="right" font={13} class={props.live?.() ? 'tint-foreground' : 'tint-muted-foreground'} /></View>
  </View>
}
export function Report(props: { report: InboxReport; onOpen?: OpenSession }) {
  const open = signal(false)
  if (props.report.category) {
    const entries = () => props.report.entries ?? [], copy = () => words().notice
    const label = (entry: NonNullable<InboxReport['entries']>[number]) => (entry.action === 'undone' ? copy().undone : copy().changed).replace('{file}', entry.file ?? copy().noFile)
    const summary = () => entries().length === 1 ? label(entries()[0]!) : (props.report.category === 'notes' ? copy().changes : `${words().event('update')} {n}`).replace('{n}', String(entries().length))
    return <If when={entries().length > 0}><View testID="event-notices">
      <ProcessToggle id="event-notices-toggle" title={summary} open={open} toggle={() => open.update(v => !v)} />
      <If when={open()}><View class="pt-2 gap-3"><Each of={entries()}>{entry => <View testID="event-notice-detail" class="gap-1">
        <Text class={caption}>{label(entry())}</Text>
        <Text class={caption}>{entry().actor === 'editor' ? copy().editor : entry().actor === 'external' ? copy().external : copy().unknown}</Text>
        <Text class={caption}>{entry().time ? new Date(entry().time!).toLocaleString() : copy().noTime}</Text>
      </View>}</Each></View></If>
    </View></If>
  }
  return <View><ProcessToggle id="dodo-report" title={() => `${words().reports} ${props.report.count}`} open={open} toggle={() => open.update(v => !v)} />
    <If when={open()}><View class="ml-[2px] pl-[14px] border-l border-border"><Each of={props.report.groups} key={g => g.session}>{g => <View class="flex-row flex-wrap items-center gap-[6px]">
      <Text class={caption}>{g().events.map(words().event).join(', ')}</Text>
      <If when={g().session}><SessionLink session={g().session} onOpen={props.onOpen} /></If></View>}</Each></View></If>
  </View>
}
type Message = { id: string; text: string; kind?: string; role: string; origin?: string; step?: { tool?: string; status?: string } }
// Consecutive snapshot steps form one rail; the snapshot has no target session IDs.
function snapshotRows(messages: Message[], dodo: boolean) {
  const rows: { id: string; message: Message; steps: Message[]; report?: InboxReport }[] = []
  for (const m of messages) {
    const incoming = m.role === 'user' && m.origin === 'dodo-inbox' ? inboxReport(m.text) : undefined
    const report = incoming && (incoming.category || dodo) ? incoming : undefined
    if (report?.entries?.length === 0) continue
    const last = rows.at(-1)
    if (report?.category && last?.report?.category === report.category)
      last.report = { ...last.report, count: last.report.count + report.count, groups: [...last.report.groups, ...report.groups], entries: [...last.report.entries!, ...report.entries!] }
    else if (m.kind === 'step' && last?.steps.length) last.steps.push(m)
    else rows.push({ id: m.id, message: m, steps: dodo && m.kind === 'step' ? [m] : [], ...(report && { report }) })
  }
  return rows
}
export function SnapshotChat(props: { id: string; onOpen: OpenSession; onRefused: () => void; visible: () => boolean; introShown: Signal<boolean> }) {
  const messages = signal<Message[]>([]), error = signal(''), retry = signal(0), loaded = signal(false)
  const paneWidth = signal(0)
  const showIntro = () => loaded() && !error() && conversation(props.id) && (props.introShown() || (!messages().length && dodoIntroSeen() === false))
  effect(() => {
    if (loaded() && conversation(props.id) && messages().length && dodoIntroSeen() === false) markDodoIntroSeen()
  })
  let scroll: ScrollRef | undefined
  effect(() => {
    if (!props.introShown() || !showIntro()) return
    const timer = setTimeout(() => scroll?.scrollTo({ y: 0, animated: !reduceMotion() }), 80)
    cleanup(() => clearTimeout(timer))
  })
  effect(() => {
    retry(); const link = settings(); if (!link || !props.visible() || !appActive() || !network()) return
    const cancel = new AbortController(), base = `${link.origin.replace(/\/dsh\/?$/, '')}/v1/sessions`
    const get = async (path: string) => { const res = await fetch(base + path, { headers: { authorization: `Bearer ${link.key}` }, signal: cancel.signal }); if (!res.ok) throw Object.assign(new Error(), { code: `http/${res.status}` }); return res }
    const failed = (e: unknown) => {
      if (cancel.signal.aborted) return
      const c = conversation(props.id), code = (e as { code?: string }).code
      if (c && (code === 'http/403' || code === 'http/404')) {
        refusedSnapshots.update(ids => new Map(ids).set(c.session, code)); props.onRefused()
        const w = words(); void chooseAction({ title: 'Dodo', message: code === 'http/403' ? w.forbidden : w.deletedLabel, actions: [] })
      } else error.set(readable(e))
    }
    error.set('')
    void (async () => {
      const res = await get(`/${encodeURIComponent(props.id)}/events`), reader = res.body!.getReader(), decoder = new TextDecoder(); let buffer = ''
      while (!cancel.signal.aborted) {
        const chunk = await reader.read(); if (chunk.done) throw Error(S.offline)
        buffer += decoder.decode(chunk.value, { stream: true }); let end
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2)
          if (!frame.startsWith('event: snapshot\ndata: ')) continue
          const v = JSON.parse(frame.slice('event: snapshot\ndata: '.length)); if (cancel.signal.aborted || v.session.id !== props.id) continue
          messages.set(v.messages.filter((m: Message) => m.kind !== 'context')); loaded.set(true)
          const c = conversation(props.id)
          if (c && refusedSnapshots().has(c.session)) { const ids = new Map(refusedSnapshots()); ids.delete(c.session); refusedSnapshots.set(ids) }
        }
      }
    })().catch(failed)
    cleanup(() => cancel.abort())
  })
  return <View class="flex-1 pb-[env(keyboard-inset-height)]" onLayout={e => paneWidth.set(e.bounds.size.width)}>
    <Scroll ref={r => { scroll = r }} class="flex-1" contentStyle={{ paddingHorizontal: conversationInset(paneWidth()) }}>
      <If when={!loaded() && !error()}><Text class={caption}>{network() ? S.loading : S.noNetwork}</Text></If>
      <If when={showIntro()}><DodoIntro onDismiss={() => { markDodoIntroSeen(); props.introShown.set(false) }} /></If>
      <Each of={snapshotRows(messages(), !!conversation(props.id))} key={r => r.id}>{r => {
        const m = () => r().message, open = signal(false), report = () => r().report
        const document = () => m().role === 'assistant' && m().text.includes(reportLink)
          ? plainReportLinks(m().text, url => !!reportSession(url, props.id)) ?? TextView.parse(m().text) : undefined
        const openLink = ({ url }: { url: string }) => { const session = reportSession(url, props.id); if (session) props.onOpen(session) }
        return <View class="py-2">
          <If when={r().steps.length}>
            <ProcessToggle id="process" title={() => `${S.done.tools} ${r().steps.length}`} open={open} toggle={() => open.update(v => !v)} />
            <If when={open()}><View class="ml-[2px] pl-[14px] border-l border-border"><Each of={r().steps} key={s => s.id}>{s => <Text class={caption}>{words().action(s().step?.tool, s().step?.status)}</Text>}</Each></View></If>
          </If>
          <If when={report()}><Report report={report()!} onOpen={props.onOpen} /></If>
          <If when={!report() && !r().steps.length}>
            <If when={m().role === 'user' && m().kind !== 'step'} else={<If when={document()} else={<Text class={m().kind === 'step' ? caption : title}>{m().text}</Text>}><View testID="reply"><TextView document={document()} onLinkPress={openLink} classes={{ root: title }} /></View></If>}>
              <View class="items-end"><If when={m().origin === 'dodo' || m().origin === 'dodo-inbox'}><Text testID="from-dodo" class="text-muted-foreground text-[12px] mb-1">{words().from}</Text></If><Bubble text={m().text} /></View>
            </If>
          </If>
        </View>
      }}</Each>
      <If when={error()}><Text class={caption}>{error()}</Text><View role="button" accessibilityLabel={S.retry} class="py-3" onPress={() => retry.update(n => n + 1)}><Text class={title}>{S.retry}</Text></View></If>
    </Scroll><If when={loaded() && !messages().length && !error() && conversation(props.id) && !props.introShown() && dodoIntroSeen() === true}><DodoEmpty id={props.id} /></If>
    <View class="py-3 pb-[env(safe-area-inset-bottom)]" style={{ paddingHorizontal: conversationInset(paneWidth()) }}><Text testID="dodo-readonly" class={caption}>{words().readOnly}</Text></View></View>
}
