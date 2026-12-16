import { cleanup, computed, effect, host, locale, safeAreaInsets, Scroll, signal, Text, untracked, View, windowSize } from 'nsh'
import { language } from './strings.ts'
import { dsh } from './state.ts'
import { BottomSheet, Grabber, haptic, Icon, LiveDot } from './ui.tsx'
import { enableVoice } from './plugins.ts'
import { diagnostics } from './diagnostics.ts'
import { createVoice, unavailableCode, unreachable, voiceReadiness, type VoiceCatalog, type VoiceIo, type VoicePhase, type VoiceProvider, type VoiceSheet } from './voice.ts'
import { voiceStrings } from './voice-strings.ts'
import { SpeechDownload, requestedSource } from './speech-download.tsx'
import { pluginStrings, reasonOf } from './plugins-strings.ts'

const BARS = 32
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Voice input for a composer (src/voice-design.md). `Button` is the microphone beside Send; while a take is under way
 * `Bar` takes the toolbar's place (Cancel, timer, level, Done); `Status` is a failure's reason and next step under the
 * text field; `Sheet` explains what a tap on the microphone needs first (the computer, the speech model, the
 * microphone permission). onText appends to the CURRENT draft; never wire it to send. Create it per chat: its owner's
 * cleanup cancels late replies. `blocked` names why a tap cannot record now; `io` is only for deterministic component
 * tests. */
export function createVoiceInput(props: { disabled: () => boolean; blocked?: () => 'sample' | 'offline' | undefined; onText: (text: string) => void; io?: Pick<VoiceIo, 'client'> & Partial<Pick<VoiceIo, 'call'>> }) {
  const phase = signal<VoicePhase>('idle'), sheet = signal<VoiceSheet | undefined>(undefined), shown = signal(false)
  const error = signal(''), levels = signal<number[]>(Array(BARS).fill(0)), started = signal(0), limit = signal(60), now = signal(0)
  const insets = safeAreaInsets()
  const lang = () => language() === 'system' ? locale() : language()
  const words = () => voiceStrings(lang())
  const client = () => (props.io?.client ?? dsh)()
  // voice.record answers when the take ends, so it must not get host.call's 30-second budget (nsh/host).
  const call = props.io?.call ?? (<T,>(name: string, args: Record<string, unknown>) => host.call<T>(name, args, name === 'voice.record' ? { timeout: 0 } : undefined))
  const open = (s: VoiceSheet | undefined) => { if (s) { sheet.set(s); shown.set(true) } else shown.set(false) }
  // What the computer said last about speech, from every catalog read and speech/follow item. When it cannot transcribe
  // until someone acts there (sign-in) or for a reason it named, the microphone dims and a tap still explains why.
  const computer = signal<ReturnType<typeof voiceReadiness>['state'] | undefined>(undefined)
  const seen = (c: VoiceCatalog) => { computer.set(voiceReadiness(c).state) }
  const offOnComputer = computed(() => { const s = computer(); return s === 'signin' || s === 'unavailable' ? s : undefined })
  const voice = createVoice({ client, call,
    phase: p => { phase.set(p); if (p === 'idle') levels.set(Array(BARS).fill(0)) },
    live: (at, seconds) => { started.set(at); now.set(at); limit.set(seconds); haptic('press') },
    level: l => levels.set([...levels().slice(1), l]),
    sheet: open,
    catalog: seen,
    onText: text => { if (!props.disabled()) props.onText(text) },
    onError: code => { const w = words() as Record<string, string>; error.set(w[code.replace('voice/', '')] ?? w.failed) },
  })
  const tick = setInterval(() => { if (phase() === 'recording') now.set(Date.now()) }, 250)
  effect(() => { if (props.disabled() || props.blocked?.()) voice.cancel() })
  cleanup(() => { clearInterval(tick); voice.cancel() })
  try { cleanup(host.on('app.state', (v) => { if ((v as { active?: boolean })?.active === false) voice.cancel() })) } catch {}
  try { cleanup(host.on('voice.level', voice.level)) } catch {}
  const begin = (primed = false) => {
    error.set('')
    prepareError.set('')
    const why = props.blocked?.()
    if (why) { open({ kind: why }); return }
    void voice.start({ primed })
  }

  // While the computer prepares the model or waits for a sign-in, the sheet follows it (speech/follow) and turns into
  // Record once it is ready.
  const preparing = computed(() => { const k = sheet()?.kind; return shown() && (k === 'download' || k === 'preparing' || k === 'signin' || k === 'unavailable') })
  effect(() => {
    if (!preparing()) return
    const c = untracked(client)
    if (!c.stream) return
    const stop = c.stream('speech/follow', {}, (value) => {
      seen(value as VoiceCatalog)
      const r = voiceReadiness(value as VoiceCatalog)
      if (!shown() || !('provider' in r)) return
      const kind = sheet()?.kind
      if (r.state === 'ready') sheet.set({ kind: 'ready', provider: r.provider })
      else if (r.state === 'signin' || r.state === 'unavailable') sheet.set({ kind: r.state, provider: r.provider })
      else if (kind === 'preparing' || r.state === 'preparing') sheet.set({ kind: r.state, provider: r.provider })
      else sheet.set({ kind: 'download', provider: r.provider })
    }, () => {})
    cleanup(stop)
  })
  // Voice input is off on the computer: the phone turns DSH's voice bundle on itself (plugins.ts), then goes on to the
  // model. '' asks; 'busy' while the computer works; then 'restart', 'nobundle' or 'failed:<DSH's code>'.
  const enabling = signal('')
  effect(() => { if (sheet()?.kind !== 'missing' || !shown()) untracked(() => { if (enabling() !== 'busy') enabling.set('') }) })
  const turnOn = async () => {
    enabling.set('busy'); haptic('tick')
    try {
      const r = await enableVoice(client())
      if (r.kind === 'applied') { enabling.set(''); haptic('confirm'); begin() }
      else enabling.set(r.kind === 'restart' ? 'restart' : r.kind === 'missing' ? 'nobundle' : `failed:${r.code}`)
    } catch (e) { enabling.set(`failed:${(e as { code?: string })?.code || 'network'}`) }
    // DSH's reason code goes to diagnostics; the sheet says what to do next.
    const e = enabling()
    if (e.startsWith('failed:')) diagnostics.record('interaction', 'computer.change_failed', { target: 'voice', code: e.slice(7) })
  }
  // Check again after a sign-in or an unavailable state reads the catalog only: Record once the computer is ready, never
  // the microphone without that tap.
  const recheck = async () => {
    const was = sheet()
    let catalog: VoiceCatalog
    try { catalog = await client().rpc<VoiceCatalog>('speech/catalog', {}) }
    catch (e) { if (shown() && sheet() === was) open({ kind: unreachable(e) }); return }
    // A reply the sheet has moved on from (closed, or a newer speech/follow item) is older than what it shows.
    if (!shown() || sheet() !== was) return
    seen(catalog)
    const r = voiceReadiness(catalog)
    open('provider' in r ? { kind: r.state, provider: r.provider } : { kind: r.state })
  }
  const prepareError = signal('')
  const prepare = async (provider: VoiceProvider, args: Record<string, unknown>) => {
    prepareError.set('')
    const pending = { kind: 'preparing' as const, provider: { ...provider, preparation: { phase: 'checking' } } }
    sheet.set(pending)
    try { await client().rpc('speech/prepare', args) }
    catch { if (shown() && sheet() === pending) { prepareError.set(words().prepareFailed); sheet.set({ kind: 'download', provider }) } }
  }
  const sheetProvider = () => (sheet() as { provider: VoiceProvider }).provider

  const primary = (id: string, label: string, press: () => void) => (
    <View role="button" testID={id} accessibilityLabel={label} onPress={press}
      class="h-[50px] rounded-[14px] bg-primary items-center justify-center active:opacity-80">
      <Text class="text-primary-foreground text-[16px] font-medium">{label}</Text>
    </View>
  )
  const secondary = (id: string, label: string, press: () => void) => (
    <View role="button" testID={id} accessibilityLabel={label} onPress={press}
      class="h-[50px] rounded-[14px] items-center justify-center active:bg-secondary">
      <Text class="text-foreground text-[16px]">{label}</Text>
    </View>
  )
  const close = () => open(undefined)
  const progress = (p: VoiceProvider) => {
    const s = p.preparation
    const step = s.steps?.find(x => x.status === 'running')?.kind
    const w = words()
    const label = step === 'model' ? w.stepModel : step === 'vad' ? w.stepVad : step === 'verify' ? w.stepVerify : step === 'load' ? w.stepLoad : w.stepCheck
    const bytes = s.completedBytes !== undefined ? ` ${(s.completedBytes / 1e6).toFixed(0)}${s.totalBytes ? ` / ${(s.totalBytes / 1e6).toFixed(0)}` : ''} MB` : ''
    return { label: label + bytes, fraction: s.totalBytes ? Math.min(1, (s.completedBytes ?? 0) / s.totalBytes) : undefined }
  }
  const content = () => {
    const s = sheet(), w = words()
    if (!s) return { icon: 'mic' as const, title: '', body: '' }
    switch (s.kind) {
      case 'sample': return { icon: 'mic' as const, title: w.sampleTitle, body: w.sampleBody }
      case 'offline': return { icon: 'info' as const, title: w.offlineTitle, body: w.offlineBody }
      case 'missing': {
        const e = enabling()
        const body = e === 'restart' ? w.turnOnRestart : e === 'nobundle' ? w.noBundle : e === 'failed:network' || e === 'failed:timeout' ? w.offlineBody : e.startsWith('failed:') ? reasonOf(pluginStrings(lang()), e.slice(7)) ?? w.turnOnFailed : w.missingBody
        return { icon: 'sliders' as const, title: w.missingTitle, body }
      }
      case 'cloud': return { icon: 'sliders' as const, title: w.cloudTitle, body: w.cloudBody }
      case 'primer': return { icon: 'mic' as const, title: w.primerTitle, body: w.primerBody }
      case 'denied': return { icon: 'mic' as const, title: w.deniedTitle, body: w.deniedBody }
      case 'download': return { icon: 'mic' as const, title: w.downloadTitle, body: w.downloadBody }
      case 'preparing': return { icon: 'clock' as const, title: w.preparingTitle, body: w.preparingBody }
      case 'ready': return { icon: 'check' as const, title: w.readyTitle, body: w.readyBody }
      case 'signin': return { icon: 'info' as const, title: w.signInTitle, body: w.signInBody }
      case 'unavailable': return { icon: 'info' as const, title: w.unavailableTitle, body: w.unavailableBody.replace('{code}', unavailableCode(s.provider.preparation)) }
    }
  }
  const actions = () => {
    const s = sheet(), w = words()
    if (!s) return null
    switch (s.kind) {
      case 'sample': return primary('voice-sheet-ok', w.ok, close)
      case 'missing': {
        const e = enabling()
        if (e === 'busy') return secondary('voice-sheet-close', w.close, close)
        if (e === 'restart' || e === 'nobundle') return [primary('voice-sheet-check', w.checkAgain, () => { enabling.set(''); begin() }), secondary('voice-sheet-later', w.notNow, close)]
        return [primary('voice-sheet-turn-on', w.turnOn, () => void turnOn()), secondary('voice-sheet-later', w.notNow, close)]
      }
      case 'offline': case 'cloud':
        return [primary('voice-sheet-check', w.checkAgain, () => { close(); begin() }), secondary('voice-sheet-later', w.notNow, close)]
      case 'primer': return [primary('voice-sheet-continue', w.continue, () => { close(); begin(true) }), secondary('voice-sheet-later', w.notNow, close)]
      case 'denied': return [primary('voice-sheet-settings', w.openSettings, () => { close(); void call('voice.settings', {}).catch(() => {}) }), secondary('voice-sheet-later', w.notNow, close)]
      case 'download': return secondary('voice-sheet-later', w.notNow, close)
      case 'preparing': return secondary('voice-sheet-close', w.close, close)
      case 'signin': case 'unavailable': return [primary('voice-sheet-check', w.checkAgain, () => void recheck()), secondary('voice-sheet-later', w.notNow, close)]
      case 'ready': return [primary('voice-sheet-record', w.record, () => { close(); begin() }), secondary('voice-sheet-later', w.notNow, close)]
    }
  }

  return {
    active: () => phase() !== 'idle',
    level: voice.level,
    Button: () => (
      <View role="button" testID="voice-start" accessibilityLabel={offOnComputer() ? `${words().start}, ${offOnComputer() === 'signin' ? words().signInTitle : words().unavailableTitle}` : words().start} accessibilityState={{ disabled: props.disabled() }} hitSlop={6}
        onPress={() => { if (!props.disabled()) begin() }}
        class={`w-[36px] h-[36px] rounded-full items-center justify-center active:bg-secondary ${props.disabled() || offOnComputer() ? 'opacity-40' : ''}`}>
        <Icon name="mic" size={20} class="tint-muted-foreground" />
      </View>
    ),
    /** The toolbar while a take is under way: Cancel, what is happening (timer and level while recording), Done. */
    Bar: () => (
      <View testID="voice-bar" class="flex-1 flex-row items-center gap-[8px]">
        <View role="button" testID="voice-cancel" accessibilityLabel={words().cancel} onPress={() => { error.set(''); voice.cancel() }} hitSlop={6}
          class="w-[36px] h-[36px] rounded-full items-center justify-center active:bg-secondary">
          <Icon name="x" size={20} class="tint-muted-foreground" />
        </View>
        <If when={phase() === 'recording'} else={
          <Text testID="voice-status" class="flex-1 text-[14px] text-muted-foreground line-clamp-1">
            {phase() === 'checking' ? words().checking : phase() === 'requesting' ? words().requesting : words().transcribing}
          </Text>}>
          <View class="w-[8px] h-[8px] rounded-full bg-destructive" />
          <Text testID="voice-timer" accessibilityLabel={words().recording} class="text-[14px] text-foreground">
            {`${clock(Math.min(limit(), (now() - started()) / 1000))} / ${clock(limit())}`}
          </Text>
          <View testID="voice-level" class="flex-1 h-[28px] flex-row items-center justify-end gap-[2px] overflow-hidden">
            {levels().map(l => <View class="w-[3px] rounded-full bg-muted-foreground" style={{ height: 3 + Math.round(l * 22) }} />)}
          </View>
        </If>
        {/* While the computer transcribes, Done stays where it was, dimmed: the tap was taken and the take is on its way. */}
        <If when={phase() === 'recording' || phase() === 'requesting'} else={
          <View testID="voice-busy" class="ml-[6px] w-[32px] h-[32px] rounded-full bg-primary items-center justify-center opacity-40">
            <Icon name="check" size={18} class="tint-primary-foreground" />
          </View>}>
          <View role="button" testID="voice-stop" accessibilityLabel={words().stop} onPress={() => { haptic('confirm'); void voice.stop() }} hitSlop={6}
            class="ml-[6px] w-[32px] h-[32px] rounded-full bg-primary items-center justify-center active:opacity-80">
            <Icon name="check" size={18} class="tint-primary-foreground" />
          </View>
        </If>
      </View>
    ),
    Status: () => (
      <If when={error() && phase() === 'idle'}>
        <View testID="voice-error" class="flex-row items-start gap-[8px] mx-[10px] mb-[4px] px-[10px] py-[8px] rounded-[10px] bg-secondary">
          <Text class="flex-1 text-[13px] leading-[18px] text-foreground">{error()}</Text>
          <View role="button" testID="voice-error-dismiss" accessibilityLabel={words().dismiss} onPress={() => error.set('')} hitSlop={8}>
            <Icon name="x" size={16} class="tint-muted-foreground" />
          </View>
        </View>
      </If>
    ),
    Sheet: () => (
      <BottomSheet open={shown()} onOpenChange={(e) => { if (!e.open) close() }}>
        <View testID={`voice-sheet-${sheet()?.kind === 'download' ? 'model' : sheet()?.kind ?? 'none'}`} class="pt-[10px] px-5 gap-[14px]" style={{ paddingBottom: insets().bottom + 12 }}>
          <Grabber />
          <View class="w-[48px] h-[48px] rounded-full bg-secondary items-center justify-center"><Icon name={content().icon} size={20} class="tint-foreground" /></View>
          <View class="gap-[6px]">
            <Text class="text-foreground text-[19px] leading-[25px] font-semibold">{content().title}</Text>
            <Text class="text-muted-foreground text-[15px] leading-[22px]">{content().body}</Text>
          </View>
          <If when={sheet()?.kind === 'download'}><Scroll style={{ maxHeight: Math.round(windowSize().height * 0.48) }}>
            <If when={prepareError() && sheetProvider().preparation.phase !== 'failed'}><Text class="text-destructive text-[13px]">{prepareError()}</Text></If>
            <SpeechDownload sheet client={client} provider={sheetProvider} disabled={props.disabled} prepare={args => void prepare(sheetProvider(), args)} />
          </Scroll></If>
          <If when={(sheet()?.kind === 'preparing' || sheet()?.kind === 'ready') && requestedSource(client(), sheetProvider())}>
            <Text class="text-muted-foreground text-[13px]">{requestedSource(client(), sheetProvider())}</Text>
          </If>
          <If when={sheet()?.kind === 'missing' && enabling() === 'busy'}>
            <View testID="voice-sheet-enabling" class="flex-row items-center gap-[10px]"><LiveDot size={8} /><Text class="text-foreground text-[14px]">{words().turningOn}</Text></View>
          </If>
          <If when={sheet()?.kind === 'preparing'}>
            <View class="gap-[8px]">
              <Text testID="voice-sheet-step" class="text-foreground text-[14px]">{progress((sheet() as { provider: VoiceProvider }).provider).label}</Text>
              <View class="h-[6px] rounded-full bg-secondary overflow-hidden">
                <View class="h-full rounded-full bg-primary" style={{ width: `${Math.round((progress((sheet() as { provider: VoiceProvider }).provider).fraction ?? 0.08) * 100)}%` }} />
              </View>
            </View>
          </If>
          <View class="gap-[4px] pt-[4px]">{actions()}</View>
        </View>
      </BottomSheet>
    ),
  }
}
