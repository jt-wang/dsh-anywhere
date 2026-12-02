// Keep Desktop’s error reason and code. A deliberate stop is a neutral status, not a provider failure.
import { Text, View } from 'nsh'
import { continuableCode, failureCopy, type Row } from './fold.ts'
import { S } from './strings.ts'

export function FailureView(props: { failure: () => Extract<Row, { kind: 'failure' }> }) {
  const copy = () => failureCopy(props.failure())
  const stopped = () => props.failure().code === 'STOPPED'
  const next = () => {
    const code = props.failure().code
    if (stopped() || continuableCode(code) || code === 'ACCOUNT_SIGN_IN_REQUIRED') return ''
    return code === 'AUTH' ? S.recovery.auth : code === 'QUOTA' || code === 'ACCOUNT_QUOTA' ? S.recovery.quota : code === 'ACCOUNT_SIGNED_OUT' ? S.recovery.signedOut : code === 'INTERRUPTED' ? S.recovery.interrupted : S.recovery.other
  }
  return (
    <View class="flex-row items-start gap-2" testID="turn-failure">
      <If when={!stopped()}><View class="mt-[7px] w-[6px] h-[6px] rounded-full bg-destructive" /></If>
      <View class="flex-1">
        <Text class={`text-[13px] leading-5 ${stopped() ? 'text-muted-foreground' : 'text-destructive font-semibold'}`}>{copy().title}</Text>
        <If when={copy().message}><Text class="text-muted-foreground text-[13px] leading-5">{copy().message}</Text></If>
        <If when={next()}><Text class="text-muted-foreground text-[13px] leading-5">{next()}</Text></If>
      </View>
      <If when={copy().code}><Text class="text-muted-foreground text-[12px] leading-5 font-mono">{copy().code}</Text></If>
    </View>
  )
}
