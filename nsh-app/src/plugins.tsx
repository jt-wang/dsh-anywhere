// Computer settings › Plugins: DSH Desktop's Plugins page on the phone (plugins.ts). Each switch changes the computer at
// once; installing, updating and turning one off ask first. Uninstall is under ⋯. DSH Anywhere itself is not listed:
// turning it off would cut this phone off, so it lives in
// Computer settings' danger zone (computer-settings.tsx). A phone that may only read sees the list without controls.
import { cleanup, locale, Scroll, Text, untracked, View } from 'nsh'
import { Switch } from 'nsh/base'
import type { Dsh } from './dsh.ts'
import { dsh } from './state.ts'
import { language } from './strings.ts'
import { chooseAction, haptic, IconButton } from './ui.tsx'
import { diagnostics } from './diagnostics.ts'
import { descriptionOf, listed, outcomeOf, setBundle, titleOf, type Bundle, type Change } from './plugins.ts'
import { fill, pluginStrings, reasonOf } from './plugins-strings.ts'
import { computerStrings } from './computer-settings-strings.ts'
import { createComputerStore, type ComputerStore } from './computer-settings.ts'
import { pluginControl, pluginUpdates } from './plugin-updates.ts'
import { autoUpdatePlugins, setAutoUpdatePlugins } from './prefs.ts'
import { updateWords } from './companion-update-strings.ts'
import { Reading, ReadFailureCard, StatusCard, statusWords } from './settings-status.tsx'

const lang = () => (language() === 'system' ? locale() : language())
const words = () => pluginStrings(lang())
const more = () => computerStrings(lang())

export function PluginsPage(props: { client?: () => Pick<Dsh, 'rpc'>; store?: ComputerStore; embedded?: boolean } = {}) {
  const store = props.store ?? createComputerStore(props.client ?? dsh)
  store.ensure()
  const client = store.client(), updates = pluginUpdates(client), { notes, note } = updates
  const control = () => store.control() && pluginControl(client)
  untracked(() => void updates.checkAll(store))
  let alive = true
  cleanup(() => { alive = false })

  const change = async (b: Bundle, on: boolean) => {
    const w = words(), name = titleOf(b, lang())
    if (on && b.availability === 'missing' && b.installTarget) {
      const yes = await chooseAction({ title: fill(w.installTitle, { name }), message: fill(w.installBody, { name, version: b.installTarget.version }), actions: [{ id: 'yes', label: fill(w.install, { name }) }, { id: 'no', label: w.cancel }] })
      if (yes !== 'yes') return
    } else if (!on) {
      const yes = await chooseAction({ title: fill(w.offTitle, { name }), message: w.offBody, actions: [{ id: 'yes', label: fill(w.off, { name }), destructive: true }, { id: 'no', label: w.cancel }] })
      if (yes !== 'yes') return
    }
    note(b.name, 'busy'); haptic('tick')
    let n = ''
    try {
      const r = await setBundle(store.client(), b, on)
      n = r.kind === 'restart' ? 'restart' : r.kind === 'failed' ? `failed:${r.code}` : ''
    } catch (e) { n = `failed:${(e as { code?: string })?.code || 'network'}` }
    finish(b, n)
  }
  // DSH's reason code goes to diagnostics; the page says what to do. The computer's own answer is what the page shows,
  // as DSH Desktop's page reads it again after a change.
  const finish = (b: Bundle, n: string) => {
    if (n.startsWith('failed:')) diagnostics.record('interaction', 'computer.change_failed', { target: 'plugin', code: n.slice(7) })
    note(b.name, n)
    if (!alive) return
    haptic(n.startsWith('failed') || n === 'lost' ? 'reject' : 'confirm')
    void updates.checkAll(store)
  }

  const confirmUpdate = async (b?: Bundle) => {
    const w = words(), c = more(), active = updates.scope(store)
    const batch = Object.entries(updates.offers()), offer = b && updates.offers()[b.name]
    if (!active() || updates.busy() || (b && !offer)) return
    const yes = await chooseAction({ title: b ? fill(c.pluginUpdateTitle, { name: titleOf(b, lang()) }) : fill(w.allTitle, { n: String(batch.length) }),
      message: offer ? fill(c.pluginUpdateBody, { from: offer.installed, to: offer.target }) : w.allBody,
      actions: [{ id: 'yes', label: offer ? fill(c.pluginUpdate, { version: offer.target }) : w.all }, { id: 'no', label: w.cancel }] })
    if (!alive || yes !== 'yes') return
    if (b && offer) await updates.update(store, b.name, offer, active)
    else await updates.updateAll(store, batch, active)
  }
  const Button = (p: { id: string; label: string; press: () => void }) => <View role="button" testID={p.id} accessibilityLabel={p.label} disabled={updates.busy()} onPress={p.press} class="self-start min-h-[44px] px-3 justify-center rounded-[10px] bg-secondary disabled:opacity-50 active:opacity-70"><Text class="text-foreground text-[15px]">{p.label}</Text></View>
  const manage = async (b: Bundle) => {
    const w = words(), c = more(), name = titleOf(b, lang())
    const id = await chooseAction({ title: name, actions: [{ id: 'uninstall', label: c.pluginUninstall, destructive: true }] })
    if (id === 'uninstall') {
      const yes = await chooseAction({ title: fill(c.pluginUninstallTitle, { name }), message: c.pluginUninstallBody, actions: [{ id: 'yes', label: c.pluginUninstall, destructive: true }, { id: 'no', label: w.cancel }] })
      if (yes !== 'yes') return
      note(b.name, 'busy')
      let n: string
      try { const o = outcomeOf(await store.client().rpc<Change>('pluginManager/removeBundle', { name: b.name })); n = o.kind === 'applied' ? 'removed' : o.kind === 'restart' ? 'restart' : `failed:${o.code}` }
      catch (e) { n = `failed:${(e as { code?: string })?.code || 'network'}` }
      finish(b, n)
    }
  }

  const Row = (p: { b: Bundle; first: boolean }) => {
    const w = words(), c = more(), b = p.b, id = b.name.replace(/^@[^/]+\//, '')
    const offer = () => control() ? updates.offers()[b.name] : undefined
    const n = () => control() ? notes()[b.name] || (updates.checking() === b.name ? 'checking' : '') : ''
    const sub = () => {
      const v = n()
      if (v === 'busy') return w.working
      if (v === 'checking') return c.pluginChecking
      if (v === 'update-restart') return updateWords().restart
      if (v.startsWith('update-failed:')) return reasonOf(w, v.slice(14)) ?? `${w.changeFailed} (${v.slice(14)})`
      if (v === 'restart') return w.restart
      if (v === 'lost') return c.pluginLost
      if (v === 'removed') return c.pluginRemoved
      if (v.startsWith('updated:')) return fill(c.pluginUpdated, { version: v.slice(8) })
      if (v.startsWith('restored:')) return fill(c.pluginRestored, { from: v.slice(9) })
      if (v.startsWith('failed:')) return reasonOf(w, v.slice(7)) ?? w.changeFailed
      if (b.readOnlyReason) return w.managed
      if (b.availability === 'missing' && b.installTarget) return fill(w.notInstalled, { version: b.installTarget.version })
      return descriptionOf(b, lang())
    }
    const bad = () => n().includes('failed:') || n() === 'lost' || n().startsWith('restored:')
    const locked = () => !control() || !!b.readOnlyReason || n() === 'busy' || n() === 'checking' || (b.availability === 'missing' && !b.installTarget)
    return (
      <View testID={`plugin-${id}`} class={`flex-row items-center gap-2 pl-[14px] pr-[10px] py-3 ${p.first ? '' : 'border-t border-border'}`}>
        <View class="flex-1 gap-[2px]">
          <Text class="text-foreground text-[15px]">{titleOf(b, lang())}</Text>
          <If when={b.version}><Text class="text-muted-foreground text-[13px]">{offer() ? `${offer()!.installed} → ${offer()!.target}` : b.version}</Text></If>
          <If when={sub()}><Text testID={`plugin-${id}-note`} class={`text-[13px] leading-[18px] ${bad() ? 'text-destructive' : 'text-muted-foreground'}`}>{sub()}</Text></If>
          <If when={offer()}><Button id={`plugin-${id}-update`} label={updateWords().update} press={() => void confirmUpdate(b)} /></If>
        </View>
        <If when={control() && b.installed && b.removable}>
          <IconButton name="more" label={fill(c.pluginMore, { name: titleOf(b, lang()) })} testID={`plugin-${id}-more`} onPress={() => { if (!locked()) void manage(b) }} />
        </If>
        <If when={control()}><Switch testID={`plugin-${id}-switch`} accessibilityLabel={titleOf(b, lang())} checked={b.enabled} disabled={locked()} onChange={(e) => { void change(b, e.checked) }}
          class="w-[46px] h-[28px] disabled:opacity-50" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px] transition-colors duration-150"
          thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px] transition-transform duration-150" /></If>
      </View>
    )
  }
  const Group = (p: { label: string; items: Bundle[] }) => (
    <If when={p.items.length}>
      <View class="px-2 pt-5 pb-[6px]"><Text class="text-muted-foreground text-[13px] font-medium">{p.label}</Text></View>
      <View class="rounded-[14px] bg-card border border-border overflow-hidden">
        {p.items.map((b, i) => <Row b={b} first={i === 0} />)}
      </View>
    </If>
  )
  const state = () => store.bundles()
  const retry = () => void store.readBundles()
  const failureReason = () => { const s = state(); return s.kind === 'failed' ? s.reason ?? 'failed' : 'forbidden' }
  const body = (
    <>
      <View class="px-2 pt-3"><Text class="text-muted-foreground text-[13px] leading-[18px]">{words().hint}</Text></View>
      <If when={state().kind === 'ready' && !control()}>
        <View testID="plugins-view-only" class="mt-3 rounded-[12px] bg-secondary px-3 py-[10px]"><Text class="text-foreground text-[13px] leading-[18px]">{more().readOnly}</Text></View>
      </If>
      <If when={state().kind === 'loading'}><Reading testID="plugins-loading" /></If>
      <If when={state().kind === 'unsupported'}>
        <View class="mt-5"><StatusCard testID="plugins-unsupported" title={statusWords().pluginsOld} body={statusWords().pluginsOldBody} /></View>
      </If>
      <If when={state().kind === 'failed' || state().kind === 'forbidden'}>
        <View class="mt-5">
          <ReadFailureCard testID={state().kind === 'forbidden' ? 'plugins-readOnly' : 'plugins-failed'} name={statusWords().pluginsName} reason={failureReason()} retryId="plugins-retry" retry={retry} forbiddenBody={statusWords().pluginsForbiddenBody} />
        </View>
      </If>
      <If when={state().kind === 'ready'}>
        <If when={control()}>
          <View class="mt-3 rounded-[14px] bg-card border border-border px-[14px] py-3 flex-row items-center gap-3"><Text class="flex-1 text-foreground text-[15px]">{words().auto}</Text>
            <Switch testID="plugins-auto-update" accessibilityLabel={words().auto} checked={autoUpdatePlugins()} onChange={e => setAutoUpdatePlugins(e.checked)} class="w-[46px] h-[28px]" trackClass="w-full h-full rounded-full bg-input checked:bg-primary justify-center px-[3px]" thumbClass="w-[22px] h-[22px] rounded-full bg-background shadow-sm checked:translate-x-[18px]" />
          </View>
          <View class="px-2 pt-1"><Text class="text-muted-foreground text-[13px] leading-[18px]">{words().autoBody}</Text></View>
          <If when={updates.count() > 0}><View class="mt-3 px-2 flex-row items-center gap-3"><Text class="flex-1 text-foreground text-[15px]">{fill(words().updates, { n: String(updates.count()) })}</Text><Button id="plugins-update-all" label={words().all} press={() => void confirmUpdate()} /></View></If>
        </If>
        {(() => { const s = state() as { kind: 'ready'; value: Bundle[] }; const g = listed(s.value); return g.extensions.length + g.more.length === 0
          ? <View class="px-2 pt-5"><Text testID="plugins-empty" class="text-muted-foreground text-[15px]">{words().empty}</Text></View>
          : <><Group label={words().extensions} items={g.extensions} /><Group label={words().more} items={g.more} /></> })()}
      </If>
    </>
  )
  return props.embedded ? <View testID="plugins">{body}</View> : <Scroll testID="plugins" class="flex-1 bg-background" contentClass="px-4 pb-10">{body}</Scroll>
}
