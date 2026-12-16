import { cleanup, locale, signal, Text, View } from 'nsh'
import { Dsh } from './dsh.ts'
import { language } from './strings.ts'
import { DSH_LANGUAGES } from './computer-settings-strings.ts'
import { desktopSettingsStrings } from './desktop-settings-strings.ts'
import { voiceStrings } from './voice-strings.ts'
import { Reading, SettingsFailure, statusWords } from './settings-status.tsx'
import { readFailure, type ReadFailure } from './read-failure.ts'
import { providerState, unavailableCode, type VoiceCatalog, type VoiceProvider } from './voice.ts'
import { SpeechDownload, requestedSource } from './speech-download.tsx'
import { SettingsAction, SettingsGroup, SettingsRow, SettingsValue } from './settings-rows.tsx'
import { chooseAction } from './ui.tsx'

export interface SpeechCatalog extends Omit<VoiceCatalog, 'providers'> {
  providers: (VoiceProvider & { name: string })[]
}
const words = () => desktopSettingsStrings(language() === 'system' ? locale() : language())
const languageName = (code: string) => code === 'auto' ? statusWords().automatic : DSH_LANGUAGES[code] ?? code
/** Sign-in and any state this app does not know are said as they are, without Cancel: nothing is being prepared. */
function phaseText(p: SpeechCatalog['providers'][number]['preparation']) {
  const v = voiceStrings(language() === 'system' ? locale() : language())
  switch (providerState(p)) {
    case 'ready': return statusWords().speechReady
    case 'download': return statusWords().unprepared
    case 'preparing': return p.phase === 'downloading' ? statusWords().downloading + (p.completedBytes === undefined ? '' : ` ${(p.completedBytes / 1e6).toFixed(1)} / ${p.totalBytes === undefined ? '?' : (p.totalBytes / 1e6).toFixed(1)} MB`) : words().preparing
    case 'signin': return statusWords().signin
    case 'unavailable': return v.unavailablePhase.replace('{code}', unavailableCode(p))
  }
}

/** Host owns model preparation beyond this component's lifetime. Closing only stops observation. */
export function SpeechSettings(props: { client: () => Pick<Dsh, 'rpc' | 'stream' | 'companion'>; control?: () => boolean; readBundles?: () => void }) {
  const state = signal<SpeechCatalog | ReadFailure | undefined>(undefined), error = signal(''), busy = signal(false)
  const catalog = () => { const c = state(); return typeof c === 'object' ? c : undefined }
  const control = () => props.control?.() !== false
  const disabled = () => busy() || !control()
  const providers = () => catalog()?.providers.filter(p => p.location === 'host-local') ?? []
  const selection = () => catalog()?.selection
  let alive = true
  let stop: (() => void) | undefined
  const receive = (value: unknown) => { if (alive) state.set(value as SpeechCatalog) }
  const read = async () => {
    stop?.(); state.set(undefined); error.set('')
    try {
      receive(await props.client().rpc<SpeechCatalog>('speech/catalog', {}))
      if (alive) stop = props.client().stream('speech/follow', {}, receive)
    } catch (e) { if (alive && !catalog()) state.set(readFailure(e)) }
  }
  void read()
  cleanup(() => { alive = false; stop?.() })
  const run = async (endpoint: string, args: Record<string, unknown>, expected?: { providerId?: string; language?: string }) => {
    if (busy() || !control()) return
    busy.set(true); error.set('')
    try {
      let failed = false
      try { await props.client().rpc(endpoint, args) } catch { failed = true }
      const actual = await props.client().rpc<SpeechCatalog>('speech/catalog', {})
      if (!alive) return
      receive(actual)
      if ((expected && Object.entries(expected).some(([key, value]) => actual.selection[key as keyof typeof actual.selection] !== value)) || (failed && !expected)) error.set(words().uncertain)
    } catch { if (alive) error.set(words().uncertain) }
    finally { if (alive) busy.set(false) }
  }
  const chooseProvider = async () => {
    const id = await chooseAction({ title: statusWords().speechProvider, actions: providers().map(p => ({ id: `speech-provider-${p.id}`, label: p.name, checked: selection()?.providerId === p.id })) })
    const p = providers().find(p => id === `speech-provider-${p.id}`), current = selection()
    if (!alive || !p || !current || p.id === current.providerId) return
    const language = p.languages.includes(current.language) ? current.language : p.languages[0]
    await run('speech/configure', { patch: { providerId: p.id, language } }, { providerId: p.id })
  }
  const chooseLanguage = async (p: SpeechCatalog['providers'][number]) => {
    const id = await chooseAction({ title: statusWords().recognitionLanguage, actions: p.languages.map(l => ({ id: `speech-language-${p.id}-${l}`, label: languageName(l), checked: selection()?.language === l })) })
    const current = selection()
    const language = providers().find(provider => provider.id === p.id)?.languages.find(l => id === `speech-language-${p.id}-${l}`)
    if (!alive || current?.providerId !== p.id || !language || language === current.language) return
    await run('speech/configure', { patch: { language } }, { language })
  }
  return <>
    <If when={state() === undefined}><Reading testID="voice-loading" /></If>
    <If when={typeof state() === 'string'}><SettingsFailure feature="voice" reason={state() as ReadFailure} control={control()} client={props.client} retry={() => void read()} readBundles={props.readBundles} /></If>
    <If when={catalog()}><View testID="speech-settings">
      <SettingsGroup title={statusWords().recognition} footer={statusWords().subtitle} first>
        <If when={providers().length > 1}><SettingsRow label={statusWords().speechProvider} first>
          <SettingsAction id="speech-provider" label={providers().find(p => p.id === selection()?.providerId)?.name ?? '—'} context={statusWords().speechProvider} disabled={disabled()} press={() => void chooseProvider()} />
        </SettingsRow></If>
        <Each of={providers()} key={p => p.id}>{p => <>
          <SettingsRow label={p().name} first={providers().length === 1}>
            <SettingsValue id={`speech-phase-${p().id}`} text={phaseText(p().preparation)} />
          </SettingsRow>
          <If when={['downloading', 'ready', 'standby'].includes(p().preparation.phase) && requestedSource(props.client(), p())}>
            <View class="px-[14px] pb-[11px]"><Text class="text-muted-foreground text-[13px]">{requestedSource(props.client(), p())}</Text></View>
          </If>
          <If when={selection()?.providerId === p().id}><SettingsRow label={statusWords().recognitionLanguage}>
            <SettingsAction id={`speech-language-${p().id}`} label={languageName(selection()?.language ?? '')} context={statusWords().recognitionLanguage} disabled={disabled()} press={() => void chooseLanguage(p())} />
          </SettingsRow></If>
          <If when={providerState(p().preparation) === 'download'}>
            <SpeechDownload client={props.client} provider={p} disabled={disabled} prepare={args => void run('speech/prepare', args)} />
          </If>
          <If when={providerState(p().preparation) === 'preparing'}><SettingsRow label={statusWords().speechModel}>
            <SettingsAction id={`speech-cancel-${p().id}`} label={statusWords().cancelPreparation} context={p().name} disabled={disabled() || p().preparation.phase === 'cancelling'} press={() => void run('speech/cancelPreparation', { providerId: p().id })} />
          </SettingsRow></If>
        </>}</Each>
      </SettingsGroup>
      <If when={error()}><View class="px-2 pt-[6px]"><Text testID="speech-settings-error" class="text-destructive text-[13px] leading-[18px]">{error()}</Text></View></If>
    </View></If>
  </>
}
