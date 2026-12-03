import { Text, View, type JSX } from 'nsh'

export function SettingsGroup(props: { title: string; footer?: string; first?: boolean; children?: JSX.Element | JSX.Element[] }) {
  return <>
    <View class={`px-2 pb-[6px] ${props.first ? '' : 'pt-5'}`}><Text class="text-muted-foreground text-[13px] font-medium">{props.title}</Text></View>
    <View class="rounded-[14px] bg-card border border-border overflow-hidden">{props.children}</View>
    <If when={props.footer}><View class="px-2 pt-[6px]"><Text class="text-muted-foreground text-[13px] leading-[18px]">{props.footer}</Text></View></If>
  </>
}

export function SettingsRow(props: { label: string; subtitle?: string; first?: boolean; muted?: boolean; children?: JSX.Element | JSX.Element[] }) {
  return <View class={`flex-row items-center gap-3 min-h-[44px] px-[14px] py-[11px] ${props.first ? '' : 'border-t border-border'}`}>
    <View class="flex-1 min-w-0 gap-[2px]">
      <Text class={props.muted ? 'text-muted-foreground text-[13px]' : 'text-foreground text-[15px]'}>{props.label}</Text>
      <If when={props.subtitle}><Text class="text-muted-foreground text-[12px] leading-[16px]">{props.subtitle}</Text></If>
    </View>
    {props.children}
  </View>
}

export function SettingsValue(props: { text: string; id?: string }) {
  return <Text testID={props.id} class="max-w-[55%] text-right text-muted-foreground text-[15px]">{props.text}</Text>
}

export function SettingsAction(props: { id: string; label: string; context?: string; disabled?: boolean; destructive?: boolean; press: () => void }) {
  return <View testID={props.id} role="button" accessibilityLabel={props.context ? `${props.context}, ${props.label}` : props.label}
    accessibilityState={{ disabled: !!props.disabled }} onPress={() => { if (!props.disabled) props.press() }}
    class={`max-w-[55%] min-w-[44px] min-h-[44px] -my-[11px] justify-center ${props.disabled ? 'opacity-40' : 'active:opacity-60'}`}>
    <Text class={`text-right text-[15px] ${props.destructive ? 'text-destructive' : 'text-primary'}`}>{props.label}</Text>
  </View>
}
