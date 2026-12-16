import { expect, test } from 'nsh/test'
import { installCommand, runUpdate, type Info, type Pin, type UpdateState } from './companion-update.ts'
import { DshError, DshRefusal } from './dsh.ts'

const pin = { version: '0.8.17', integrity: 'sha512-' + 'A'.repeat(86) + '==' }
async function exercise(o: { info?: Partial<Info>; pin?: Pin; online?: boolean; yes?: boolean; listed?: boolean; back?: string; code?: string; kind?: string; restart?: boolean; receipt?: Record<string, unknown>; dropped?: Error } = {}) {
  const calls: { method: string; args: Record<string, unknown> }[] = [], states: UpdateState[] = []
  const info: Info = { companionVersion: '0.8.16', selfUpdate: true, ...o.info }
  let writes = 0, requestId: unknown
  async function call(method: string, args: Record<string, unknown>) {
    calls.push({ method, args })
    if (method === 'pluginManager/listVersions') return { status: 'listed', versions: [{ version: '0.9.0' }, ...(o.listed === false ? [] : [{ version: pin.version }])] }
    if (method === 'self/status') return o.receipt ? { requestId, ...o.receipt } : o.back === undefined ? { requestId, phase: 'settled', application: 'applied', verified: true } : { requestId, phase: 'settled', application: 'failed', errorCode: o.code, failureKind: o.kind, restored: 'applied' }
    writes++; requestId = args.requestId
    if (o.restart) return { result: { application: 'restart-required' }, ...(o.receipt ? {} : { verified: true }) }
    throw o.dropped ?? new Error('dropped')
  }
  const computer = async () => { calls.push({ method: 'computer', args: {} }); if (writes && o.back === '') throw Error('offline'); return writes ? { ...info, companionVersion: o.back ?? pin.version, ...(o.back ? {} : { selfUpdate: true as const }) } : info }
  await runUpdate({ computer, rpc: call as any, companion: call as any }, info, { pin: o.pin ?? pin, online: () => o.online !== false, confirm: async () => o.yes !== false, show: s => states.push(s), pollMs: 1, timeoutMs: 100 })
  return { calls, states, last: states.at(-1), writes }
}
test('self/update sends the pin and one request ID; lost reply is recovered by reading the version', async () => {
  const r = await exercise(), call = r.calls.find(c => c.method === 'self/update')!
  expect(/^[A-Za-z0-9-]{8,64}$/.test(String(call.args.requestId))).toBe(true)
  expect(call.args).toEqual({ ...pin, requestId: call.args.requestId }); expect(r.writes).toBe(1)
  expect(r.states.map(s => s.kind)).toEqual(['checking','installing','reconnecting','updated'])
})
test('a companion without self/update gets the command and nothing is sent, not even a read of its plugins', async () => {
  // The phone cannot see a registry set for @jt-wang in the computer's npm or pnpm configuration.
  const r = await exercise({ info: { selfUpdate: undefined } }); expect(r.last?.kind).toBe('command'); expect(r.calls).toEqual([])
})
test('a newer npm release goes through DSH\'s updateBundle; a 403 after sending is decided by the version that runs', async () => {
  // DSH answers 403 once its hot reload has dropped the old companion's session (measured on an isolated DSH 0.2.3-alpha.2).
  const name = '@jt-wang/dsh-anywhere', dropped = new DshError('http/403', 'HTTP 403')
  const run = async (back: string) => {
    const calls: string[] = [], states: UpdateState[] = [], info: Info = { companionVersion: '0.8.17', selfUpdate: true }
    let sent = 0
    const call = async (method: string, args: Record<string, unknown>) => {
      calls.push(method)
      if (method === 'pluginManager/listVersions') return { status: 'listed', versions: [{ version: '0.8.18', bundle: true }] }
      expect(args).toEqual({ name, version: '0.8.18', options: { registry: 'https://registry.npmjs.org/' } }); sent++; throw dropped
    }
    await runUpdate({ computer: async () => ({ ...info, companionVersion: sent ? back : '0.8.17' }), rpc: call as any, companion: call as any }, info, { pin, registryVersion: '0.8.18', online: () => true, confirm: async () => true, show: s => states.push(s), pollMs: 1, timeoutMs: 100 })
    return { calls, last: states.at(-1) }
  }
  const updated = await run('0.8.18'); expect(updated.last?.kind).toBe('updated'); expect(updated.calls).toEqual(['pluginManager/listVersions', 'pluginManager/updateBundle'])
  const refused = await run('0.8.17'); expect(refused.last?.kind).toBe('override')
})
test('the new companion\'s refusal for other registries shows the command and sends nothing more', async () => {
  const calls: string[] = [], states: UpdateState[] = [], info: Info = { companionVersion: '0.8.16', selfUpdate: true }
  const refuse = async (method: string) => { calls.push(method); throw Object.assign(new DshRefusal('update_registry_override', 'other registries'), {}) }
  await runUpdate({ computer: async () => info, rpc: refuse as any, companion: refuse as any }, info, { pin, online: () => true, confirm: async () => true, show: s => states.push(s), pollMs: 1, timeoutMs: 100 })
  expect(states.at(-1)?.kind).toBe('override'); expect(calls).toEqual(['self/update'])
})
test('view-only, unsafe companion, no build integrity, offline and cancel send no calls', async () => {
  for (const [options, kind] of [[{ info: { control: false } },'readOnly'], [{ info: { companionVersion: '0.8.6' } },'command'], [{ pin: { version: pin.version } },'command'], [{ online: false },'offline'], [{ yes: false },undefined]] as const) {
    const r = await exercise(options); expect(r.calls).toEqual([]); expect(r.last?.kind).toBe(kind)
  }
})
test('a matching receipt explains disk failure and confirms rollback; restart requires no poll or extra write', async () => {
  // DSH's install failure kind is packageResult.kind; the receipt keeps it apart from DSH's own error code.
  const r = await exercise({ back: '0.8.16', code: 'operation-error', kind: 'disk-full' }); expect(r.last).toEqual({ kind: 'disk', code: 'disk-full', restored: true }); expect(r.writes).toBe(1)
  const unverified = await exercise({ receipt: { phase: 'settled', application: 'applied' }, back: undefined }); expect(unverified.last?.kind).toBe('unknown')
  const verified = await exercise({ receipt: { phase: 'settled', application: 'applied', verified: true } }); expect(verified.last?.kind).toBe('updated')
  // The companion that runs turned itself off on a lockfile mismatch: the command puts the previous version back.
  const mismatch = await exercise({ receipt: { phase: 'settled', step: 'verify', application: 'failed', errorCode: 'update_integrity_mismatch', restored: 'disabled' } })
  expect(mismatch.last).toEqual({ kind: 'verify', code: 'update_integrity_mismatch', restored: false, version: '0.8.16' })
  const unconfirmed = await exercise({ receipt: { phase: 'settled', step: 'verify', application: 'failed', errorCode: 'update_integrity_mismatch', restored: 'unconfirmed' } })
  expect(unconfirmed.last).toEqual({ kind: 'verifyOpen', code: 'update_integrity_mismatch', restored: false, version: '0.8.16' })
  // Turning off stops the companion: the phone does not wait for a receipt it cannot read, and gives the way back.
  const disabling = await exercise({ receipt: { phase: 'disabling' }, back: '' }); expect(disabling.last).toEqual({ kind: 'notBack', version: '0.8.16' }); expect(disabling.writes).toBe(1)
  // restart-required without the companion's `verified` is not reported as installed; its receipt decides, read only.
  const pending = await exercise({ restart: true, receipt: { phase: 'settled', application: 'restart-required', verified: true }, back: '0.8.16' })
  expect(pending.last?.kind).toBe('restart'); expect(pending.writes).toBe(1); expect(pending.calls.map(c => c.method)).toContain('self/status')
  const notChecked = await exercise({ restart: true, receipt: { phase: 'started' }, back: '0.8.16' }); expect(notChecked.last?.kind).toBe('unknown'); expect(notChecked.writes).toBe(1)
  const restart = await exercise({ restart: true }); expect(restart.last?.kind).toBe('restart'); expect(restart.calls.map(c => c.method)).toEqual(['computer','self/update'])
})
test('no reply before deadline gives a recovery command for the previous version', async () => {
  const r = await exercise({ back: '' }); expect(r.last?.kind).toBe('notBack'); expect(r.writes).toBe(1)
  expect(installCommand(r.last!.version!)).toBe('dsh plugin --profile desktop add @jt-wang/dsh-anywhere@0.8.16')
})

test('review inputs: a read then a lost link, a restore DSH did not finish, and a target already running', async () => {
  const states = async (info: Info, client: { computer: () => Promise<Info>; call: (m: string, a: Record<string, unknown>) => Promise<unknown> }) => {
    const shown: UpdateState[] = []
    await runUpdate({ computer: client.computer, rpc: client.call as any, companion: client.call as any }, info, { pin, online: () => true, confirm: async () => true, show: s => shown.push(s), pollMs: 1, timeoutMs: 60 })
    return shown
  }
  const info: Info = { companionVersion: '0.8.16', selfUpdate: true }
  // ① One receipt read (disabling), then the companion is gone: the way back, not unknown.
  let reads = 0, sent = 0, requestId: unknown
  const gone = await states(info, { computer: async () => { if (sent && reads > 0) throw Error('offline'); return info },
    call: async (m, a) => { if (m === 'self/status') { reads++; return { requestId, phase: 'disabling' } } sent++; requestId = a.requestId; throw Error('dropped') } })
  expect(reads).toBe(1); expect(gone.at(-1)).toEqual({ kind: 'notBack', version: '0.8.16' })
  // ② pnpm's integrity failure where DSH's restore failed: not "keeps running", the way back. Restored: nothing installed.
  const answer = (restore?: string) => ({ step: 'install', result: { application: 'failed', error: { code: 'operation-error' }, packageResult: { kind: 'integrity' } }, ...(restore ? { restore: { application: restore } } : {}) })
  for (const [restore, want] of [['failed', { kind: 'notBack', code: 'integrity', version: '0.8.16' }], ['applied', { kind: 'mismatch', code: 'integrity', restored: true, version: '0.8.16' }], [undefined, { kind: 'mismatch', code: 'integrity', restored: false, version: '0.8.16' }]] as const) {
    const shown = await states(info, { computer: async () => info, call: async () => answer(restore) })
    expect(shown.at(-1)).toEqual(want)
  }
  // The receipt says the same after a lost reply.
  const receipt = await exercise({ receipt: { phase: 'settled', application: 'failed', failureKind: 'integrity', restored: 'failed' }, back: '0.8.16' })
  expect(receipt.last).toEqual({ kind: 'notBack', code: 'integrity', version: '0.8.16' })
  // ③ The target already runs when the phone rechecks: nothing to do, nothing sent, never `updated` (no pin was checked).
  let calls = 0
  const already = await states(info, { computer: async () => ({ ...info, companionVersion: pin.version }), call: async () => { calls++ } })
  expect(already.at(-1)).toEqual({ kind: 'kept', version: pin.version }); expect(calls).toBe(0)
})
