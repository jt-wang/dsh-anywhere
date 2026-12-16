import { SELF, selfActionsSafe, updateTarget, type VersionList } from './computer-settings.ts'
import { DshRefusal, type Dsh } from './dsh.ts'
import type { REQUIRED_COMPANION } from './required-companion.ts'
import type { Change } from './plugins.ts'
import { newer } from './updates.ts'

export type Pin = typeof REQUIRED_COMPANION
export type Info = { companionVersion: string; control?: boolean; selfUpdate?: true }
type Client = Pick<Dsh, 'rpc' | 'companion'> & { computer(): Promise<Info> }
export type UpdateState = { kind: 'idle' | 'checking' | 'installing' | 'reconnecting' | 'updated' | 'offline' | 'readOnly' | 'command' | 'restart' | 'download' | 'verify' | 'disk' | 'refused' | 'conflict' | 'unknown' | 'kept' | 'notBack' | 'unlisted' | 'override' | 'mismatch' | 'verifyOpen'; version?: string; code?: string; restored?: boolean }
type Options = { pin: Pin; registryVersion?: string; online: () => boolean; confirm: (i: Info) => Promise<boolean>; show: (s: UpdateState) => void; pollMs?: number; timeoutMs?: number; active?: () => boolean }
/** A companion without self/update (0.8.16 and earlier) cannot prove where DSH would install from (a registry set for
 * @jt-wang in the computer's npm or pnpm configuration is invisible to the phone), so it gets the command, not a remote
 * install. */
export const manual = (i: Info, pin: Pin, registryVersion?: string) => i.control === false ? 'readOnly' : (!registryVersion && !pin.integrity) || !selfActionsSafe(i.companionVersion) || !i.selfUpdate ? 'command' : undefined
export const installCommand = (version: string) => /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version) ? `dsh plugin --profile desktop add ${SELF}@${version}` : ''
/** `restore`: what DSH or the companion did after a failure. None: nothing was removed (refused before installing, or
 * DSH without HMR). `applied`: DSH put the old version back. Any other DSH answer (failed, cancelled): the old version is
 * not known to run, so the phone gives the way back. `disabled` (DSH confirmed DSH Anywhere is off) and `unconfirmed`
 * (it tried and DSH did not confirm) after a lockfile mismatch. */
function failure(code: string, restore?: string, from?: string): UpdateState {
  const restored = restore === 'applied'
  if (code !== 'update_integrity_mismatch' && restore !== undefined && !restored) return { kind: 'notBack', code, version: from }
  let kind: UpdateState['kind'] = 'refused'
  if (['network', 'timeout', 'update_offline'].includes(code)) kind = 'download'
  // Nothing was installed: npm's package or pnpm's download did not match.
  else if (['integrity', 'update_package_mismatch'].includes(code)) kind = 'mismatch'
  // Installed, and the lockfile did not match the pin.
  else if (code === 'update_integrity_mismatch') kind = restore === 'disabled' ? 'verify' : 'verifyOpen'
  else if (['disk-full', 'update_backup_failed'].includes(code)) kind = 'disk'
  else if (code === 'conflict' || code === 'http/409') kind = 'conflict'
  else if (code === 'http/403') kind = 'readOnly'
  else if (code === 'update_registry_override') kind = 'override'
  // The command puts `from` back.
  return { kind, code, restored, ...(['verify', 'verifyOpen', 'mismatch'].includes(kind) && from ? { version: from } : {}) }
}
const codeOf = (e: unknown) => (e as {code?: string})?.code
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
/** DSH's updateBundle answer (dsh-plugin-manager 0.2.3-alpha.2 typert.remote-client.js): an install's failure kind is in
 * packageResult.kind, DSH's own refusal code in error.code. */
type Settled = Change & { packageResult?: { kind?: string } }
type Answer = { result: Settled; restore?: Pick<Change, 'application'>; verified?: true }
type Receipt = { requestId?: string; phase?: 'started' | 'disabling' | 'settled' | 'unknown'; application?: string; restored?: string; errorCode?: string; failureKind?: string; verified?: boolean }
export const NPM_REGISTRY = 'https://registry.npmjs.org/'

export async function runUpdate(client: Client, i: Info, o: Options) {
  const { pin, show } = o, from = i.companionVersion
  const version = o.registryVersion ?? pin.version, selfUpdate = i.selfUpdate && !o.registryVersion
  if (!o.online()) return show({ kind: 'offline' })
  const blocked = manual(i, pin, o.registryVersion)
  if (blocked) return show({ kind: blocked })
  if (!newer(version, from) || (o.registryVersion && newer(pin.version, from))) return show({ kind: 'kept', version: from })
  if (!await o.confirm(i) || o.active?.() === false) return
  if (!o.online()) return show({ kind: 'offline' })
  show({ kind: 'checking' })
  const requestId = crypto.randomUUID()
  let sent = false, refused: UpdateState | undefined
  try {
    // Recheck the running version and grant after the user decides, before either write.
    const fresh = await client.computer()
    // Updated meanwhile by someone else: nothing to do, and not this update's success (no pin was checked).
    if (fresh.companionVersion === version) return show({ kind: 'kept', version })
    const restricted = manual(fresh, pin, o.registryVersion)
    if (restricted) return show({ kind: restricted })
    if (fresh.companionVersion !== from || fresh.selfUpdate !== i.selfUpdate) return show({ kind: 'kept', version: fresh.companionVersion })
    if (!selfUpdate) {
      // A newer npm release on the user's tap: through DSH's updateBundle, which this companion's relay lets through only
      // while DSH would install from its default registries.
      const list = await client.rpc<VersionList>('pluginManager/listVersions', { name: SELF })
      if (list.status !== 'listed' || !list.versions?.some(v => v.version === version) || (o.registryVersion && updateTarget(list) !== version)) return show({ kind: 'unlisted' })
    }
    if (o.active?.() === false) return show({ kind: 'idle' })
    if (!o.online()) return show({ kind: 'offline' })
    show({ kind: 'installing' }); sent = true
    const answer = selfUpdate ? await client.companion<Answer>('self/update', { version, integrity: pin.integrity, requestId }) : await client.rpc<Answer>('pluginManager/updateBundle', { name: SELF, version, options: { registry: NPM_REGISTRY } })
    // Installed and waiting for a restart only with the pin confirmed (self/update's `verified`; a newer npm release has
    // no pin). Otherwise the companion's receipt decides, read below.
    if (answer.result.application === 'restart-required') { if (!selfUpdate || answer.verified === true) return show({ kind: 'restart' }) }
    else if (answer.result.application !== 'applied') return show(failure(answer.result.error?.code === 'update_integrity_mismatch' ? 'update_integrity_mismatch' : answer.result.packageResult?.kind ?? answer.result.error?.code ?? answer.result.application, answer.restore?.application, from))
  } catch (e) {
    const code = codeOf(e)
    const lostReply = code === 'delivery_uncertain' || (!(e instanceof DshRefusal) && (!code || ['network', 'timeout', 'http/502'].includes(code)))
    // DSH answers updateBundle with 403 once the hot reload has dropped the old companion's session, so a 403 after
    // sending is decided by the version that runs: unchanged, it was the companion's refusal of other registries.
    if (sent && !selfUpdate && code === 'http/403') refused = { kind: 'override' }
    else if (!sent || !lostReply) return show(failure(code ?? 'network', undefined, from))
  }
  show({ kind: 'reconnecting' })
  // Whether the latest read reached the companion: an update that ends out of reach gives the way back, whatever was read
  // before (turning DSH Anywhere off on a mismatch disconnects it).
  let alive = true, reachable = false
  const poll = async () => {
    while (alive) {
      await delay(o.pollMs ?? 2000)
      if (!alive) return
      try {
        reachable = false
        const c = await client.computer()
        if (!alive) return
        // A newer npm release (no pin): the version that runs decides.
        if (!selfUpdate) return show(c.companionVersion === version ? { kind: 'updated' } : refused ?? { kind: 'kept', version: c.companionVersion })
        const s = await client.companion<Receipt>('self/status', {}); reachable = true
        if (!alive) return
        if (s.requestId !== requestId || s.phase === 'unknown') return show({ kind: 'unknown' })
        // Reads only. Until the instance that runs has checked pnpm's lockfile against the pin, nothing is reported.
        if (s.phase === 'started' || s.phase === 'disabling' || (c.companionVersion === version && s.verified !== true && !s.errorCode)) continue
        if (c.companionVersion === version && s.verified === true) return show({ kind: 'updated' })
        if (s.application === 'restart-required' && s.verified === true) return show({ kind: 'restart' })
        const reason = s.errorCode === 'update_integrity_mismatch' ? s.errorCode : s.failureKind ?? s.errorCode ?? (s.application === 'failed' || s.application === 'cancelled' ? s.application : undefined)
        if (reason) return show(failure(reason, s.restored, from))
        return show({ kind: 'kept', version: c.companionVersion })
      } catch { /* Only reads are retried. The old process can disappear during either read. */ }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try { await Promise.race([poll(), new Promise<void>(resolve => { timer = setTimeout(() => { alive = false; show({ kind: reachable ? 'unknown' : 'notBack', version: from }); resolve() }, o.timeoutMs ?? 180000) })]) }
  finally { alive = false; clearTimeout(timer) }
}
