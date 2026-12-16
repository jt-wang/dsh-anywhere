import { cleanup, host, platform, signal } from 'nsh'

type Status = 'idle' | 'checking' | 'upToDate' | 'available' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'error' | 'cancelled'
type ComputerProblem = 'offline' | 'unpaired' | 'forbidden'
type Problem = '' | 'hash' | 'signature' | 'network' | 'storage' | 'package' | 'not_newer' | 'permission' | 'install' | ComputerProblem
type Snapshot = { state: Status; error: Problem; current: string; latest: string; progress: number; autoUpdate: boolean; canInstall: boolean; verified: boolean;
  channel: '' | 'public' | 'internal'; currentCode: number; latestCode: number; internalUpdates: boolean; computer: '' | 'ok' | ComputerProblem }
const defaults: Snapshot = { state: 'idle', error: '', current: '', latest: '', progress: 0, autoUpdate: false, canInstall: false, verified: false,
  channel: '', currentCode: 0, latestCode: 0, internalUpdates: true, computer: '' }
export const appUpdate = signal<Snapshot>(defaults)
export function versionLabel(version: 'current' | 'latest') {
  const s = appUpdate()
  return s.channel === 'internal' ? `${s[version]} (${version === 'current' ? s.currentCode : s.latestCode})` : s[version]
}
export function updateVersions() { return appUpdate().latest ? `${versionLabel('current')} → ${versionLabel('latest')}` : versionLabel('current') }

export function listenForUpdates(open: () => void) {
  if (platform.os !== 'android') return
  let received = false
  cleanup(host.on('update.state', value => { received = true; appUpdate.set({ ...defaults, ...value as Snapshot }) }))
  cleanup(host.on('update.open', open))
  void host.call<Snapshot>('update.state').then(value => { if (!received && value) appUpdate.set({ ...defaults, ...value }) }, () => {})
  if ((host.params as { update?: boolean })?.update) open()
}
export function updateAction(action: 'check' | 'download' | 'install' | 'allowInstalls' | 'auto' | 'internal', on?: boolean) {
  return host.call(`update.${action}`, on === undefined ? undefined : { on })
}
