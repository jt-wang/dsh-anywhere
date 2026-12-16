// DSH on the phone: the same chats as DSH Desktop, read and driven through DSH's own protocol.
import { computed, effect, fontScale, host, Keyboard, locale, mount, openUrl, platform, safeAreaInsets, signal, Text, untracked, View, windowSize } from 'nsh'
import { createNavStack, NavPage, NavStack } from 'nsh/base'
import { asks, backgroundWatch, boot, connection, dsh, linkError, linking, loaded, network, news, pairWith, pending, PRIVACY_URL, refreshLists, scan, settings, started, trying, tryIt, turnErrors, unlink } from './src/state.ts'
import { PairEmoji, PastePairingCode } from './src/pairing.tsx'
import { Attention } from './src/notify.tsx'
import { CompanionUpdateHost } from './src/companion-update.tsx'
import { PluginUpdateHost } from './src/plugin-updates.ts'
import { summaries } from './src/workspaces.ts'
import { SessionsScreen, type Summary } from './src/sessions.tsx'
import { ChatScreen, type ChildOf } from './src/chat.tsx'
import { dodoConversations, ready as dodoReady, newConversation, refreshDodo, type NoteChange, type NoteName } from './src/dodo.ts'
import { dodoWords } from './src/dodo-strings.ts'
import { DodoMark, DodoWatching, dodoRows, mayChangeDodo, SnapshotChat } from './src/dodo.tsx'
import { DodoNotesPage, NoteChangeSheet } from './src/dodo-notes.tsx'
import { SchedulesScreen } from './src/schedules.tsx'
import { SettingsPage } from './src/settings.tsx'
import { AppUpdatePage } from './src/app-update.tsx'
import { listenForUpdates } from './src/app-update.ts'
import { A } from './src/app-update-strings.ts'
import { DiagnosticsSettings } from './src/diagnostics-settings.tsx'
import { HomeTabs, markSeen, progressAvailable, ProgressFeed, ProgressScreen, ProjectPage } from './src/progress.tsx'
import { loadPrefs } from './src/prefs.ts'
import { chatAction, forkChat, RenameSheet } from './src/manage.tsx'
import { isPinned, setTitles, titleOf } from './src/chat-store.ts'
import { ago, language, readable, S } from './src/strings.ts'
import { ComputerPage, ComputerSettingsPage, pageTitle, type ComputerPageId } from './src/computer-settings.tsx'
import { createComputerStore } from './src/computer-settings.ts'
import { computerStrings } from './src/computer-settings-strings.ts'
import { DangerSheetHost } from './src/danger.tsx'
import { ActionSheetHost, Chevron, chooseAction, HeaderMenu, IconButton, menuButton } from './src/ui.tsx'
import { SelectTextHost } from './src/copy.tsx'
import { TrajectoryPage } from './src/trajectory.tsx'
import { DetailsPage } from './src/details.tsx'
import { sidebarWidth, wideLayout } from './src/layout.ts'
import { ActivityButton, activityButtonShown, createActivity } from './src/activity.tsx'
import { ConnectionDot, connectionDotShown, ReachSheet } from './src/status.tsx'
import { FilesPage } from './src/files.tsx'
import { TerminalPage, TerminalsPage, type TerminalTarget } from './src/shell.tsx'
import { diagnostics, loadDiagnostics } from './src/diagnostics.ts'
import { appActive, control, readOnly } from './src/state.ts'
import type { FileEntry } from './src/files.ts'
import './assets/fonts/Geist-Regular.ttf'
import './assets/fonts/Geist-Medium.ttf'
import './assets/fonts/Geist-SemiBold.ttf'
import './assets/fonts/GeistMono-Regular.ttf'

type Route = { name: 'sessions' } | { name: 'project'; id: string; title: string } | { name: 'schedules' } | { name: 'settings' } | { name: 'diagnostics' } | { name: 'computer' } | { name: 'computer-page'; id: ComputerPageId } | { name: 'chat'; session: Summary; child?: ChildOf; at?: string } | { name: 'trajectory'; session: Summary } | { name: 'details'; session: Summary }
  | { name: 'app-update' }
  | { name: 'dodo-notes'; file?: NoteName }
  | { name: 'dodo-watching'; id: string }
  | { name: 'files'; session: Summary; path: string; file?: FileEntry } // a folder ('' the workspace root) or, with `file`, one file
  | { name: 'terminals'; session: Summary } | { name: 'terminal'; session: Summary; target: TerminalTarget; title?: string }
const HEADER = 'bg-background text-foreground tint-foreground'

/** A pairing link opened while the phone is linked: linking, then why the computer refused it, over every page.
 * The phone stays linked as it was; a tap or six seconds take the notice away. */
function LinkNotice() {
  const insets = safeAreaInsets()
  let timer: ReturnType<typeof setTimeout> | undefined
  effect(() => { clearTimeout(timer); if (linkError()) timer = setTimeout(() => linkError.set(''), 6000) })
  return (
    <If when={linking() || linkError()}>
      <View role="button" testID="link-notice" onPress={() => linkError.set('')} class="absolute left-4 right-4 rounded-[12px] bg-popover border border-border px-3 py-[10px] shadow-md"
        style={{ top: insets().top + 64 }}>
        <Text class={`text-[13px] leading-[18px] ${linkError() ? 'text-destructive' : 'text-foreground'}`}>{linkError() || S.linking}</Text>
        <If when={!linkError()}><PairEmoji /></If>
      </View>
    </If>
  )
}

/** Link the phone to the computer as messaging and agent apps link a device: scan the code the computer shows, or paste it.
 * A pasted code links with Return or the Link button; the page stays above the keyboard so the button and why a code was
 * refused show while typing (seen on the iOS simulator, 2026-11-02: the keyboard covered both). */
function Connect() {
  return (
    <View class="flex-1 bg-background px-6 pt-[env(safe-area-inset-top)] pb-[env(keyboard-inset-height)] justify-center gap-3">
      <Text class="text-foreground text-[17px] font-semibold tracking-[-0.2px]">{S.linkTitle}</Text>
      <Text class="text-muted-foreground text-[15px] leading-[22px] mb-3">{S.linkHow}</Text>
      <View role="button" testID="scan" onPress={() => { if (!linking()) scan() }} class="rounded-[10px] bg-primary py-3 items-center active:opacity-80">
        <Text class="text-primary-foreground text-[15px] font-medium">{linking() ? S.linking : S.scan}</Text>
      </View>
      <PairEmoji />
      <PastePairingCode pair={pairWith} />
      <If when={linkError()}><Text testID="link-error" class="text-destructive text-[15px] leading-[21px]">{linkError()}</Text></If>
      <View role="button" testID="try-it" onPress={() => { if (!linking()) tryIt() }} class="rounded-[10px] border border-border py-3 items-center mt-3 active:bg-secondary">
        <Text class="text-foreground text-[15px] font-medium">{S.tryIt.entry}</Text>
      </View>
      <View role="link" testID="privacy" onPress={() => { openUrl(PRIVACY_URL).catch(() => {}) }} hitSlop={6} class="py-2 items-center active:opacity-60">
        <Text class="text-muted-foreground text-[13px]">{S.privacy}</Text>
      </View>
    </View>
  )
}

/** Above the chats while on the sample: what this is, and the way to a real link. */
function TryBanner() {
  return (
    <View testID="try-banner" class="flex-row items-center gap-3 mx-4 mt-2 mb-1 rounded-[10px] bg-secondary px-3 py-2">
      <Text class="flex-1 text-foreground text-[13px] leading-[18px]">{S.tryIt.banner}</Text>
      <View role="button" testID="try-link" onPress={() => unlink()} hitSlop={6} class="active:opacity-60"><Text class="text-primary text-[13px] font-medium">{S.tryIt.leave}</Text></View>
    </View>
  )
}

function App() {
  loadPrefs()
  loadDiagnostics()
  host.on('diagnostics.resource', (value) => diagnostics.record('resources', 'os.snapshot', value))
  // Native observers run only when explicitly enabled and visible; no resource sampling timer.
  effect(() => {
    diagnostics.foreground(appActive())
    const prefs = diagnostics.prefs()
    host.call('diagnostics.resources', { enabled: appActive() && prefs.enabled && prefs.categories.resources }).catch(() => { if (prefs.enabled) diagnostics.failed.set(true) })
  })
  boot()
  // One stable list/navigation tree serves phone and sidebar, preserving open forms on resize.
  const sidebar = createNavStack<Route>([{ name: 'sessions' }])
  const detail = createNavStack<Route>([{ name: 'sessions' }])
  // A phone pushes pages over the list itself, so a back or swipe uncovers the list as it was instead of an empty page.
  const stack = () => (wideLayout() ? detail : sidebar)
  const nav = {
    routes: () => stack().routes(),
    push: (route: Route) => untracked(stack).push(route),
    pop: (n?: number) => untracked(stack).pop(n),
    popToRoot: () => untracked(stack).popToRoot(),
  }
  let wasWide = untracked(wideLayout)
  listenForUpdates(() => { nav.popToRoot(); nav.push({ name: 'app-update' }) })
  effect(() => {
    const wide = wideLayout()
    if (wide === wasWide) return
    wasWide = wide
    untracked(() => {
      const [from, to] = wide ? [sidebar, detail] : [detail, sidebar]
      const pages = from.routes().slice(1)
      if (!pages.length) return
      to.setRoutes([to.routes()[0]!, ...pages])
      from.popToRoot()
    })
  })
  const openSession = (session: Summary) => {
    if (wideLayout()) {
      const current = nav.routes().at(-1)
      if (current?.name === 'chat' && !current.child && current.session.sessionId === session.sessionId) return
      nav.popToRoot()
    }
    nav.push({ name: 'chat', session })
  }
  // The computer's DSH Desktop settings, read once per link and shared by every Computer settings page; read again after
  // a reconnect, because DSH restarts its settings revisions when it restarts.
  const computer = createComputerStore(() => dsh(), { info: () => dsh().computer() })
  let wasOnline = false
  effect(() => { const on = connection() === 'online'; if (on && !wasOnline) untracked(() => computer.reconnected()); wasOnline = on })
  const newChat = signal(false)
  const menu = signal(false)
  const chatMenu = signal(false)
  const renaming = signal<Summary | undefined>(undefined)
  const notice = signal('')
  const more = menuButton(menu)
  // Test runs only (a DEBUG iOS build launched with `-dshMenuTrace YES`, header-fixture.tsx): each press ⋯ delivers,
  // each press outside the menu and each state of the menu, in ms since the first (monotonic), in a 1 px text the UI tests read, so
  // a native double tap shows both presses and the closed state between them.
  const tracing = !!(host.params as { menuTrace?: boolean } | undefined)?.menuTrace
  const trace = signal('')
  let traceStart: number | undefined
  const note = (what: string) => { const now = performance.now(); traceStart ??= now; trace.update((s) => `${s}${s ? ' ' : ''}${what}@${Math.round(now - traceStart!)}`) }
  if (tracing) effect(() => { const open = menu(); untracked(() => note(open ? 'open' : 'closed')) })
  effect(() => { nav.routes(); diagnostics.callback(); setTimeout(() => Keyboard.dismiss(), 0) }) // the keyboard belongs to the page that asked for it
  const terminalMenu = signal(false)
  const tab = signal<'chats' | 'progress'>('chats')
  // NavStack keeps covered pages mounted: returning to one must not wait for its fallback timer.
  effect(() => { nav.routes(); tab(); untracked(() => refreshLists.update((n) => n + 1)) })
  effect(() => { if (progressAvailable() === false) tab.set('chats') })
  const openJob = (j: { sessionId: string; chatTitle: string; messageId?: string; index: number }) =>
    nav.push({ name: 'chat', session: { sessionId: j.sessionId, title: titleOf(j.sessionId, j.chatTitle), updatedAt: 0, running: false }, ...(j.index > 1 && j.messageId ? { at: j.messageId } : {}) })
  const page = (route: Route, inSidebar = false) => route.name === 'terminals'
    ? <NavPage title={S.terminals} headerClass={HEADER} class="bg-background">
        <TerminalsPage sessionId={route.session.sessionId} onOpen={(target, title) => nav.push({ name: 'terminal', session: route.session, target, title })} />
      </NavPage>
    : route.name === 'terminal'
    ? <NavPage title={route.title ?? S.terminal} headerClass={HEADER} class="bg-background"
        headerRight={<IconButton name="x" label={S.closeTerminal} testID="terminal-more" onPress={() => terminalMenu.set(true)} />}>
        <TerminalPage sessionId={route.session.sessionId} target={route.target} menu={terminalMenu} onMenuClosed={() => terminalMenu.set(false)} onClosed={() => nav.pop()} />
      </NavPage>
    : route.name === 'files'
    ? <FilesPage sessionId={route.session.sessionId} path={route.path} file={route.file} headerClass={HEADER}
        onOpen={(path, entry) => nav.push({ name: 'files', session: route.session, path, file: entry.type === 'directory' ? undefined : entry })}
        onMentioned={() => { const rs = nav.routes(); let i = rs.length - 1; while (i > 0 && rs[i]!.name === 'files') i--; nav.pop(rs.length - 1 - i) }} />
    : route.name === 'schedules'
    ? <NavPage title={S.schedules} headerClass={HEADER} class="bg-background"><SchedulesScreen /></NavPage>
    : route.name === 'settings'
    ? <NavPage title={S.settings} headerClass={HEADER} class="bg-background"><SettingsPage onDiagnostics={() => nav.push({ name: 'diagnostics' })} onComputer={() => nav.push({ name: 'computer' })} onAppUpdate={() => nav.push({ name: 'app-update' })} /></NavPage>
    : route.name === 'app-update'
    ? <NavPage title={A.title} headerClass={HEADER} class="bg-background"><AppUpdatePage onPair={() => {
        if (settings() && !trying()) { if (!linking()) void scan(); return }
        if (trying()) unlink(); nav.popToRoot()
      }} /></NavPage>
    : route.name === 'computer'
    ? <NavPage title={computerStrings(language() === 'system' ? locale() : language()).title} headerClass={HEADER} class="bg-background"><ComputerSettingsPage store={computer} onOpen={(id) => nav.push({ name: 'computer-page', id })} /></NavPage>
    : route.name === 'computer-page'
    ? <NavPage title={pageTitle(route.id)} headerClass={HEADER} class="bg-background"><ComputerPage id={route.id} store={computer} /></NavPage>
    : route.name === 'diagnostics'
    ? <NavPage title={S.diagnostics.title} headerClass={HEADER} class="bg-background"><DiagnosticsSettings /></NavPage>
    : route.name === 'project'
    ? <NavPage title={route.title} headerClass={HEADER} class="bg-background"><ProjectPage projectId={route.id} onOpen={openJob} /></NavPage>
    : route.name === 'sessions'
    ? <NavPage title={!wideLayout() || inSidebar ? S.chats : ''} headerClass={HEADER} class="bg-background"
        headerTitle={inSidebar ? (progressAvailable() ? <HomeTabs tab={tab} onTab={(t) => tab.set(t)} /> : <Text class="text-foreground text-[19px] font-medium">{S.chats}</Text>) : undefined}
        headerRight={<If when={inSidebar}><View class="flex-row items-center android:p-[6px] ios:gap-[12px]">
          {/* Leave room between the two 6 pt hit slops without making UIKit's 36 pt item taller. */}
          <If when={!readOnly()}><IconButton name="compose" label={S.newChat} testID="new-chat" onPress={() => { diagnostics.record('interaction', 'ui.action', { action: 'new_chat' }); tab.set('chats'); newChat.set(true) }} /></If>
          <IconButton name="more" label={S.more} testID="more" {...more.props} onPress={(e) => { if (tracing) note('press'); diagnostics.record('interaction', 'ui.action', { action: 'menu' }); more.props.onPress(e) }} />
        </View></If>}>
        <If when={inSidebar} else={
          <View class="flex-1 items-center justify-center gap-3 px-6">
            <Text class="text-foreground text-[19px] font-medium">{S.chats}</Text>
            <If when={!readOnly()}><View role="button" testID="wide-new-chat" onPress={() => { diagnostics.record('interaction', 'ui.action', { action: 'new_chat' }); tab.set('chats'); newChat.set(true) }} class="min-h-[48px] px-5 rounded-full bg-secondary items-center justify-center active:opacity-70"><Text class="text-foreground text-[15px] font-medium">{S.newChat}</Text></View></If>
          </View>
        }>
        <View class="flex-1">
          <If when={trying()}><TryBanner /></If>
          <View class="flex-1" style={{ display: tab() === 'chats' ? 'flex' : 'none' }}>
            <SessionsScreen onOpen={openSession} selected={visible} newChat={newChat} onNewChatClosed={() => newChat.set(false)} />
          </View>
          <If when={tab() === 'progress'}><ProgressScreen onProject={(p) => nav.push({ name: 'project', id: p.id, title: p.title })} onOpen={openJob} /></If>
          <HeaderMenu open={menu} onPressOutside={tracing ? (e) => { note('outside'); more.outside(e) } : more.outside} onClose={() => menu.set(false)} actions={[...(tab() === 'chats' && dodoReady() && mayChangeDodo() ? [{ id: 'dodo-new', label: dodoWords().add, icon: 'plus' as const }] : []), { id: 'schedules', label: S.schedules, icon: 'clock' }, { id: 'settings', label: S.settings, icon: 'sliders' }]}
            onChoose={(id) => { if (id === 'dodo-new' && dodoReady() && mayChangeDodo()) void newConversation().catch(e => chooseAction({ title: 'Dodo', message: readable(e), actions: [] })); else if (id === 'schedules') nav.push({ name: 'schedules' }); else if (id === 'settings') { diagnostics.record('interaction', 'ui.action', { action: 'settings' }); nav.push({ name: 'settings' }) } }} />
          {tracing ? <Text testID="menu-trace" class="absolute bottom-0 left-0 w-[1px] h-[1px] text-[1px]" style={{ pointerEvents: 'none' }}>{trace()}</Text> : null}
        </View>
        </If>
      </NavPage>
    : route.name === 'trajectory' ? <NavPage title={S.trajectory} headerClass={HEADER} class="bg-background"><TrajectoryPage sessionId={route.session.sessionId} /></NavPage>
    : route.name === 'details' ? <NavPage title={S.details} headerClass={HEADER} class="bg-background"><DetailsPage sessionId={route.session.sessionId} /></NavPage>
    : route.name === 'dodo-notes' ? <DodoNotesPage file={route.file} onBack={() => { if (nav.routes().at(-1) === route) nav.pop() }} />
    : route.name === 'dodo-watching' ? <NavPage title={dodoWords().watchingTitle} headerClass={HEADER} class="bg-background"><DodoWatching id={route.id} onOpen={session => { nav.pop(); nav.push({ name: 'chat', session }) }} /></NavPage>
    : chatPage(route)
  const chatPage = (route: Route & { name: 'chat' }) => {
    const push = (session: Summary) => nav.push({ name: 'chat', session })
    const dodo = computed(() => dodoRows().find(c => c.sessionId === route.session.sessionId))
    const headerRightWidth = signal(0)
    // NSH sizes native title and trailing slots independently. Reserve the measured
    // buttons, the back button and toolbar gutters before truncating the name.
    const headerWidth = () => Math.max(0, windowSize().width - (wideLayout() ? sidebarWidth() : 0) - headerRightWidth() - (platform.os === 'ios' ? 112 : 80))
    const headerButtonGap = () => dodo() && windowSize().width < 375 ? undefined : 'ios:ml-[12px]'
    const replace = (session?: Summary) => {
      if (nav.routes().at(-1) !== route) return
      nav.pop(); if (session) push(session)
    }
    const dodoName = ({ sessionId, title }: Summary) => {
      // An empty list title must not mask a title newly reported by Dodo status.
      const live = titleOf(sessionId, title) || title
      return live.toLowerCase() === 'dodo' ? '' : live
    }
    const switchDodo = async () => {
      const chats = dodoConversations(), id = await chooseAction({ title: dodoWords().conversations, actions: chats.map(c => ({
        id: c.sessionId, label: dodoName(c) || 'Dodo', detail: c.preview || (c.updatedAt ? ago(c.updatedAt) : undefined), checked: c.sessionId === route.session.sessionId,
      })) })
      if (id && id !== route.session.sessionId) replace(chats.find(c => c.sessionId === id))
    }
    const dodoError = (e: unknown) => chooseAction({ title: 'Dodo', message: readable(e), actions: [] })
    const addDodo = async () => {
      if (!mayChangeDodo()) return
      const id = await newConversation()
      if (id === null && nav.routes().at(-1) === route) return chooseAction({ title: 'Dodo', message: dodoWords().createdChoose, actions: [] })
      const chat = id && dodoConversations().find(c => c.sessionId === id)
      if (chat) replace(chat)
    }
    const header = () => {
      const row = dodo()
      if (!row) return
      const chat = dodoConversations().find(c => c.sessionId === row.sessionId)
      const name = chat ? dodoName(chat) : ''
      const label = dodoWords().switchConversation
      return <View class="shrink min-w-0">
        <View testID="dodo-header" class="flex-row items-center gap-[6px] shrink min-w-0" style={{ maxWidth: headerWidth() }}>
          <If when={headerWidth() >= 100 && fontScale() <= 1.2}><View class="shrink-0"><DodoMark size="header" waiting={row.waitingForAnswer} running={row.running} /></View></If>
          <View class="flex-1 shrink min-w-0">
            <View role="button" testID="dodo-switch" accessibilityLabel={name ? `${label}, ${name}` : label} hitSlop={4} class="flex-row items-center gap-[6px] active:opacity-60" onPress={switchDodo}>
              <Text testID="dodo-header-label" maxFontSizeMultiplier={1.5} class="text-foreground text-[15px] font-medium shrink-0">{row.title}</Text>
              {name && headerWidth() >= 80 ? <Text testID="dodo-header-name" maxFontSizeMultiplier={1.5} class="text-muted-foreground text-[15px] line-clamp-1 shrink min-w-0">{name}</Text> : null}
              <View testID="dodo-header-chevron" class="shrink-0"><Chevron dir="down" font={12} class="tint-muted-foreground" /></View>
            </View>
            <If when={fontScale() <= 1.2}><View role="button" testID="dodo-watching" accessibilityLabel={dodoWords().watchingTitle} hitSlop={{ bottom: 8 }} onPress={() => nav.push({ name: 'dodo-watching', id: row.sessionId })}><Text class="text-muted-foreground text-[12px] line-clamp-1">{row.snippet}</Text></View></If>
          </View>
        </View>
      </View>
    }
    const chatMore = menuButton(chatMenu)
    const introShown = signal(false)
    const aboutDodo = () => ({ id: 'dodo-about', label: dodoWords().introduction.about, icon: 'info' as const })
    const noteAction = () => ({ id: 'notes', label: dodoWords().note.title, icon: 'file' as const })
    const watchingAction = () => ({ id: 'watching', label: dodoWords().watchingTitle, icon: 'layers' as const })
    const change = signal<NoteChange | undefined>(undefined)
    const closeChange = () => change.set(undefined)
    const openNotes = (file?: NoteName) => { closeChange(); nav.push({ name: 'dodo-notes', file }) }
    if (readOnly()) return <NavPage title={dodo()?.title ?? route.session.title} headerTitle={header()} headerClass={HEADER} class="bg-background"
      headerRight={<If when={dodo()}><View onLayout={e => headerRightWidth.set(e.bounds.size.width)}><IconButton name="more" label={S.more} testID="chat-more" {...chatMore.props} /></View></If>}>
      <View class="flex-1">
        <SnapshotChat id={route.session.sessionId} visible={() => visible() === route.session.sessionId} onOpen={push} onRefused={() => nav.pop()} introShown={introShown} />
        <If when={dodo()}><HeaderMenu open={chatMenu} onPressOutside={chatMore.outside} onClose={() => chatMenu.set(false)} actions={[watchingAction(), noteAction(), aboutDodo()]} onChoose={id => id === 'watching' ? nav.push({ name: 'dodo-watching', id: route.session.sessionId }) : id === 'notes' ? openNotes() : introShown.set(true)} /></If>
      </View>
    </NavPage>
    const activity = route.child ? undefined : createActivity()
    return <NavPage title={dodo()?.title ?? titleOf(route.session.sessionId, route.session.title)} headerTitle={header()} headerClass={HEADER} class="bg-background"
        headerRight={route.child ? <ConnectionDot /> : <View class="flex-row items-center" onLayout={e => headerRightWidth.set(e.bounds.size.width)}>
          <ConnectionDot />
          <ActivityButton activity={activity!} />
          <If when={dodo() && mayChangeDodo()}><IconButton name="compose" label={dodoWords().add} testID="dodo-new" class={connectionDotShown() || activityButtonShown(activity!) ? headerButtonGap() : undefined} onPress={() => addDodo().catch(dodoError)} /></If>
          <IconButton name="more" label={S.more} testID="chat-more" class={connectionDotShown() || activityButtonShown(activity!) || dodo() && mayChangeDodo() ? headerButtonGap() : undefined} {...chatMore.props} />
        </View>}>
        <View class="flex-1">
          <ChatScreen sessionId={route.session.sessionId} onOpenSession={push} onNoteChange={note => change.set(note)} onComputer={() => nav.push({ name: 'computer' })} isCurrent={() => nav.routes().at(-1) === route} child={route.child} {...(route.at ? { at: route.at } : {})} activity={activity} where={route.session.project && route.session.cwd ? { title: route.session.project, path: route.session.cwd } : undefined} onTitle={(t) => { if (!route.child) setTitles({ [route.session.sessionId]: t }) }}
            onOpenChild={(c) => nav.push({ name: 'chat', session: { ...route.session, sessionId: c.id, title: c.name, running: c.running }, child: { parentSessionId: route.session.sessionId, subagent: c } })} introShown={introShown} onIntroDismiss={() => introShown.set(false)} />
          <If when={notice()}><Text testID="chat-notice" class="absolute top-2 left-4 right-4 rounded-[10px] bg-popover border border-border px-3 py-2 text-foreground text-[13px] shadow-md">{notice()}</Text></If>
          <HeaderMenu open={chatMenu} onPressOutside={chatMore.outside} onClose={() => chatMenu.set(false)}
            actions={[{ id: 'rename', label: S.rename, icon: 'pencil' }, ...(dodo()
              ? [watchingAction(), noteAction(), ...(mayChangeDodo() ? [{ id: 'archive', label: S.archive, icon: 'archive' as const }] : []), aboutDodo()]
              : [{ id: 'fork', label: S.fork, icon: 'fork' as const }, ...(route.child ? [] : [{ id: isPinned(route.session.sessionId) ? 'unpin' : 'pin', label: isPinned(route.session.sessionId) ? S.unpin : S.pin, icon: 'pin' as const }])]),
              { id: 'files', label: S.files, icon: 'folder' }, ...(dodo() ? [] : [{ id: 'terminal', label: S.terminal, icon: 'terminal' as const }]), { id: 'trajectory', label: S.trajectory, icon: 'route' }, { id: 'details', label: S.details, icon: 'info' }]}
            onChoose={(id) => {
              if (id === 'watching') return nav.push({ name: 'dodo-watching', id: route.session.sessionId })
              if (id === 'notes') return openNotes()
              if (id === 'dodo-about') return introShown.set(true)
              if (id === 'files') return nav.push({ name: 'files', session: route.session, path: '' })
              if (id === 'terminal') return nav.push({ name: 'terminals', session: route.session })
              const chat = { ...route.session, title: titleOf(route.session.sessionId, route.session.title) }
              if (id === 'trajectory' || id === 'details') nav.push(id === 'trajectory' ? { name: 'trajectory', session: chat } : { name: 'details', session: chat })
              else if (id === 'rename') renaming.set(chat)
              else if (id === 'archive') {
                if (mayChangeDodo()) void chatAction('archive', chat).then(refreshDodo).then(() => replace(dodoConversations().find(c => c.sessionId !== chat.sessionId))).catch(dodoError)
              }
              else if (id === 'pin' || id === 'unpin') chatAction(id, chat).catch((e) => { notice.set(readable(e)); setTimeout(() => notice.set(''), 4000) })
              else forkChat(chat).then((forked) => nav.push({ name: 'chat', session: forked }), (e) => { notice.set(readable(e)); setTimeout(() => notice.set(''), 4000) })
            }} />
          <RenameSheet chat={renaming} onClose={() => renaming.set(undefined)} />
          <If when={dodo()}><NoteChangeSheet change={change} onClose={closeChange} onOpen={openNotes} /></If>
        </View>
      </NavPage>
  }
  /** The chat on screen (none on the list or a chat's other pages). */
  const visible = () => { const r = nav.routes().at(-1); return r?.name === 'chat' ? r.session.sessionId : undefined }
  /** A notification or banner tapped: that chat, over the list, whatever page was open. A notification that started
   * the app does not know the chat's title yet: the header stays empty until the chat says it, instead of "New chat". */
  const openChat = (sessionId: string, title: string) => {
    if (visible() === sessionId) return
    nav.popToRoot()
    nav.push({ name: 'chat', session: { sessionId, title: titleOf(sessionId, title), updatedAt: 0, running: false } })
  }
  // A chat that was on screen: its finished jobs are no longer for you to check (marked on leaving too, for what finished while it was open).
  let shown: string | undefined
  effect(() => { const v = visible(); if (shown && shown !== v) markSeen(shown); if (v) markSeen(v); shown = v })
  // A new link may be another computer: back to its chats.
  let lastLink: string | undefined
  effect(() => { const key = settings()?.key; if (lastLink && key !== lastLink) { nav.popToRoot(); untracked(() => computer.reset()) }; lastLink = key })
  return (
    <If when={loaded()}>
      <If when={settings()} else={<If when={nav.routes().at(-1)?.name === 'app-update'} else={<Connect />}>
        <NavStack state={stack()} class="flex-1">{route => route.name === 'app-update' ? page(route) : <NavPage><Connect /></NavPage>}</NavStack>
      </If>}>
        {/* One for each link: a new one replaces the connection, and every stream a screen holds closes with the old. */}
        <Each of={settings() ? [settings()!.key] : []}>{() => (
          <>
            <ProgressFeed />
            <View class="flex-1 flex-row bg-background">
              <View testID={wideLayout() ? 'wide-sidebar' : 'phone-stack'} class={wideLayout() ? 'border-r border-border' : 'flex-1'}
                style={{ width: wideLayout() ? sidebarWidth() : undefined }}>
                <NavStack state={sidebar} class="flex-1">{(route) => page(route, true)}</NavStack>
              </View>
              <View class="flex-1" style={{ display: wideLayout() ? 'flex' : 'none' }}>
                <NavStack state={detail} class="flex-1">{(route) => page(route)}</NavStack>
              </View>
            </View>
            {/* On the sample nothing is news: the notice stays in sight, and no notification is asked for. */}
            <If when={!trying() && control() !== undefined}>
            <Attention visible={visible} open={openChat} asks={asks} news={news}
              io={{ list: () => dsh().rpc('session/list', { _request: {} }).then(summaries), online: () => network() && !readOnly(), watching: (running) => backgroundWatch.set(running), requests: (id) => pending.forSession(id), waiting: () => pending.sessionsWaiting(), errors: turnErrors, ran: started, call: (name, args) => host.call(name, args) }} />
            </If>
            <LinkNotice />
            <ReachSheet />
            <ActionSheetHost />
            <DangerSheetHost />
            <SelectTextHost />
            <If when={!trying() && control() !== undefined}><CompanionUpdateHost /><PluginUpdateHost store={computer} /></If>
          </>
        )}</Each>
      </If>
    </If>
  )
}

mount(App)
