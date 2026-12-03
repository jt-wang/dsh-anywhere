// DSH on the phone: the same chats as DSH Desktop, read and driven through DSH's own protocol.
import { effect, host, Keyboard, locale, mount, openUrl, safeAreaInsets, signal, Text, untracked, View } from 'nsh'
import { createNavStack, NavPage, NavStack } from 'nsh/base'
import { asks, backgroundWatch, boot, connection, dsh, linkError, linking, loaded, network, news, pairWith, pending, PRIVACY_URL, refreshLists, scan, settings, started, trying, tryIt, turnErrors, unlink } from './src/state.ts'
import { PairEmoji, PastePairingCode } from './src/pairing.tsx'
import { Attention } from './src/notify.tsx'
import { summaries } from './src/workspaces.ts'
import { SessionsScreen, type Summary } from './src/sessions.tsx'
import { ChatScreen, type ChildOf } from './src/chat.tsx'
import { SchedulesScreen } from './src/schedules.tsx'
import { SettingsPage } from './src/settings.tsx'
import { DiagnosticsSettings } from './src/diagnostics-settings.tsx'
import { HomeTabs, markSeen, progressAvailable, ProgressFeed, ProgressScreen, ProjectPage } from './src/progress.tsx'
import { loadPrefs } from './src/prefs.ts'
import { chatAction, forkChat, RenameSheet } from './src/manage.tsx'
import { isPinned, setTitles, titleOf } from './src/chat-store.ts'
import { language, readable, S } from './src/strings.ts'
import { ComputerPage, ComputerSettingsPage, pageTitle, type ComputerPageId } from './src/computer-settings.tsx'
import { createComputerStore } from './src/computer-settings.ts'
import { computerStrings } from './src/computer-settings-strings.ts'
import { DangerSheetHost } from './src/danger.tsx'
import { ActionSheetHost, HeaderMenu, IconButton, menuButton } from './src/ui.tsx'
import { SelectTextHost } from './src/copy.tsx'
import { TrajectoryPage } from './src/trajectory.tsx'
import { DetailsPage } from './src/details.tsx'
import { sidebarWidth, wideLayout } from './src/layout.ts'
import { ActivityButton, activityButtonShown, createActivity } from './src/activity.tsx'
import { ConnectionDot, connectionDotShown, ReachSheet } from './src/status.tsx'
import { FilesPage } from './src/files.tsx'
import { TerminalPage, TerminalsPage, type TerminalTarget } from './src/shell.tsx'
import { diagnostics, loadDiagnostics } from './src/diagnostics.ts'
import { appActive } from './src/state.ts'
import type { FileEntry } from './src/files.ts'
import './assets/fonts/Geist-Regular.ttf'
import './assets/fonts/Geist-Medium.ttf'
import './assets/fonts/Geist-SemiBold.ttf'
import './assets/fonts/GeistMono-Regular.ttf'

type Route = { name: 'sessions' } | { name: 'project'; id: string; title: string } | { name: 'schedules' } | { name: 'settings' } | { name: 'diagnostics' } | { name: 'computer' } | { name: 'computer-page'; id: ComputerPageId } | { name: 'chat'; session: Summary; child?: ChildOf; at?: string } | { name: 'trajectory'; session: Summary } | { name: 'details'; session: Summary }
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
    ? <NavPage title={S.settings} headerClass={HEADER} class="bg-background"><SettingsPage onDiagnostics={() => nav.push({ name: 'diagnostics' })} onComputer={() => nav.push({ name: 'computer' })} /></NavPage>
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
          <IconButton name="compose" label={S.newChat} testID="new-chat" onPress={() => { diagnostics.record('interaction', 'ui.action', { action: 'new_chat' }); tab.set('chats'); newChat.set(true) }} />
          <IconButton name="more" label={S.more} testID="more" {...more.props} onPress={(e) => { if (tracing) note('press'); diagnostics.record('interaction', 'ui.action', { action: 'menu' }); more.props.onPress(e) }} />
        </View></If>}>
        <If when={inSidebar} else={
          <View class="flex-1 items-center justify-center gap-3 px-6">
            <Text class="text-foreground text-[19px] font-medium">{S.chats}</Text>
            <View role="button" testID="wide-new-chat" onPress={() => { diagnostics.record('interaction', 'ui.action', { action: 'new_chat' }); tab.set('chats'); newChat.set(true) }} class="min-h-[48px] px-5 rounded-full bg-secondary items-center justify-center active:opacity-70"><Text class="text-foreground text-[15px] font-medium">{S.newChat}</Text></View>
          </View>
        }>
        <View class="flex-1">
          <If when={trying()}><TryBanner /></If>
          <View class="flex-1" style={{ display: tab() === 'chats' ? 'flex' : 'none' }}>
            <SessionsScreen onOpen={openSession} selected={visible} newChat={newChat} onNewChatClosed={() => newChat.set(false)} />
          </View>
          <If when={tab() === 'progress'}><ProgressScreen onProject={(p) => nav.push({ name: 'project', id: p.id, title: p.title })} onOpen={openJob} /></If>
          <HeaderMenu open={menu} onPressOutside={tracing ? (e) => { note('outside'); more.outside(e) } : more.outside} onClose={() => menu.set(false)} actions={[{ id: 'schedules', label: S.schedules, icon: 'clock' }, { id: 'settings', label: S.settings, icon: 'sliders' }]}
            onChoose={(id) => { if (id === 'schedules') nav.push({ name: 'schedules' }); else if (id === 'settings') { diagnostics.record('interaction', 'ui.action', { action: 'settings' }); nav.push({ name: 'settings' }) } }} />
          {tracing ? <Text testID="menu-trace" class="absolute bottom-0 left-0 w-[1px] h-[1px] text-[1px]" style={{ pointerEvents: 'none' }}>{trace()}</Text> : null}
        </View>
        </If>
      </NavPage>
    : route.name === 'trajectory' ? <NavPage title={S.trajectory} headerClass={HEADER} class="bg-background"><TrajectoryPage sessionId={route.session.sessionId} /></NavPage>
    : route.name === 'details' ? <NavPage title={S.details} headerClass={HEADER} class="bg-background"><DetailsPage sessionId={route.session.sessionId} /></NavPage>
    : chatPage(route)
  const chatPage = (route: Route & { name: 'chat' }) => {
    const activity = route.child ? undefined : createActivity()
    const chatMore = menuButton(chatMenu)
    return <NavPage title={titleOf(route.session.sessionId, route.session.title)} headerClass={HEADER} class="bg-background"
        headerRight={route.child ? <ConnectionDot /> : <View class="flex-row items-center">
          <ConnectionDot />
          <ActivityButton activity={activity!} />
          <IconButton name="more" label={S.more} testID="chat-more" class={connectionDotShown() || activityButtonShown(activity!) ? 'ios:ml-[12px]' : undefined} {...chatMore.props} />
        </View>}>
        <View class="flex-1">
          <ChatScreen sessionId={route.session.sessionId} onComputer={() => nav.push({ name: 'computer' })} isCurrent={() => nav.routes().at(-1) === route} child={route.child} {...(route.at ? { at: route.at } : {})} activity={activity} where={route.session.project && route.session.cwd ? { title: route.session.project, path: route.session.cwd } : undefined} onTitle={(t) => { if (!route.child) setTitles({ [route.session.sessionId]: t }) }}
            onOpenChild={(c) => nav.push({ name: 'chat', session: { ...route.session, sessionId: c.id, title: c.name, running: c.running }, child: { parentSessionId: route.session.sessionId, subagent: c } })} />
          <If when={notice()}><Text testID="chat-notice" class="absolute top-2 left-4 right-4 rounded-[10px] bg-popover border border-border px-3 py-2 text-foreground text-[13px] shadow-md">{notice()}</Text></If>
          <HeaderMenu open={chatMenu} onPressOutside={chatMore.outside} onClose={() => chatMenu.set(false)}
            actions={[{ id: 'rename', label: S.rename, icon: 'pencil' }, { id: 'fork', label: S.fork, icon: 'fork' }, ...(route.child ? [] : [{ id: isPinned(route.session.sessionId) ? 'unpin' : 'pin', label: isPinned(route.session.sessionId) ? S.unpin : S.pin, icon: 'pin' as const }]), { id: 'files', label: S.files, icon: 'folder' }, { id: 'terminal', label: S.terminal, icon: 'terminal' }, { id: 'trajectory', label: S.trajectory, icon: 'route' }, { id: 'details', label: S.details, icon: 'info' }]}
            onChoose={(id) => {
              if (id === 'files') return nav.push({ name: 'files', session: route.session, path: '' })
              if (id === 'terminal') return nav.push({ name: 'terminals', session: route.session })
              const chat = { ...route.session, title: titleOf(route.session.sessionId, route.session.title) }
              if (id === 'trajectory' || id === 'details') nav.push(id === 'trajectory' ? { name: 'trajectory', session: chat } : { name: 'details', session: chat })
              else if (id === 'rename') renaming.set(chat)
              else if (id === 'pin' || id === 'unpin') chatAction(id, chat).catch((e) => { notice.set(readable(e)); setTimeout(() => notice.set(''), 4000) })
              else forkChat(chat).then((forked) => nav.push({ name: 'chat', session: forked }), (e) => { notice.set(readable(e)); setTimeout(() => notice.set(''), 4000) })
            }} />
          <RenameSheet chat={renaming} onClose={() => renaming.set(undefined)} />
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
      <If when={settings()} else={<Connect />}>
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
            <If when={!trying()}>
            <Attention visible={visible} open={openChat} asks={asks} news={news}
              io={{ list: () => dsh().rpc('session/list', { _request: {} }).then(summaries), online: network, watching: (running) => backgroundWatch.set(running), requests: (id) => pending.forSession(id), waiting: () => pending.sessionsWaiting(), errors: turnErrors, ran: started, call: (name, args) => host.call(name, args) }} />
            </If>
            <LinkNotice />
            <ReachSheet />
            <ActionSheetHost />
            <DangerSheetHost />
            <SelectTextHost />
          </>
        )}</Each>
      </If>
    </If>
  )
}

mount(App)
