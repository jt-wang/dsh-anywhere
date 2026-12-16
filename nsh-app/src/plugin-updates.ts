import { cleanup, computed, effect, signal, untracked } from 'nsh'
import { updateTarget, type ComputerStore, type VersionList } from './computer-settings.ts'
import { companionUpdateBusy } from './companion-update.tsx'
import type { Dsh } from './dsh.ts'
import { SELF, type Bundle, type Change } from './plugins.ts'
import { autoUpdatePlugins } from './prefs.ts'
import { connection, control, dsh, news, settings, started } from './state.ts'
import { newer } from './updates.ts'

type Client = Pick<Dsh, 'rpc'> & Partial<Pick<Dsh, 'computerInfo'>>
type Candidate = { installed: string; target: string; registry: unknown }
const attempted = new Set<string>()
const stores = new WeakMap<Client, ReturnType<typeof createUpdates>>()
export function pluginUpdates(client: Client) {
  let store = stores.get(client)
  if (!store) { store = createUpdates(client); stores.set(client, store) }
  return store
}
export const pluginControl = (client: Client) => !client.computerInfo || (!!settings() && dsh() === client && control() === true && client.computerInfo()?.control !== false)

function createUpdates(client: Client) {
  const checks = signal<Record<string, Candidate>>({}), notes = signal<Record<string, string>>({})
  const offers = computed(() => Object.fromEntries(Object.entries(checks()).filter(([, result]) => result.target)))
  const busy = signal(false), checking = signal('')
  const hmr = signal<'unknown' | 'yes' | 'no'>('unknown')
  const note = (name: string, value: string) => notes.set({ ...notes(), [name]: value })
  const count = () => Object.keys(offers()).length
  const eligible = (b: Bundle) => b.name !== SELF && b.installed && b.update === 'registry'
  let generation = 0
  const scope = (s: ComputerStore) => {
    const at = generation, link = settings()
    return () => at === generation && s.control() && pluginControl(client) && (!client.computerInfo || (settings() === link && connection() === 'online'))
  }
  const check = async (b: Bundle) => {
    checking.set(b.name)
    try {
      const l = await client.rpc<VersionList>('pluginManager/listVersions', { name: b.name })
      const target = updateTarget(l), installed = l.installed ?? b.version ?? ''
      const available = !b.readOnlyReason && target && (newer(target, installed.split('-')[0]!) || installed.startsWith(`${target}-`))
      return { installed, target: available ? target : '', registry: l.registry }
    } catch { /* No verified offer for this plugin. */ }
    finally { checking.set('') }
  }
  let pending: ComputerStore | undefined
  const finish = () => {
    const next = pending; pending = undefined
    busy.set(false)
    if (next) void checkAll(next)
  }
  async function checkAll(s: ComputerStore) {
    const active = scope(s)
    if (!active()) return
    if (busy()) { pending = s; return }
    busy.set(true)
    try {
      await s.readBundles()
      const list = s.bundles(), found: Record<string, Candidate> = {}
      if (list.kind === 'ready') for (const b of list.value.filter(eligible)) {
        if (!active()) return
        const offer = await check(b); if (offer) found[b.name] = offer
      }
      if (active()) checks.set(found)
    } finally { finish() }
  }
  const run = async (s: ComputerStore, batch: [string, Candidate][], active: () => boolean) => {
    if (busy() || !active()) return
    busy.set(true)
    try {
      for (const [name, offer] of batch) {
        if (!active() || offers()[name] !== offer) break
        attempted.add(`${name}@${offer.target}`)
        note(name, 'busy')
        try {
          const at = generation
          const r = await client.rpc<{ from: string; to: string; result: Change & { packageResult?: { kind: string } }; restore?: Change }>('pluginManager/updateBundle', { name, version: offer.target, options: { registry: offer.registry } })
          if (at === generation) for (const change of [r.result, r.restore]) {
            if (change?.application === 'applied') hmr.set('yes')
            else if (change?.application === 'restart-required' && change.restartReason === 'no-hmr') hmr.set('no')
          }
          note(name, r.restore?.application === 'applied' ? `restored:${r.from}` : r.result.application === 'applied' ? `updated:${r.to}` : r.result.application === 'restart-required' ? 'update-restart' : `update-failed:${r.result.packageResult?.kind ?? r.result.error?.code ?? r.result.application}`)
        } catch { note(name, 'lost') }
        if (!active()) break
        await s.readBundles()
        if (!active()) break
        const list = s.bundles(), bundle = list.kind === 'ready' && list.value.find(b => b.name === name && eligible(b))
        const next = bundle ? await check(bundle) : undefined
        if (!active()) break
        const rest = { ...checks() }; if (next) rest[name] = next; else delete rest[name]; checks.set(rest)
        if (notes()[name] === 'lost') break
      }
    } finally { finish() }
  }
  return { offers, notes, note, checking, count, busy, scope, checkAll, hmr, disconnected: () => { generation++; hmr.set('unknown') },
    update: (s: ComputerStore, name: string, offer: Candidate, active = scope(s)) => run(s, [[name, offer]], active),
    updateAll: (s: ComputerStore, batch: [string, Candidate][], active = scope(s)) => run(s, batch, active) }
}

export function PluginUpdateHost(props: { store: ComputerStore }) {
  const client = dsh(), updates = pluginUpdates(client)
  const online = computed(() => pluginControl(client) && props.store.control() && connection() === 'online')
  effect(() => {
    if (!online()) return
    cleanup(updates.disconnected)
    untracked(() => void updates.checkAll(props.store))
  })
  effect(() => {
    const revision = news(), active = updates.scope(props.store)
    const idle = () => active() && autoUpdatePlugins() && updates.hmr() === 'yes' && !companionUpdateBusy(client) && revision === news() && !Array.from(started.values()).includes('running')
    if (!idle() || updates.busy()) return
    const next = Object.entries(updates.offers()).find(([name, offer]) => !attempted.has(`${name}@${offer.target}`))
    if (!next) return
    let cancelled = false; cleanup(() => { cancelled = true })
    client.rpc<{ items: { running: boolean }[] }>('session/list', { _request: {} }).then(list => {
      if (!cancelled && idle() && Array.isArray(list.items) && list.items.every(x => x.running === false)) void updates.update(props.store, next[0], next[1], active)
    }, () => {})
  })
  return null
}
