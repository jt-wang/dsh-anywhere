import { cleanup, computed, effect, reduceMotion, safeAreaInsets, signal, Text, untracked, View } from 'nsh'
import { copyText } from './copy.tsx'
import { installCommand, manual, runUpdate, type Info, type Pin, type UpdateState } from './companion-update.ts'
import { updateWords as words } from './companion-update-strings.ts'
import { REQUIRED_COMPANION } from './required-companion.ts'
import { connection, dsh, news, refreshLists, settings, started, trying } from './state.ts'
import { autoUpdate, enableAuto, rememberUpdateReminder, updateReminder } from './prefs.ts'
import { newer } from './updates.ts'
import { S } from './strings.ts'
import { chooseAction, IconButton } from './ui.tsx'

export interface UpdateOptions { pin?: Pin; pollMs?: number; timeoutMs?: number }
export { enableAuto }
const attempted = new Set<string>()
const createFlow = () => ({ state: signal<UpdateState & { from?: string; to?: string }>({ kind: 'idle' }), toast: signal(''), busy: signal(false) })
const flows = new WeakMap<ReturnType<typeof dsh>, ReturnType<typeof createFlow>>()
function flowFor(client: ReturnType<typeof dsh>) {
  let flow = flows.get(client)
  if (!flow) { flow = createFlow(); flows.set(client, flow) }
  return flow
}
export const updateRevision = signal(0)
export const companionUpdateBusy = (client: ReturnType<typeof dsh>) => flowFor(client).busy()
const isUpdating = (kind?: UpdateState['kind']) => kind === 'checking' || kind === 'installing' || kind === 'reconnecting'
export function needsUpdate(pin = REQUIRED_COMPANION) {
  const client = settings() ? dsh() : undefined, info = client?.computerInfo(), from = info?.companionVersion ?? '', to = pin.version
  const last = client && flowFor(client).state(), blocked = info && manual(info, pin)
  const reason = last?.from === from && last.to === to && last.kind !== 'idle' ? last : blocked ? { kind: blocked } as UpdateState : undefined
  return { needed: newer(to, from), updating: last?.to === to && isUpdating(last.kind), from, to, reason, autoEnabled: autoUpdate() }
}
const online = () => connection() === 'online'
type StartOptions = UpdateOptions & { info?: Info; registryVersion?: string; active?: () => boolean }
async function start(o: StartOptions, automatic = false) {
  if (!settings()) return
  const client = dsh(), flow = flowFor(client), info = o.info ?? client.computerInfo(), pin = o.pin ?? REQUIRED_COMPANION, to = o.registryVersion ?? pin.version
  if (!info || flow.busy()) return
  const current = () => !!settings() && dsh() === client
  flow.busy.set(true)
  try {
    await runUpdate(client, info, { ...o, pin, online, active: () => current() && o.active?.() !== false,
      confirm: async i => automatic || (await chooseAction({ title: words().title.replace('{v}', to), message: `${words().disconnect} ${(i.selfUpdate && !o.registryVersion ? words().backup : words().legacy).replace('{v}', i.companionVersion)}`, actions: [{ id: 'yes', label: words().update }, { id: 'no', label: S.cancel }] })) === 'yes',
      show: s => {
        flow.state.set({ ...s, from: info.companionVersion, to })
        if (!current()) return
        if (s.kind === 'restart') void chooseAction({ title: 'DSH Anywhere', message: words().restart, actions: [{ id: 'close', label: S.close }] })
        // The toast only for this update, checked against the pin; the target running already reloads the card too.
        if (s.kind === 'updated') { updateRevision.update(n => n + 1); if (automatic) flow.toast.set(to) }
        if (s.kind === 'kept' && s.version === to) updateRevision.update(n => n + 1)
      } })
  } finally { flow.busy.set(false) }
}
export const startUpdate = (options: StartOptions = {}) => start(options)

/** Mounted over the linked phone's navigation, independent of which screen is open. */
export function CompanionUpdateHost(props: UpdateOptions) {
  const client = dsh(), flow = flowFor(client), pin = props.pin ?? REQUIRED_COMPANION, insets = safeAreaInsets()
  const candidate = computed(() => {
    const s = needsUpdate(pin)
    return s.needed && !s.reason && s.autoEnabled && online() ? s.from : ''
  })
  effect(() => {
    const from = candidate(), at = news(), linkRevision = refreshLists()
    if (!from || attempted.has(from) || Array.from(started.values()).includes('running')) return
    let cancelled = false
    cleanup(() => { cancelled = true })
    // Use the unfiltered list, including running subagents. A status event during the read invalidates it.
    client.rpc<{ items: { running: boolean }[] }>('session/list', { _request: {} }).then(async list => {
      const allowed = () => !!settings() && dsh() === client && autoUpdate() && news() === at && refreshLists() === linkRevision && online()
      if (cancelled || flow.busy() || !allowed() || !Array.isArray(list.items) || !list.items.every(c => c.running === false)) return
      attempted.add(from)
      await start({ ...props, active: allowed }, true)
      if (flow.state().kind === 'idle') { attempted.delete(from); refreshLists.update(n => n + 1) }
    }, () => {})
  })
  effect(() => {
    if (!flow.toast()) return
    const timer = setTimeout(() => flow.toast.set(''), 4000)
    cleanup(() => clearTimeout(timer))
  })
  return <If when={flow.toast()}><View class="absolute left-4 right-4 rounded-[12px] bg-secondary px-4 py-3" style={{ top: insets().top + 52, zIndex: 1 }}><Text testID="companion-update-toast" android={{ accessibilityLiveRegion: 'polite' }} class="text-foreground text-[14px] android:leading-[20px]">{words().toast.replace('{v}', flow.toast())}</Text></View></If>
}

export function CompanionUpdateBanner(props: UpdateOptions) {
  const pin = props.pin ?? REQUIRED_COMPANION
  const status = computed(() => needsUpdate(pin))
  const info = () => settings() ? dsh().computerInfo() : undefined
  const reminder = () => {
    const prefs = updateReminder(), s = status()
    return !trying() && prefs !== undefined && s.needed && !s.updating && prefs.dismissedVersion !== s.to
  }
  const offerAuto = signal(false), commandOpened = signal(false)
  effect(() => {
    if (!reminder()) { offerAuto.set(false); commandOpened.set(false); return }
    if (!updateReminder()?.shown) {
      offerAuto.set(!status().autoEnabled)
      untracked(() => rememberUpdateReminder())
    }
  })
  const command = () => { const i = info(); return !!i && !!manual(i, pin) && !status().updating }
  return <If when={reminder() || status().updating}>
    <View testID="companion-update-banner" class="mx-3 my-1 gap-1 rounded-[12px] border border-border bg-card px-[10px] py-[10px]">
      <If when={reminder()}>
        <View class="flex-row items-center gap-2">
          <Text class="flex-1 text-foreground text-[15px] leading-[21px] font-medium">{words().reminder}</Text>
          <IconButton name="x" label={words().dismiss} size={16} iconClass="tint-muted-foreground" onPress={() => rememberUpdateReminder(status().to)} />
        </View>
      </If>
      <If when={command() && !commandOpened()} else={<CompanionUpdate {...props} info={info()!} />}>
        <UpdateButton label={words().update} press={() => commandOpened.set(true)} />
      </If>
      <If when={reminder() && offerAuto() && !status().autoEnabled}>
        <View role="button" accessibilityLabel={words().autoOffer} onPress={() => { offerAuto.set(false); enableAuto() }} class="self-start min-h-[44px] justify-center active:opacity-70">
          <Text class="text-muted-foreground text-[14px] leading-[20px]">{words().autoOffer}</Text>
        </View>
      </If>
    </View>
  </If>
}

export function CompanionUpdate(props: StartOptions & { info: Info }) {
  const client = dsh(), pin = props.pin ?? REQUIRED_COMPANION, flow = flowFor(client)
  let mounted = true
  cleanup(() => { mounted = false })
  const target = () => props.registryVersion ?? pin.version
  const kind = () => {
    const last = flow.state()
    return last.to === target() && last.kind !== 'idle' && (isUpdating(last.kind) || last.from === props.info.companionVersion) ? last.kind : manual(props.info, pin, props.registryVersion) ?? (!online() ? 'offline' : 'idle')
  }
  const progress = () => isUpdating(kind())
  // notBack, verify and verifyOpen name the version that ran before the update: the command puts it back.
  const command = () => ['readOnly','command','notBack','override','verify','verifyOpen'].includes(kind()) ? installCommand(['notBack','verify','verifyOpen'].includes(kind()) ? flow.state().version ?? '' : target()) : ''
  const message = () => { const k = kind(); return k === 'idle' ? '' : words()[k].replace('{v}', flow.state().version ?? target()) }
  const button = () => kind() === 'idle' ? words().update : progress() || ['updated','restart','command','readOnly','override','verify','verifyOpen','mismatch','notBack','unknown'].includes(kind()) ? '' : S.retry
  return <View class="gap-1">
    <If when={message()}><View class="flex-row items-center gap-2">
      <If when={progress()}><View class={`w-[12px] h-[12px] rounded-full border border-muted-foreground ${reduceMotion() ? '' : 'animate-spin'}`} style={{ borderTopColor: 'transparent' }} /></If>
      <Text testID="self-note" android={{ accessibilityLiveRegion: 'polite' }} class="flex-1 text-foreground text-[14px] leading-[20px]">{message()}</Text>
    </View></If>
    <If when={flow.state().restored}><Text class="text-muted-foreground text-[13px]">{words().restored}</Text></If>
    <If when={kind() === 'refused'}><Text class="text-muted-foreground text-[13px]">{flow.state().code}</Text></If>
    <If when={command()}><Text testID="computer-self-update-on-computer" class="text-foreground text-[14px]">{command()}</Text><UpdateButton label={words().copy} press={() => void copyText(command())} /></If>
    <If when={button()}><UpdateButton id="computer-self-update" label={button()} press={() => void startUpdate({ ...props, active: () => mounted })} /></If>
  </View>
}
function UpdateButton(props: { id?: string; label: string; press: () => void }) {
  return <View role="button" testID={props.id} accessibilityLabel={props.label} onPress={props.press} class="self-start px-4 min-h-[44px] rounded-[10px] bg-secondary justify-center active:opacity-70"><Text class="text-foreground text-[15px] font-medium">{props.label}</Text></View>
}
