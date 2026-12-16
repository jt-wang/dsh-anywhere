// The chat list, as DSH Desktop's sidebar shows it: chats under their workspaces (workspace/follow), pinned first,
// archived hidden, a "+" to start a chat in a workspace. Subagent and blank chats stay out of the list.
import { cleanup, computed, createAnimatedValue, effect, Image, LayoutAnimation, List, locale, PanResponder, platform, signal, Text, untracked, View } from 'nsh'
import { Input } from 'nsh/base'
import { chatAction, chatMenu, RenameSheet, type ChatAction } from './manage.tsx'
import { dragTo, release, swipeThresholds } from './swipe.ts'
import { DECELERATE } from './motion.ts'
import { Chevron, chooseAction, haptic, Icon, iconAsset, IconButton, LiveDot } from './ui.tsx'
import disclosureDown from '../assets/icons/disclosure-down.svg'
import disclosureRight from '../assets/icons/disclosure-right.svg'
import { ConnectionBar, SavedCopy } from './status.tsx'
import { CompanionUpdateBanner, type UpdateOptions } from './companion-update.tsx'
import { NewChat } from './newchat.tsx'
import { appActive, asks, catalogAnswered, connection, control, dsh, network, offlineCache, pending, pollForeground, readOnly, trying } from './state.ts'
import { oneAtATime } from './progress.ts'
import { ago, language, readable, S } from './strings.ts'
import { problemOf } from './files.ts'
import { archivedChats, scopedCatalog, searchChats, summaries, type ChatSummary } from './workspaces.ts'
import { applyWorkspaces, isArchived, isPinned, listedChats, listRead, resetChats, showSaved, titleOf, workspaces } from './chat-store.ts'
import { moveLocalSession, rememberWorkspaceOrders, setWorkspaceView, syncWorkspaceOrders, workspaceView } from './prefs.ts'
import { visibleWorkspaceChat, workspaceAccounts, workspaceViewRows, type WorkspaceViewRow } from './workspace-settings-view.ts'
import { workspaceViewStrings } from './workspace-settings-view-strings.ts'
import { linkDodo, localId, ready as dodoReady, refreshDodo, status as dodoStatus } from './dodo.ts'
import { DodoMark, dodoRows, mayChangeDodo } from './dodo.tsx'
import { dodoWords } from './dodo-strings.ts'
import { modelName } from './models.ts'
import { loadModelCatalog, modelCatalog } from './picker.tsx'

export type Summary = ChatSummary

type Item =
  | Extract<WorkspaceViewRow, { kind: 'header' }>
  | { kind: 'chat'; id: string; chat: Summary; snippet?: string; account?: string; depth?: number }
  | { kind: 'toggle'; id: string; count: number }

export function SessionsScreen(props: { onOpen: (s: Summary) => void; selected?: () => string | undefined; newChat: () => boolean; onNewChatClosed: () => void; update?: UpdateOptions }) {
  // iOS cancels an SVG fetch when its last cell goes away. Keep these loads alive as the first catalog replaces cached rows.
  if (platform.os === 'ios') for (const asset of [iconAsset('pin', 14), disclosureDown, disclosureRight]) void Image.prefetch(asset).catch(e => console.warn('Could not preload chat list icon', e))
  const cache = offlineCache()
  const saved = cache?.data.list
  resetChats()
  showSaved(saved?.value ?? [])
  // Chats and titles come from the store: a fork, a rename here or in the chat, and the chat's own title show at once.
  cleanup(linkDodo(dsh())); pollForeground(refreshDodo)
  // The read-only catalog has no preset; retain its private workspace membership across status changes.
  const dodoWorkspace = computed(() => workspaces().list().find(w => w.workspaceId === dodoStatus().workspaceId))
  const dodoSessions = computed(() => new Set([
    ...(dodoWorkspace()?.sessionIds ?? []),
    ...(dodoReady()?.conversations.map(c => localId(c.session)) ?? []),
    ...listedChats().filter(c => c.agentPreset === 'dodo').map(c => c.sessionId),
  ]))
  const chats = computed(() => listedChats().filter(c => !dodoSessions().has(c.sessionId)).map((c) => { const t = titleOf(c.sessionId, c.title); return t === c.title ? c : { ...c, title: t } }))
  let requestedModels = false
  effect(() => {
    if (!requestedModels && !modelCatalog() && chats().some(c => c.model)) {
      requestedModels = true
      void loadModelCatalog().catch(() => {}) // The raw model IDs are already available.
    }
  })
  const projectWorkspaces = computed(() => {
    const all = workspaces().list(), workspace = dodoWorkspace()
    if (workspace) return all.filter(w => w !== workspace)
    // An explicit mobile workspace can give the same project a different ID than the owner registry.
    return all.filter(w => !w.sessionIds.length || !w.sessionIds.every(id => dodoSessions().has(id)))
  })
  if (cache?.data.workspaces) applyWorkspaces({ type: 'baseline', value: cache.data.workspaces.value })
  const copiedAt = signal(saved?.at ?? 0)
  const fresh = signal(false)
  effect(() => { if (connection() !== 'online') fresh.set(false) })
  const known = signal(Boolean(saved))
  const error = signal('')
  const refreshing = signal(false)
  const loading = signal(!saved)
  effect(() => { if (!network() && !trying()) loading.set(false) })
  const startIn = signal<string | undefined>(undefined)
  const showArchived = signal(false)
  const renaming = signal<Summary | undefined>(undefined)
  const query = signal('')
  const hits = signal<{ sessionId: string; snippet: string }[]>([])
  // A connection the phone kept while the app was away can be dead on its first use; reading the list again once is
  // safe, and the list on screen stays as it was until the second try fails too.
  const list = () => dsh().rpc('session/list', { _request: {} })
  let stopped = false
  const load = oneAtATime(async () => {
    if (stopped || control() === undefined || !appActive() || (!network() && !trying())) { loading.set(false); return }
    // A refresh that cannot reach the computer keeps the chats it has: the connection bar speaks for the connection
    // (back from the background, the first refresh often goes out before the connection is back).
    try {
      const install = listRead()
      const scoped = readOnly() ? await scopedCatalog(dsh()) : undefined
      const value = scoped?.chats ?? summaries(await list().catch(async (e) => {
        await new Promise((r) => setTimeout(r, 400))
        if (stopped || readOnly() || !appActive() || (!network() && !trying())) throw e
        return list()
      }))
      if (stopped || !!scoped !== readOnly()) return
      if (scoped) { applyWorkspaces({ type: 'baseline', value: { items: scoped.items } }); catalogAnswered(true) }
      install(value); known.set(true); fresh.set(true); copiedAt.set(Date.now()); error.set(''); cache?.list(value, !!scoped)
    } catch (e) { if (!stopped) { if (readOnly()) catalogAnswered(false); error.set(problemOf(e) === 'offline' ? '' : readable(e)) } } finally { if (!stopped) loading.set(false) }
  })
  const pull = async () => { refreshing.set(true); await Promise.all([load(), refreshDodo()]); refreshing.set(false) }
  pollForeground(load, () => control() !== undefined)
  cleanup(() => { stopped = true; cache?.flush() })
  // After the first frame, a change (a chat pinned, archived, brought back) moves the rows rather than jumping them.
  let followed = false
  effect(() => {
    if (control() !== true) return
    const api = untracked(dsh)
    cleanup(api.stream('workspace/follow', {}, (frame) => {
      if (followed) LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'))
      followed = true; applyWorkspaces(frame)
    }, (e) => error.set(readable(e))))
  })
  // What the list shows is saved for offline, whichever of the follow stream or an action's reply changed it.
  effect(() => { const w = workspaces(); if (w.loaded) untracked(() => cache?.workspaces(w.snapshot())) })
  effect(() => {
    const orders = workspaceAccounts(workspaces(), chats(), workspaceView(), projectWorkspaces())
    rememberWorkspaceOrders(orders)
    // A bounded/offline cached list is not complete membership, and must not prune saved manual slots.
    if (workspaces().loaded && followed && fresh()) syncWorkspaceOrders(orders)
  })
  // Titles match at once; DSH's full-text search adds hits when the install has its index (it can be turned off).
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  const search = (text: string) => {
    query.set(text); hits.set([]); clearTimeout(searchTimer)
    if (!text.trim() || control() !== true) return
    searchTimer = setTimeout(async () => {
      try {
        const v = await dsh().rpc<{ items?: { sessionId: string; snippet?: string }[] }>('session/search', { request: { query: text.trim() } })
        if (query() === text) hits.set((v.items ?? []).map((r) => ({ sessionId: r.sessionId, snippet: r.snippet ?? '' })))
      } catch { /* Titles still match locally; the next query can try the computer again. */ }
    }, 300)
  }
  cleanup(() => clearTimeout(searchTimer))
  const searching = () => Boolean(query().trim())
  // Read the existing question/permission reducer, never a second polling or notification system.
  const waiting = computed(() => { asks(); const ids = new Set(pending.sessionsWaiting()), registry = workspaces(), prefs = workspaceView(); return chats().filter((c) => (readOnly() ? c.waitingForAnswer : ids.has(c.sessionId)) && visibleWorkspaceChat(registry, c.sessionId, prefs.archivedFilter)) })
  // In split view the current request is already visible; successive taps visit every waiting chat.
  const nextWaiting = () => { const list = waiting(), at = list.findIndex((c) => c.sessionId === props.selected?.()); return list[(at + 1) % list.length] }
  const dodoNotice = () => { const state = dodoStatus().state, w = dodoWords(); return state === 'old' ? w.updateCompanion : state === 'unsupported' ? w.unsupported : state === 'forbidden' ? `${w.scope}. ${w.forbidden}` : '' }
  const archivedDodo = computed(() => control() === true && dodoReady()?.conversations.length === 0
    ? listedChats().find(c => c.agentPreset === 'dodo' && isArchived(c.sessionId))?.sessionId : undefined)
  const dodoSelected = () => dodoReady()?.conversations.some(c => localId(c.session) === props.selected?.()) ?? false
  const pinnedDodo = computed(() => {
    const id = archivedDodo(), copy = dodoWords()
    return id ? [{ sessionId: id, title: 'Dodo', running: false, waitingForAnswer: false, updatedAt: 0, snippet: mayChangeDodo() ? copy.archivedRestore : copy.archivedLabel }] : dodoRows('list')
  })
  const openDodo = async (chat: Summary) => {
    if (archivedDodo() !== chat.sessionId) return props.onOpen(chat)
    if (!mayChangeDodo()) return
    try {
      const action = await chooseAction({ title: chat.title, actions: [{ id: 'unarchive', label: dodoWords().restore, icon: 'restore' }] })
      if (action !== 'unarchive' || !mayChangeDodo() || archivedDodo() !== chat.sessionId) return
      await chatAction('unarchive', chat); await refreshDodo()
    } catch (e) { error.set(readable(e)) }
  }
  const items = (): Item[] => {
    const prefs = workspaceView()
    if (searching()) return searchChats(chats().filter(c => visibleWorkspaceChat(workspaces(), c.sessionId, prefs.archivedFilter)), query(), hits().filter(h => !dodoSessions().has(h.sessionId) && visibleWorkspaceChat(workspaces(), h.sessionId, prefs.archivedFilter))).map((c) => ({ kind: 'chat' as const, id: `r:${c.sessionId}`, chat: { ...c, title: c.title || S.untitled }, snippet: c.snippet }))
    const row = (c: Summary): Item => ({ kind: 'chat', id: c.sessionId, chat: c })
    const archived = archivedChats(workspaces(), chats())
    return [
      ...workspaceViewRows(workspaces(), chats(), prefs, projectWorkspaces()),
      // Archived is a header of its own that opens and closes, its chats under it.
      ...(prefs.archivedFilter === 'default' && archived.length ? [{ kind: 'toggle' as const, id: 'toggle', count: archived.length }, ...(showArchived() ? archived.map(row) : [])] : []),
    ]
  }
  const localMove = (item: Extract<Item, { kind: 'chat' }>, down: boolean) => {
    if (item.account === undefined) return
    const members = workspaceViewRows(workspaces(), chats(), workspaceView(), projectWorkspaces()).filter((r): r is Extract<WorkspaceViewRow, { kind: 'chat' }> => r.kind === 'chat' && r.account === item.account && isPinned(r.id) === isPinned(item.chat.sessionId)).map(r => r.id)
    const at = members.indexOf(item.chat.sessionId)
    if ((!down && at <= 0) || (down && at >= members.length - 1)) return
    moveLocalSession(item.account, item.chat.sessionId, members[at + (down ? 2 : -1)])
  }
  const menu = (chat: Summary) => chatMenu(chat, { pinned: isPinned(chat.sessionId), archived: isArchived(chat.sessionId) }, () => renaming.set(chat), (m) => error.set(m), props.onOpen)
  const sheetOpen = () => props.newChat() || startIn() !== undefined
  const savedCopyAt = () => !fresh() || connection() !== 'online' ? copiedAt() : 0
  const cacheFailed = () => cache?.failed() ?? false
  return (
    <View class="flex-1 bg-background">
      <ConnectionBar always />
      <SavedCopy at={savedCopyAt()} failed={cacheFailed()} />
      <CompanionUpdateBanner pin={props.update?.pin} pollMs={props.update?.pollMs} timeoutMs={props.update?.timeoutMs} />
      <Each of={pinnedDodo()} key={c => c.sessionId}>{chat => <View role="button" testID={`dodo-row-${chat().sessionId}`} accessibilityLabel={`${chat().title}, ${chat().snippet}`} accessibilityState={{ selected: dodoSelected(), disabled: chat().sessionId === archivedDodo() && !mayChangeDodo() }} onPress={() => openDodo(chat())} class={`mx-3 px-[10px] py-[10px] rounded-[10px] ${dodoSelected() ? 'bg-secondary' : ''} active:bg-secondary flex-row items-center gap-[10px]`}>
        <DodoMark size="list" ring={dodoSelected() ? 'bg-secondary' : undefined} waiting={chat().waitingForAnswer} running={chat().running} />
        <View class="flex-1"><Text class="text-foreground text-[15px] leading-[21px] font-medium line-clamp-1">{chat().title}</Text><Text class="text-muted-foreground text-[12px] leading-[18px] line-clamp-2">{chat().snippet}</Text></View>
        <Chevron dir="right" font={12} />
      </View>}</Each>
      <If when={pinnedDodo().length}><View class="h-[0.5px] bg-border mx-4" /></If>
      <If when={!searching() && waiting().length}>
        <View role="button" testID="needs-you" accessibilityLabel={`${S.waiting}: ${waiting().length}. ${nextWaiting()?.title ?? ''}`} onPress={() => { const next = nextWaiting(); if (next) props.onOpen(next) }} class="mx-3 my-1 flex-row items-center gap-[10px] rounded-[12px] border border-border bg-card px-[10px] py-[10px] active:bg-secondary">
          <Icon name="message" size={15} class={nextWaiting()?.sessionId === props.selected?.() ? 'tint-muted-foreground' : 'tint-amber-500'} />
          <View class="flex-1 gap-[2px]"><Text class="text-foreground text-[15px] leading-[21px] font-medium">{S.waiting}</Text><Text class="text-muted-foreground text-[12px] leading-[18px] line-clamp-1">{nextWaiting()?.title ?? ''}</Text></View>
          <Text class="text-muted-foreground text-[12px] tabular-nums">{String(waiting().length)}</Text><Chevron dir="right" font={12} />
        </View>
      </If>
      <View class="mx-3 mt-1 mb-1 flex-row items-center gap-2 rounded-[10px] border border-transparent focus-within:border-ring bg-card px-[10px]">
        <Icon name="search" size={16} />
        {/* Local focus tracking feeds the enclosing native focus-within border. */}
        <Input testID="search" placeholder={S.search} value={query()} onChange={(e) => search(e.value)} returnKeyType="search" autoCapitalize="none"
          class="flex-1 bg-transparent focus:bg-transparent py-[8px] text-foreground placeholder:text-muted-foreground text-[15px]" />
        <If when={query()}><IconButton name="x" label={S.clear} onPress={() => search('')} size={16} class="w-[28px] h-[28px]" iconClass="tint-muted-foreground" /></If>
      </View>
      <If when={error() && connection() !== 'offline'}>
        <View class="mx-4 my-2 rounded-[10px] bg-secondary px-3 py-2"><Text class="text-destructive text-[13px] leading-[18px]">{error()}</Text></View>
      </If>
      <List each={items()} keyExtractor={(i) => i.id} estimatedItemSize={57} refreshing={refreshing()} onRefresh={pull} testID="sessions" style={{ flex: 1 }} contentStyle={{ paddingBottom: 24 }}
        header={() => <View><If when={dodoNotice()}><Text class="mx-4 my-2 text-muted-foreground text-[13px] leading-[18px]">{dodoNotice()}</Text></If>
          <If when={searching() && !items().length}><Text class="mx-4 my-2 text-center text-muted-foreground text-[15px]">{S.noResults}</Text></If></View>}>
        {(i) => {
          let lastChat: Extract<Item, { kind: 'chat' }> | undefined
          let lastToggle: Extract<Item, { kind: 'toggle' }> | undefined
          let lastHeader: Extract<Item, { kind: 'header' }> | undefined
          const chatItem = () => { const cur = i(); if (cur?.kind === 'chat') lastChat = cur; return lastChat! }
          const toggleItem = () => { const cur = i(); if (cur?.kind === 'toggle') lastToggle = cur; return lastToggle! }
          const headerItem = () => { const cur = i(); if (cur?.kind === 'header') lastHeader = cur; return lastHeader! }
          return (
          <>
            <If when={i()?.kind === 'chat'}><View style={{ marginLeft: (chatItem().depth ?? 0) * 12 }}><ChatRow chat={() => chatItem().chat} snippet={() => chatItem().snippet} onOpen={props.onOpen} onMenu={menu}
              selected={() => props.selected?.() === chatItem().chat.sessionId}
              pinned={() => isPinned(chatItem().chat.sessionId)}
              archived={() => isArchived(chatItem().chat.sessionId)} onError={(m) => error.set(m)} />
              <If when={workspaceView().orderBy === 'manual' && chatItem().account !== undefined && !searching()}><View class="flex-row justify-end px-3">
                <IconButton name="arrowUp" testID={`local-chat-up-${chatItem().chat.sessionId}`} label={workspaceViewStrings(language() === 'system' ? locale() : language()).up} onPress={() => localMove(chatItem(), false)} />
                <IconButton name="chevronDown" testID={`local-chat-down-${chatItem().chat.sessionId}`} label={workspaceViewStrings(language() === 'system' ? locale() : language()).down} onPress={() => localMove(chatItem(), true)} />
              </View></If>
            </View></If>
            <If when={i()?.kind === 'toggle'}>
              <View role="button" testID="toggle-archived" accessibilityState={{ expanded: showArchived() }} onPress={() => { haptic('tick'); showArchived.update((v) => !v) }}
                class="self-start flex-row items-center gap-[5px] ml-2 mt-4 pl-3 pr-2 py-2 rounded-[8px] active:bg-secondary">
                <Text class="text-muted-foreground text-[13px] font-medium">{S.showArchived(toggleItem().count)}</Text>
                <If when={showArchived()}><Chevron dir="down" font={13} /></If>
                <If when={!showArchived()}><Chevron dir="right" font={13} /></If>
              </View>
            </If>
            <If when={i()?.kind === 'header'}>
              <View class="flex-row items-center gap-[6px] pl-[22px] pr-3 pt-1" style={{ marginLeft: headerItem().depth * 12 }}>
                <View role="button" testID={`workspace-group-${headerItem().id}`} accessibilityLabel={headerItem().title} accessibilityState={{ expanded: headerItem().expanded }} class="flex-1 min-h-[44px] flex-row items-center gap-2" onPress={() => { const g = headerItem(); setWorkspaceView({ groupExpansion: { ...workspaceView().groupExpansion, [g.workspaceId ?? '']: !g.expanded } }) }}>
                  <Chevron testID="folder-chevron" dir={headerItem().expanded ? 'down' : 'right'} font={13} />
                  <If when={headerItem().workspaceId}><Icon name="folder" size={14} /></If>
                  <Text class="flex-1 text-muted-foreground text-[12px] font-medium line-clamp-1">{headerItem().title}</Text>
                </View>
                <If when={!readOnly() && headerItem().workspaceId}>
                  <IconButton name="plus" label={S.newChat} testID={`new-in-${headerItem().workspaceId}`} onPress={() => { const id = headerItem().workspaceId!; setWorkspaceView({ groupExpansion: { ...workspaceView().groupExpansion, [id]: true } }); startIn.set(id) }}
                    size={16} class="w-[28px] h-[28px]" iconClass="tint-muted-foreground" />
                </If>
              </View>
            </If>
          </>
          )
        }}
      </List>
      <If when={!chats().length && !pinnedDodo().length && !loading() && (!error() || connection() === 'offline') && !searching()}><View class="absolute inset-0 items-center justify-center px-6 pointer-events-none"><Text class="text-muted-foreground text-[15px] text-center">{known() ? S.empty : S.noSavedChats}</Text></View></If>
      <NewChat open={sheetOpen} workspaces={() => workspaces().list()} chats={chats} workspaceId={startIn}
        onClose={() => { startIn.set(undefined); props.onNewChatClosed() }}
        onCreated={(sessionId, where) => { startIn.set(undefined); props.onNewChatClosed(); props.onOpen({ sessionId, title: S.untitled, updatedAt: Date.now(), running: false, ...(where ? { cwd: where.path, project: where.title } : {}) }) }} />
      <RenameSheet chat={renaming} onClose={() => renaming.set(undefined)} />
    </View>
  )
}

// One row open at a time: a row starting a swipe closes the one left open.
let closeOpen: (() => void) | undefined
const ACTION = 58 // t3code's action width
const spring = { damping: 26, stiffness: 330, mass: 0.7 } // t3code's: settles without overshoot

/** A chat row; swiped left it shows Pin and Archive, and a full swipe archives it (t3code's swipe actions). */
function ChatRow(props: { chat: () => Summary; snippet: () => string | undefined; selected?: () => boolean; onOpen: (s: Summary) => void; onMenu: (s: Summary) => void; pinned: () => boolean; archived: () => boolean; onError: (m: string) => void }) {
  const x = createAnimatedValue(0)
  let width = 360, start = 0, offset = 0, armed = false
  // NSH still fires the row's long press 400 ms in after a slow swipe took the touch: a swipe silences it.
  let swiping = false
  const actions = () => (readOnly() || props.archived() ? 0 : 2 * ACTION)
  const close = () => { offset = 0; x.spring(0, spring); if (closeOpen === close) closeOpen = undefined }
  // The list reuses the cell for another chat: it starts closed.
  effect(() => { props.chat().sessionId; offset = 0; x.set(0); if (closeOpen === close) closeOpen = undefined })
  const act = async (action: ChatAction) => {
    haptic(action === 'archive' ? 'confirm' : 'tick')
    if (action === 'archive') { offset = -width; x.timing(-width, { duration: 220, easing: DECELERATE }) } else close()
    try { await chatAction(action, props.chat()) } catch (e) { close(); props.onError(readable(e)) }
  }
  const responder = PanResponder.create({
    onPanResponderGrant: () => { if (closeOpen && closeOpen !== close) closeOpen(); start = offset; armed = false; swiping = true },
    onPanResponderMove: (_, g) => {
      offset = dragTo(start, g.dx, width); x.set(offset)
      const past = -offset >= swipeThresholds(width, actions()).full
      if (past !== armed) { armed = past; haptic(past ? 'threshold' : 'unthreshold') }
    },
    onPanResponderRelease: (_, g) => {
      setTimeout(() => { swiping = false }, 0)
      const t = swipeThresholds(width, actions()), end = release(offset, g.vx, t)
      if (end === 'act') act('archive')
      else if (end === 'open') { offset = -t.actions; x.spring(offset, { ...spring, velocity: g.vx }); closeOpen = close }
      else close()
    },
    onPanResponderTerminate: () => { swiping = false; close() },
  })
  const swipes = () => actions() > 0
  // One state for the row: a chat whose agent waits on a question or an approval reads only "Waiting for you", not
  // also Working with a live dot.
  const waiting = () => readOnly() ? props.chat().waitingForAnswer : (asks(), pending.sessionsWaiting().includes(props.chat().sessionId))
  const working = () => props.chat().running && !waiting()
  const model = () => { const s = props.chat().model; return s && modelName(modelCatalog(), s) }
  return (
    <View class="mx-3 rounded-[10px] overflow-hidden" onLayout={(e) => { width = e.bounds.size.width }}>
      <If when={swipes()}>
        <View class="absolute inset-y-0 right-0 flex-row" style={{ width: actions(), opacity: x.interpolate({ inputRange: [-24, 0], outputRange: [1, 0] }) }}>
          <View role="button" accessibilityLabel={props.pinned() ? S.unpin : S.pin} testID={`swipe-pin-${props.chat().sessionId}`} onPress={() => act(props.pinned() ? 'unpin' : 'pin')} class="flex-1 items-center justify-center bg-secondary active:opacity-80">
            <Icon name="pin" size={18} class="tint-foreground" />
          </View>
          <View role="button" accessibilityLabel={S.archive} testID="swipe-archive" onPress={() => act('archive')} class="flex-1 items-center justify-center bg-destructive active:opacity-80">
            <Icon name="archive" size={18} class="tint-white" />
          </View>
        </View>
      </If>
      <View role="button" testID={`session-${props.chat().sessionId}`} accessibilityState={{ selected: props.selected?.() ?? false }} onPress={() => (offset < 0 ? close() : props.onOpen(props.chat()))} onLongPress={() => { if (!readOnly() && !swiping && offset === 0) { haptic('press'); props.onMenu(props.chat()) } }}
        {...(swipes() ? { panActivation: { activeOffsetX: 12, failOffsetY: 10 }, ...responder.panHandlers } : {})}
        style={{ translate: [x, 0] }} class={`px-[10px] py-2 min-h-[57px] justify-center rounded-[10px] ${props.selected?.() ? 'bg-secondary' : 'bg-background'} active:bg-secondary transition-colors duration-150`}>
      <View class="flex-row items-center gap-2">
        <If when={working()}><LiveDot /></If>
        <If when={props.pinned()}><View testID="row-pinned" accessibilityLabel={S.pinned}><Icon name="pin" size={14} class="tint-muted-foreground" /></View></If>
        <Text class="flex-1 text-foreground text-[15px] leading-[21px] font-medium line-clamp-1">{props.chat().title}</Text>
        <If when={waiting()} else={<Text class="text-muted-foreground text-[11px] tabular-nums">{props.chat().updatedAt ? ago(props.chat().updatedAt) : ''}</Text>}>
          <Text class="text-muted-foreground text-[12px] font-medium">{S.waiting}</Text>
        </If>
      </View>
      <If when={props.snippet()}><Text class="mt-[2px] text-muted-foreground text-[12px] leading-[18px] line-clamp-2">{props.snippet()}</Text></If>
      <If when={!props.snippet() && (working() || props.chat().project || props.chat().cwd || model())}>
        <View class="mt-[2px] flex-row items-center gap-2">
          <Text class="flex-1 text-muted-foreground text-[12px] leading-[18px] line-clamp-1">{working() ? S.working : (props.chat().project || props.chat().cwd?.split(/[\\/]/).filter(Boolean).at(-1) || '')}</Text>
          <If when={model()}><Text testID={`row-model-${props.chat().sessionId}`} class="shrink max-w-[50%] text-right text-muted-foreground text-[12px] leading-[18px] line-clamp-1">{model()}</Text></If>
        </View>
      </If>
      </View>
    </View>
  )
}
