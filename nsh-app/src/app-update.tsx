import { Scroll, Text, View } from 'nsh'
import { Switch } from 'nsh/base'
import { appUpdate, updateAction, updateVersions, versionLabel } from './app-update.ts'
import { A } from './app-update-strings.ts'
import { S } from './strings.ts'

export function AppUpdatePage(props: { onPair: () => void }) {
  const pct = () => `${Math.round(appUpdate().progress * 100)}%` as const
  const computerError = () => {
    const { state, error, internalUpdates, computer } = appUpdate()
    return internalUpdates && state === 'error' && computer !== '' && error === computer
  }
  const status = () => {
    const { state, error, channel } = appUpdate()
    if (computerError()) return '' // the computer card shows the reason and its action together
    if (state === 'error') return error === '' || error === 'install' ? A.failed : A[error]
    if (state === 'available') return (channel === 'internal' ? A.internalAvailable : A.available).replace('{v}', versionLabel('latest'))
    if (state === 'downloading') return `${A.downloading} ${pct()}`
    return state === 'idle' ? '' : A[state]
  }
  const button = () => {
    const { state, error, verified, latest } = appUpdate()
    if (computerError()) return null
    if (state === 'error' && (error === 'offline' || error === 'unpaired' || error === 'forbidden')) return { label: S.retry, action: 'check' } as const
    if (state === 'available') return { label: A.update, action: 'download' } as const
    if (state === 'ready') return { label: A.install, action: 'install' } as const
    if (state === 'error' && error === 'permission') return { label: A.settings, action: 'allowInstalls' } as const
    if (state === 'error' || state === 'cancelled') return { label: S.retry, action: verified ? 'install' : latest && error !== 'network' ? 'download' : 'check' } as const
    if (state === 'idle' || state === 'upToDate') return { label: A.check, action: 'check' } as const
    return null
  }
  return <Scroll testID="app-update-page" class="flex-1 bg-background" contentClass="p-4 gap-4">
    <View class="rounded-[14px] bg-card border border-border p-[14px] gap-3">
      <Text class="text-foreground text-[15px] font-medium">{`DSH Anywhere ${updateVersions()}`}</Text>
      <If when={appUpdate().latest}><Text class="text-muted-foreground text-[13px]">{appUpdate().channel === 'internal' ? A.internalFrom : A.publicRelease}</Text></If>
      <If when={status()}><Text class="text-muted-foreground text-[13px] leading-[18px]">{status()}</Text></If>
      <If when={appUpdate().state === 'downloading'}><View class="h-[4px] rounded-full bg-input overflow-hidden"><View class="h-full rounded-full bg-primary" style={{ width: pct() }} /></View></If>
      <If when={button()}><View testID="app-update-action" role="button" class="self-start rounded-[10px] bg-primary px-4 py-3 active:opacity-70" onPress={() => { const b = button(); if (b) void updateAction(b.action) }}>
        <Text class="text-primary-foreground text-[15px] font-medium">{button()?.label}</Text>
      </View></If>
      <If when={appUpdate().state !== 'error' && appUpdate().error === 'network'}>
        <Text class="text-muted-foreground text-[13px] leading-[18px]">{A.network}</Text>
        <View role="button" onPress={() => void updateAction('check')} class="self-start py-2 active:opacity-60"><Text class="text-primary text-[15px] font-medium">{S.retry}</Text></View>
      </If>
    </View>
    <View class="rounded-[14px] bg-card border border-border px-[14px] py-3 gap-3">
      <View class="flex-row items-center gap-3"><View class="flex-1 gap-[2px]">
        <Text class="text-foreground text-[15px]">{A.internalTitle}</Text><Text class="text-muted-foreground text-[13px] leading-[18px]">{A.internalHint}</Text>
      </View><Switch testID="app-update-internal" accessibilityLabel={A.internalTitle} checked={appUpdate().internalUpdates} onChange={e => void updateAction('internal',e.checked)}
        class="w-[46px] h-[28px]" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px] transition-colors duration-150"
        thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px] transition-transform duration-150" /></View>
      <If when={appUpdate().internalUpdates && (appUpdate().computer === 'unpaired' || appUpdate().computer === 'forbidden')}>
        <Text class="text-muted-foreground text-[13px] leading-[18px]">{appUpdate().computer === 'forbidden' ? A.forbidden : A.unpaired}</Text>
        <View role="button" onPress={props.onPair} class="self-start py-2 active:opacity-60"><Text class="text-primary text-[15px] font-medium">{A.pair}</Text></View>
      </If>
      <If when={appUpdate().internalUpdates && appUpdate().computer === 'offline'}>
        <Text class="text-muted-foreground text-[13px] leading-[18px]">{A.offline}</Text>
        <If when={button()?.action !== 'check'}><View role="button" onPress={() => void updateAction('check')} class="self-start py-2 active:opacity-60"><Text class="text-primary text-[15px] font-medium">{S.retry}</Text></View></If>
      </If>
    </View>
    <View class="rounded-[14px] bg-card border border-border px-[14px] py-3 flex-row items-center gap-3">
      <View class="flex-1 gap-[2px]"><Text class="text-foreground text-[15px]">{A.auto}</Text><Text class="text-muted-foreground text-[13px] leading-[18px]">{A.hint}</Text></View>
      <Switch testID="app-update-auto" accessibilityLabel={A.auto} checked={appUpdate().autoUpdate} onChange={e => void updateAction('auto',e.checked)}
        class="w-[46px] h-[28px]" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px] transition-colors duration-150"
        thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px] transition-transform duration-150" />
    </View>
  </Scroll>
}
