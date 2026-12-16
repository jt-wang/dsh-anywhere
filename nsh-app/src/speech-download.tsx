import { cleanup, locale, signal, Text, View } from 'nsh'
import { language } from './strings.ts'
import { downloadStrings } from './speech-download-strings.ts'
import { voiceStrings } from './voice-strings.ts'
import { statusWords } from './settings-status.tsx'
import { SettingsAction, SettingsRow } from './settings-rows.tsx'
import { chooseAction } from './ui.tsx'
import type { VoiceClient, VoiceProvider } from './voice.ts'

const lang = () => language() === 'system' ? locale() : language()
const words = () => downloadStrings(lang())
const requests = new WeakMap<VoiceClient, { providerId: string; source: string }>()
const lastSource = (client: VoiceClient, p: VoiceProvider) => {
  const last = requests.get(client)
  return last?.providerId === p.id ? last.source : undefined
}
function sourceName(origin: string, short = false) {
  const host = origin.replace(/^https?:\/\//i, '').split('/')[0]
  const name = host === 'huggingface.co' ? 'Hugging Face' : host === 'hf-mirror.com' ? words().mirror : ''
  return name && !short ? words().named.replace('{name}', name).replace('{host}', host) : name || host
}
const names = (p: VoiceProvider) => (p.downloadSources ?? []).map(s => sourceName(s, true)).join(words().and)
export function requestedSource(client: VoiceClient, p: VoiceProvider) {
  const source = lastSource(client, p)
  return source === undefined ? '' : source ? words().from.replace('{source}', sourceName(source)) : ['ready', 'standby'].includes(p.preparation.phase) ? words().autoReady : words().autoDownloading
}

interface Storage { folder?: string; freeBytes?: number; modelDirectory?: string; vadConfigured?: boolean; configured?: 'dataRoot' }
export function SpeechDownload(props: { client: () => VoiceClient; provider: () => VoiceProvider; disabled: () => boolean; sheet?: boolean; prepare: (args: Record<string, unknown>) => void }) {
  const p = props.provider, storage = signal<Storage | undefined>(undefined), draft = signal<string | undefined>(undefined)
  const c = props.client()
  let alive = true
  cleanup(() => { alive = false })
  const read = async () => {
    storage.set(undefined)
    let info
    try { info = await c.companion?.<Storage>('speech/storage', {}) } catch { /* Older companions do not expose storage. */ }
    if (alive) storage.set(info ?? {})
  }
  void read()
  const sources = () => p().downloadSources ?? []
  const choice = () => {
    const wanted = draft() ?? (p().preparation.phase === 'failed' ? lastSource(c, p()) : '') ?? ''
    return sources().length === 1 ? sources()[0] : sources().includes(wanted) ? wanted : ''
  }
  const chooser = async () => {
    const options = [...(sources().length > 1 ? [{ id: `speech-source-${p().id}-auto`, label: words().automatic, value: '' }] : []), ...sources().map((s, i) => ({ id: `speech-source-${p().id}-${i}`, label: sourceName(s), value: s }))]
    const id = await chooseAction({ title: words().source, actions: options.map(o => ({ ...o, checked: o.value === choice() })) })
    const chosen = options.find(o => o.id === id)
    if (alive && !props.disabled() && chosen) draft.set(chosen.value)
  }
  const failed = () => p().preparation.phase === 'failed', detail = () => p().preparation.download
  const failure = () => {
    const d = detail(), reason = d?.reason
    switch (reason) {
      case 'network': case 'dns': case 'timeout': case 'certificate': case 'integrity': case 'storage': return words()[reason]
      case 'http': return words().http.replace('{status}', d?.status ? ` ${d.status}` : '')
      default: return words().unknown
    }
  }
  const other = () => failed() && lastSource(c, p()) && ['network', 'dns', 'timeout', 'http'].includes(detail()?.reason ?? '') ? sources().find(s => s !== detail()?.source) : undefined
  const need = () => storage()?.modelDirectory ? storage()?.vadConfigured ? 0 : 2e6 : p().setupEstimate?.recommendedDiskBytes ?? 1e9
  const estimate = () => {
    const e = p().setupEstimate
    return props.sheet && storage() && !storage()?.modelDirectory && e ? voiceStrings(lang()).estimate.replace('{gb}', String(Math.round(e.recommendedDiskBytes / 1e8) / 10)).replace('{min}', String(e.minimumMinutes)).replace('{max}', String(e.maximumMinutes)) : ''
  }
  const low = () => (storage()?.freeBytes ?? Infinity) < need()
  const gb = () => ((storage()?.freeBytes ?? 0) / 1e9).toFixed(1)
  const disabled = () => props.disabled() || !storage() || low()
  const send = (source: string) => {
    if (disabled() || !alive) return
    requests.set(c, { providerId: p().id, source }); draft.set(source)
    props.prepare({ providerId: p().id, ...(source ? { options: { downloadSource: source } } : {}) })
  }
  const note = 'text-muted-foreground text-[13px] leading-[18px]'
  return <>
    <If when={estimate()}><Text testID="voice-sheet-estimate" class={note}>{estimate()}</Text></If>
    <If when={failed()}><View class="px-[14px] py-2 gap-1">
      <Text testID="voice-sheet-failed" class="text-destructive text-[14px] leading-[20px]">{failure()}</Text>
      <If when={detail()?.source}><Text class={note}>{words().from.replace('{source}', sourceName(detail()?.source ?? ''))}</Text></If>
      <If when={other()}><View role="button" testID={`speech-other-${p().id}`} accessibilityLabel={words().other.replace('{source}', sourceName(other() ?? ''))} onPress={() => { const s = other(); if (s) send(s) }} class={`self-start px-4 min-h-[44px] rounded-[10px] bg-secondary justify-center active:opacity-70 ${disabled() ? 'opacity-50' : ''}`}><Text class="text-foreground text-[15px] font-medium">{words().other.replace('{source}', sourceName(other() ?? ''))}</Text></View></If>
      <If when={!detail() && p().preparation.message}><Text class={note}>{p().preparation.message}</Text></If>
    </View></If>
    <If when={need() && sources().length}><SettingsRow label={words().source}>
      <SettingsAction id={`speech-source-${p().id}`} label={choice() ? sourceName(choice()) : words().automatic} context={words().source} disabled={props.disabled() || sources().length === 1} press={() => void chooser()} />
    </SettingsRow></If>
    <View class="px-[14px] py-2 gap-1">
      <If when={need() && sources().length}><Text class={note}>{choice() ? words().singleHelp : words().autoHelp.replace('{sources}', names(p()))}</Text></If>
      <If when={storage()?.modelDirectory}><Text class={note}>{words().model.replace('{folder}', storage()?.modelDirectory ?? '')}</Text></If>
      <If when={need() && storage()}>
        <If when={storage()?.folder || storage()?.configured}><Text class={note}>{storage()?.folder ? words().saved.replace('{folder}', storage()!.folder!) : words().configured}</Text></If>
        <Text class={note}>{storage()?.freeBytes === undefined ? words().unknownSpace : words().free.replace('{gb}', gb())}</Text></If>
      <If when={need()}><Text class={note}>{words().restart}</Text></If>
    </View>
    <If when={low()}><SettingsRow label={words().low} subtitle={storage()?.modelDirectory ? words().vad : words().required.replace('{need}', String(need() / 1e9))}>
      <SettingsAction id={`speech-storage-check-${p().id}`} label={voiceStrings(lang()).checkAgain} press={() => void read()} />
    </SettingsRow></If>
    <SettingsRow label={statusWords().speechModel} subtitle={storage()?.modelDirectory ? !need() ? words().nothing : low() ? undefined : words().vad : statusWords().download}>
      <SettingsAction id={props.sheet ? 'voice-sheet-download' : `speech-prepare-${p().id}`} label={failed() ? words().retry : statusWords().downloadAction} context={p().name} disabled={disabled()} press={() => send(choice())} />
    </SettingsRow>
  </>
}
