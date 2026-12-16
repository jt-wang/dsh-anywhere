// The phone's Settings page: the computer it is linked to (its name and versions, from the companion's
// /v1/capabilities; whether it is reached now; how: Tailcat's end-to-end encrypted tunnel, direct or through a relay),
// Unlink, and the phone's own settings (prefs.ts): appearance, language, notifications; and one row to the computer's
// DSH Desktop settings (computer-settings.tsx).
import { cleanup, effect, host, locale, openUrl, platform, Scroll, signal, Text, View, type JSX } from 'nsh'
import { Switch } from 'nsh/base'
import { appActive, connection, dsh, linkPath, PRIVACY_URL, readOnly, routeText, routeWords, setTailcatOnly, tailcatOnly, trying, unlink } from './state.ts'
import { language, S, type Language } from './strings.ts'
import { notifyPrefs, setLanguage, setNotify, setTheme, theme, type NotifyPrefs, type Theme } from './prefs.ts'
import { chooseAction, Icon } from './ui.tsx'
import { progressAvailable, ProgressSetting } from './progress.tsx'
import { dodoSetting, savingDodo, setDodoEnabled } from './dodo.ts'
import { dodoWords } from './dodo-strings.ts'
import { CATEGORIES, diagnostics } from './diagnostics.ts'
import { computerStrings } from './computer-settings-strings.ts'
import { needsUpdate, type UpdateOptions } from './companion-update.tsx'
import { pluginControl, pluginUpdates } from './plugin-updates.ts'
import { settings } from './state.ts'
import { SELF, updateTarget, type VersionList } from './computer-settings.ts'
import { HOST_VERSION } from '../../host/src/phone.ts'
import { confirmDanger } from './danger.tsx'
import { fill } from './plugins-strings.ts'
import { newer, U, UPDATE_GUIDE_URL, updateNotice, type UpdateNotice } from './updates.ts'
import { appUpdate, updateVersions } from './app-update.ts'
import { A } from './app-update-strings.ts'

function Group(props: { children?: JSX.Element | JSX.Element[] }) { return <View class="rounded-[14px] bg-card border border-border overflow-hidden">{props.children}</View> }
function Label(props: { text: string }) { return <Text class="px-2 pt-5 pb-[6px] text-muted-foreground text-[13px] font-medium">{props.text}</Text> }
function DodoSetting() {
  const error = signal(false)
  const locked = () => dsh().computerInfo()?.control === false || readOnly()
  const reason = () => locked() ? dodoWords().settingReadOnly : dodoSetting().kind === 'unsupported' ? dodoWords().settingUpdate : dodoSetting().kind === 'failed' ? dodoWords().settingReadFailed : ''
  const checked = () => { const s = dodoSetting(); return s.kind === 'ready' ? s.enabled : s.kind === 'unsupported' }
  return <Group><View class="flex-row items-center gap-3 px-[14px] py-3">
    <View class="flex-1 gap-[2px]">
      <Text class="text-foreground text-[15px]">Dodo</Text>
      <Text class="text-muted-foreground text-[13px] leading-[18px]">{dodoWords().settingHint}</Text>
      <If when={reason()}><Text class="text-muted-foreground text-[13px] leading-[18px]">{reason()}</Text></If>
      <If when={error() && !reason()}><Text class="text-destructive text-[13px] leading-[18px]">{dodoWords().settingError}</Text></If>
    </View>
    <Switch testID="dodo-enabled" accessibilityLabel="Dodo" checked={checked()} disabled={locked() || savingDodo() || dodoSetting().kind !== 'ready'}
      onChange={async e => { error.set(false); try { await setDodoEnabled(e.checked) } catch { error.set(true) } }}
      class="w-[46px] h-[28px] disabled:opacity-50" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px] transition-colors duration-150"
      thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px] transition-transform duration-150" />
  </View></Group>
}
function Info(props: { label: string; value: string; first?: boolean; children?: JSX.Element }) {
  return (
    <View class={`flex-row items-center gap-3 px-[14px] py-[11px] ${props.first ? '' : 'border-t border-border'}`}>
      <Text class="text-foreground text-[15px]">{props.label}</Text>
      <View class="flex-1 flex-row items-center justify-end gap-2">{props.children}<Text class="text-muted-foreground text-[15px] text-right line-clamp-2 shrink">{props.value}</Text></View>
    </View>
  )
}

/** Which side to update (updates.ts), under the app's version; Android downloads the APK, an iPhone updates in TestFlight. */
export function UpdateRow(props: { notice: () => UpdateNotice }) {
  const n = props.notice
  return (
    <View testID="update-notice" class="px-[14px] py-3 border-t border-border gap-[6px]">
      <Text class="text-foreground text-[15px] font-medium">{n().kind === 'computer' ? U.computerTitle(n().version) : U.appTitle(n().version)}</Text>
      <Text class="text-muted-foreground text-[13px] leading-[18px]">{n().kind === 'computer' ? U.computerBody : U.testflightBody}</Text>
      <If when={n().kind === 'computer'}>
        <View role="link" testID="update-action" hitSlop={6} class="self-start active:opacity-60" onPress={() => { openUrl(UPDATE_GUIDE_URL).catch(() => {}) }}>
          <Text class="text-primary text-[14px] font-medium">{U.guide}</Text>
        </View>
      </If>
    </View>
  )
}

/** Language names in their own language, as pickers show them; "System" in the app's. */
const LANGUAGES: { id: Language; name: () => string }[] = [
  { id: 'system', name: () => S.languageSystem }, { id: 'zh', name: () => '简体中文' }, { id: 'zh-Hant', name: () => '繁體中文' }, { id: 'en', name: () => 'English' }, { id: 'es', name: () => 'Español' }, { id: 'fr', name: () => 'Français' }, { id: 'ko', name: () => '한국어' }, { id: 'ja', name: () => '日本語' }, { id: 'ru', name: () => 'Русский' },
]
const THEMES: { id: Theme; name: () => string }[] = [{ id: 'system', name: () => S.themeSystem }, { id: 'light', name: () => S.themeLight }, { id: 'dark', name: () => S.themeDark }]

/** Unlink and Tailcat only can cut this phone off: each says how, and asks twice (danger.tsx), as Computer settings' danger zone does. */
const cw = () => computerStrings(language() === 'system' ? locale() : language())
export function ComputerGroupRow(props: UpdateOptions & { open: () => void }) {
  return <View role="button" testID="settings-computer" accessibilityLabel={cw().title} onPress={props.open} class="mt-5 rounded-[14px] bg-card border border-border px-[14px] py-[11px] flex-row items-center gap-3 active:bg-secondary">
    <Text class="flex-1 text-foreground text-[15px]">{cw().title}</Text>
    <If when={needsUpdate(props.pin).needed || (settings() && pluginControl(dsh()) && pluginUpdates(dsh()).count() > 0)}><View testID="settings-update-dot" class="w-2 h-2 rounded-full bg-foreground" /></If>
    <Text class="text-muted-foreground text-[15px]">{cw().rowValue}</Text>
    <Icon name="chevronRight" size={18} class="tint-muted-foreground" />
  </View>
}
async function confirmUnlink() {
  if (await confirmDanger({ title: cw().unlinkTitle, body: cw().unlinkBody, action: cw().unlinkAction, confirm: { word: 'DSH Anywhere' } })) unlink()
}
/** Tailcat only drops the same-Wi-Fi route and your relay: on one of those now, the phone may lose the computer. */
async function chooseTailcatOnly(on: boolean) {
  const kind = linkPath()?.kind
  if (on && (kind === 'lan' || kind === 'relay')) {
    tailcatOnly.set(true) // the switch shows what was asked while the sheet asks; Cancel puts it back
    const yes = await confirmDanger({ title: cw().tcTitle, body: fill(cw().tcBody, { route: routeWords(linkPath()) }), action: cw().tcAction, confirm: { word: 'DSH Anywhere' } })
    if (!yes) { tailcatOnly.set(false); return }
  }
  void setTailcatOnly(on)
}

export function SettingsPage(props: { onDiagnostics: () => void; onAppUpdate: () => void; onComputer?: () => void }) {
  const appInfo = signal<{ version: string; build: string } | undefined>(undefined)
  const appInfoFailed = signal(false)
  host.call<{ version: string; build: string }>('app.info').then((v) => (v?.version ? appInfo.set(v) : appInfoFailed.set(true)), () => appInfoFailed.set(true))
  const computer = dsh().computerInfo
  const granted = signal<boolean | undefined>(undefined)
  // Whether DSH can install on the computer the companion this app's release ships (HOST_VERSION) or a later one; an
  // older one still on npm would not bring the computer to this release. Only a phone that may change the
  // computer may ask DSH.
  const installable = signal(false)
  const load = () => dsh().computer().then((c) => {
    if (c.control !== false) dsh().rpc<VersionList>('pluginManager/listVersions', { name: SELF }).then((l) => { const v = updateTarget(l); installable.set(!!v && !newer(HOST_VERSION, v)) }, () => {})
  }, () => {})
  const permission = () => host.call<{ granted?: boolean }>('notify.permission').then((v) => granted.set(v?.granted === true), () => {})
  load(); permission()
  // Back from the phone's settings, or reconnected: read again what may have changed there.
  effect(() => { if (appActive()) permission() })
  effect(() => { if (connection() === 'online' && !computer()) load() })
  const allow = () => host.call<{ granted?: boolean }>('notify.request').then((v) => { granted.set(v?.granted === true); if (!v?.granted) host.call('notify.settings').catch(() => {}) }, () => {})
  const state = () => connection()
  // Which side to update, once both versions are known; never for the sample computer.
  const notice = () => { const a = appInfo(), c = computer(); return a && c && !trying() ? updateNotice(a.version, c.release, platform.os, installable()) : null }
  const installed = () => appInfo() ? `${appInfo()!.version} (${appInfo()!.build})` : appInfoFailed() ? S.versionUnavailable : '…'
  const toggle = (key: keyof NotifyPrefs, label: string, hint?: string, first?: boolean) => (
    <View class={`flex-row items-center gap-3 px-[14px] py-3 ${first ? '' : 'border-t border-border'}`}>
      <View class="flex-1 gap-[2px]">
        <Text class="text-foreground text-[15px]">{label}</Text>
        <If when={hint}><Text class="text-muted-foreground text-[13px] leading-[18px]">{hint}</Text></If>
      </View>
      <Switch testID={`notify-${key}`} accessibilityLabel={label} checked={notifyPrefs()[key]} onChange={(e) => setNotify({ [key]: e.checked })}
        class="w-[46px] h-[28px]" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px] transition-colors duration-150"
        thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px] transition-transform duration-150" />
    </View>
  )
  return (
    <Scroll class="flex-1 bg-background" contentClass="px-4 pb-10" testID="settings">
      <Label text="DSH Anywhere" />
      <Group>
        <If when={platform.os === 'android'} else={<Info first label={S.appVersion} value={installed()} />}>
          <View class="flex-row items-center px-[14px] gap-2">
            <View role="button" testID="settings-app-version" class="flex-1 flex-row items-center gap-2 py-3" onPress={props.onAppUpdate}>
              <View class="flex-1 gap-[2px]"><Text class="text-foreground text-[15px]">{S.appVersion}</Text>
                <If when={appUpdate().latest}><Text class="text-muted-foreground text-[13px]">{appUpdate().channel === 'internal' ? A.internal : A.publicRelease}</Text></If>
              </View>
              <Text class="text-muted-foreground text-[15px]">{appUpdate().latest ? updateVersions() : installed()}</Text>
            </View>
            <If when={appUpdate().latest}><View role="button" testID="app-update-open" onPress={props.onAppUpdate} class="py-3 active:opacity-60"><Text class="text-primary text-[15px] font-medium">{A.update}</Text></View></If>
          </View>
        </If>
        <If when={notice()}><UpdateRow notice={() => notice()!} /></If>
      </Group>
      <Label text={S.computer} />
      <Group>
        <Info first label={S.computerName} value={computer()?.name ?? '…'} />
        <Info label={S.connectionStatus} value={trying() ? S.tryIt.onPhone : S.connectionState[state()]}>
          <View class={`w-[8px] h-[8px] rounded-full ${trying() ? 'bg-muted-foreground' : state() === 'online' ? 'bg-emerald-500' : state() === 'offline' ? 'bg-destructive' : 'bg-amber-500'}`} />
        </Info>
        <View class="flex-row items-start gap-3 px-[14px] py-[11px] border-t border-border">
          <Text class="text-foreground text-[15px]">{S.connection}</Text>
          <View class="flex-1 items-end gap-[2px]">
            <Text class="text-muted-foreground text-[15px] text-right">{trying() ? S.tryIt.onPhone : S.viaTailcat}</Text>
            <If when={routeText()}><Text testID="route" class="text-muted-foreground text-[13px] text-right">{routeText()}</Text></If>
          </View>
        </View>
        <If when={!trying()}>
          <View class="flex-row items-center gap-3 px-[14px] py-3 border-t border-border">
            <View class="flex-1 gap-[2px]">
              <Text class="text-foreground text-[15px]">{S.tailcatOnly}</Text>
              <Text class="text-muted-foreground text-[13px] leading-[18px]">{S.tailcatOnlyHint}</Text>
            </View>
            <Switch testID="tailcat-only" accessibilityLabel={S.tailcatOnly} checked={tailcatOnly()} onChange={(e) => { void chooseTailcatOnly(e.checked) }}
              class="w-[46px] h-[28px]" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px] transition-colors duration-150"
              thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px] transition-transform duration-150" />
          </View>
        </If>
        <If when={computer()?.dshVersion}><Info label={S.dshVersion} value={computer()?.dshVersion ?? ''} /></If>
        <If when={computer()?.companionVersion}><Info label={S.companionVersion} value={computer()?.companionVersion ?? ''} /></If>
      </Group>
      <If when={trying()} else={
        <>
          <View role="button" testID="settings-unlink" onPress={() => void confirmUnlink()} class="mt-3 rounded-[14px] bg-card border border-border px-[14px] py-[11px] items-center active:bg-secondary">
            <Text class="text-destructive text-[15px] font-medium">{S.unlink}</Text>
          </View>
          <View class="px-2 pt-[6px]"><Text class="text-muted-foreground text-[13px] leading-[18px]">{S.unlinkHint}</Text></View>
        </>
      }>
        <View role="button" testID="try-exit" onPress={() => unlink()} class="mt-3 rounded-[14px] bg-card border border-border px-[14px] py-[11px] items-center active:bg-secondary">
          <Text class="text-foreground text-[15px] font-medium">{S.tryIt.exit}</Text>
        </View>
      </If>

      <Label text={S.appearance} />
      <View class="flex-row rounded-[12px] bg-secondary p-[3px]">
        {THEMES.map((t) => (
          <View role="radio" testID={`theme-${t.id}`} accessibilityLabel={t.name()} onPress={() => setTheme(t.id)}
            class={`flex-1 h-[34px] rounded-[9px] items-center justify-center ${theme() === t.id ? 'bg-background shadow-sm' : 'active:opacity-70'}`}>
            <Text class={`text-[14px] ${theme() === t.id ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>{t.name()}</Text>
          </View>
        ))}
      </View>

      {/* One row with the choice, a sheet to change it (as iOS and Android Settings do): "Follow system" and every
          language in its own words, the current one checked. */}
      <View role="button" testID="settings-language" accessibilityLabel={`${S.language}, ${LANGUAGES.find((l) => l.id === language())?.name() ?? ''}`}
        onPress={async () => {
          const id = await chooseAction({ title: S.language, actions: LANGUAGES.map((l) => ({ id: l.id, label: l.name(), checked: language() === l.id })) })
          if (id) setLanguage(id as Language)
        }}
        class="mt-5 rounded-[14px] bg-card border border-border px-[14px] py-[11px] flex-row items-center gap-3 active:bg-secondary">
        <Text class="flex-1 text-foreground text-[15px]">{S.language}</Text>
        <Text testID="settings-language-value" class="text-muted-foreground text-[15px]">{LANGUAGES.find((l) => l.id === language())?.name() ?? ''}</Text>
        <Icon name="chevronRight" size={18} class="tint-muted-foreground" />
      </View>

      <Label text={S.notifications} />
      <If when={granted() === false}>
        <View class="mb-3 rounded-[14px] bg-card border border-border px-[14px] py-3 gap-2">
          <Text class="text-foreground text-[14px] leading-5">{S.notifyDenied}</Text>
          <View class="flex-row gap-4">
            <View role="button" testID="notify-allow" onPress={allow} hitSlop={6} class="active:opacity-60"><Text class="text-primary text-[14px] font-medium">{S.notifyAllow}</Text></View>
            <View role="button" testID="notify-open-settings" onPress={() => host.call('notify.settings').catch(() => {})} hitSlop={6} class="active:opacity-60"><Text class="text-primary text-[14px] font-medium">{S.openSystemSettings}</Text></View>
          </View>
        </View>
      </If>
      <Group>
        {toggle('answers', S.notifyAnswers, undefined, true)}
        {toggle('decisions', S.notifyDecisions)}
        {toggle('banners', S.notifyBanners)}
        {toggle('background', S.notifyBackground, platform.os === 'android' ? S.notifyBackgroundHint : undefined)}
      </Group>

      <If when={progressAvailable() && !trying()}>
        <Label text={S.progress.settingsTitle} />
        <ProgressSetting />
      </If>

      <If when={!trying() && computer()?.dodo}>
        <View class="mt-5"><DodoSetting /></View>
      </If>

      {/* DSH Desktop's own settings, one row that opens them in its groups (computer-settings.tsx). */}
      <If when={!trying() && props.onComputer}>
        <ComputerGroupRow open={() => props.onComputer?.()} />
      </If>
      <View role="button" testID="settings-diagnostics" onPress={props.onDiagnostics} class="mt-5 rounded-[14px] bg-card border border-border px-[14px] py-[11px] flex-row items-center gap-3 active:bg-secondary">
        <Text class="flex-1 text-foreground text-[15px]">{S.diagnostics.title}</Text>
        <Text testID="settings-diagnostics-state" class="text-muted-foreground text-[15px]">{diagnostics.prefs().enabled && CATEGORIES.some(c => diagnostics.prefs().categories[c]) ? S.diagnostics.statusOn : S.diagnostics.statusOff}</Text>
        <Icon name="chevronRight" size={18} class="tint-muted-foreground" />
      </View>

      <View role="link" testID="settings-privacy" onPress={() => { openUrl(PRIVACY_URL).catch(() => {}) }} class="mt-5 rounded-[14px] bg-card border border-border px-[14px] py-[11px] flex-row items-center active:bg-secondary">
        <Text class="flex-1 text-foreground text-[15px]">{S.privacy}</Text>
      </View>
    </Scroll>
  )
}
