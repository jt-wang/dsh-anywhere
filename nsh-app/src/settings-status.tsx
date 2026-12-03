import { cleanup, locale, signal, Text, View } from 'nsh'
import { language } from './strings.ts'
import { computerStrings } from './computer-settings-strings.ts'
import { settingsStatusStrings } from './settings-status-strings.ts'
import { voiceStrings } from './voice-strings.ts'
import { CUA_BUNDLE, enableBundle, enableVoice, type Outcome } from './plugins.ts'
import { pluginStrings, reasonOf } from './plugins-strings.ts'
import { readFailure, type ReadFailure } from './read-failure.ts'
import type { HostSettingsClient } from './host-settings.ts'

const lang = () => language() === 'system' ? locale() : language()
export const statusWords = () => settingsStatusStrings(lang())
export function Reading(props: { testID: string }) {
  return <View testID={props.testID} class="px-2 py-3"><Text class="text-muted-foreground text-[15px]">{statusWords().loading}</Text></View>
}
type Action = { id: string; label: string; busy?: boolean; press: () => void }
export function StatusCard(props: { testID: string; title: string; body?: string; action?: Action }) {
  return <View testID={props.testID} class="rounded-[14px] bg-card border border-border px-[14px] py-3 gap-3">
    <Text class="text-foreground text-[15px] font-medium">{props.title}</Text>
    <If when={props.body}><Text class="text-muted-foreground text-[13px] leading-[18px]">{props.body}</Text></If>
    <If when={props.action}><View testID={props.action?.id} role="button" accessibilityLabel={props.action?.label} accessibilityState={{ disabled: !!props.action?.busy }} onPress={() => { if (!props.action?.busy) props.action?.press() }} class={`self-start rounded-full bg-primary px-4 min-h-[44px] justify-center ${props.action?.busy ? 'opacity-50' : 'active:opacity-80'}`}><Text class="text-primary-foreground text-[14px] font-medium">{props.action?.label}</Text></View></If>
  </View>
}
function readCard(reason: ReadFailure, name: string, retry: Action): { title: string; body?: string; action?: Action } {
  const w = statusWords()
  switch (reason) {
    case 'offline': return { title: w.offline, body: w.offlineBody, action: retry }
    case 'unauthorized': return { title: w.unauthorized, body: w.pair }
    case 'forbidden': return { title: w.forbidden, body: w.forbiddenBody }
    case 'failed': return { title: w.failed.replace('{name}', name), body: w.readFailedBody, action: retry }
    case 'off': return { title: w.unavailable.replace('{name}', name) }
  }
}
export function ReadFailureCard(props: { testID: string; name: string; reason: ReadFailure; retry: () => void; retryId: string; forbiddenBody?: string }) {
  const card = () => readCard(props.reason, props.name, { id: props.retryId, label: computerStrings(lang()).retry, press: props.retry })
  return <StatusCard testID={props.testID} title={card().title} body={props.reason === 'forbidden' ? props.forbiddenBody ?? card().body : card().body} action={card().action} />
}
type Feature = { feature: 'account' | 'presets' | 'inventory' | 'web' | 'models' | 'workspaces' }
  | { feature: 'cua' | 'voice'; control: boolean; client: () => HostSettingsClient; readBundles?: () => void }
export function SettingsFailure(props: Feature & { reason: ReadFailure; retry: () => void }) {
  const busy = signal(false), result = signal<Outcome | { kind: 'missing' | 'denied' } | undefined>(undefined)
  let alive = true
  cleanup(() => { alive = false })
  const turnOn = async () => {
    if (!('client' in props) || busy() || !props.control || props.reason !== 'off') return
    busy.set(true)
    try {
      const r = props.feature === 'voice' ? await enableVoice(props.client()) : await enableBundle(props.client(), CUA_BUNDLE)
      if (!alive) return
      if (r.kind === 'applied') props.retry(); else result.set(r)
    } catch (e) {
      if (alive) result.set(readFailure(e) === 'forbidden' ? { kind: 'denied' } : { kind: 'failed', code: String((e as { code?: string })?.code ?? '') })
    } finally { props.readBundles?.(); if (alive) busy.set(false) }
  }
  const card = (): { title: string; body?: string; action?: Action } => {
    const w = statusWords(), c = computerStrings(lang()), v = voiceStrings(lang()), name = c[props.feature], voice = props.feature === 'voice'
    const retry = { id: `${props.feature}-retry`, label: c.retry, press: props.retry }, check = { ...retry, label: v.checkAgain }
    if (props.reason !== 'off' || !('client' in props)) {
      if (props.reason === 'off' && props.feature === 'account') return { title: w.accountOff }
      const status = readCard(props.reason, name, retry)
      return props.reason === 'failed' && 'client' in props ? { ...status, body: w.failedBody.replace('{name}', name) } : status
    }
    const r = result(), title = w.off.replace('{name}', name)
    if (r?.kind === 'restart') return { title: name, body: voice ? v.turnOnRestart : w.restart, action: check }
    if (r?.kind === 'missing') return { title: name, body: voice ? v.noBundle : w.missing, action: check }
    if (!props.control || r?.kind === 'denied') return { title, body: w.desktop }
    const failed = r?.kind === 'failed'
    return { title, body: failed ? reasonOf(pluginStrings(lang()), r.code) ?? (voice ? v.turnOnFailed : w.enableFailed) : voice ? w.voiceBody : w.cuaBody,
      action: { id: `${props.feature}-enable`, label: busy() ? w.enabling : failed ? c.retry : voice ? v.turnOn : w.enable, busy: busy(), press: () => void turnOn() } }
  }
  return <StatusCard testID={`${props.feature}-status`} title={card().title} body={card().body} action={card().action} />
}
