import { expect, test } from 'nsh/test'
import { Fold } from './fold.ts'
import { OfflineCache } from './cache.ts'
import { inboxReport, linkDodo, noteChange, refreshDodo, sessionCards, status } from './dodo.ts'
import { Dsh } from './dsh.ts'
import { dodoWords } from './dodo-strings.ts'
import { language } from './strings.ts'

test('Dodo note diffs accept a final advisory without treating it as a change', () => {
  const file = 'MEMORY.md', version = 'sample-version', change = 'sample-change'
  const meta = { file, version, chars: 17, limit: 20 }
  const header = JSON.stringify({ ...meta, change })
  const advisory = 'Note: MEMORY.md is at 85% of its limit. Tidy it now: merge duplicates and drop stale entries.'
  const diff = [header, '- Old entry', '+ New entry', '… 2 more lines']
  expect(noteChange([...diff, advisory].join('\n'))).toEqual({ file, version, change, removed: ['Old entry'], added: ['New entry'], more: '… 2 more lines' })
  expect(noteChange([...diff, 'Unknown line'].join('\n'))).toBe(undefined)
  expect(noteChange([header, advisory, '+ New entry'].join('\n'))).toBe(undefined)
  for (const invalid of [undefined, null, 12]) expect(noteChange([JSON.stringify({ ...meta, change: invalid }), ...diff.slice(1)].join('\n'))).toBe(undefined)
})

test('watched-session summaries use each language’s count forms', () => {
  const before = language()
  const cases = {
    en: ['Watching 1 session', 'Watching 2 sessions'],
    es: ['Siguiendo 1 sesión', 'Siguiendo 2 sesiones'],
    fr: ['Suivi de 1 session', 'Suivi de 2 sessions'],
    zh: ['正在看 1 个会话', '正在看 2 个会话'],
    'zh-Hant': ['正在追蹤 1 個對話', '正在追蹤 2 個對話'],
    ko: ['세션 1개 확인 중', '세션 2개 확인 중'],
    ja: ['1件のセッションを確認中', '2件のセッションを確認中'],
    ru: ['Сеансов под наблюдением: 1', 'Сеансов под наблюдением: 2'],
  } as const
  try {
    for (const lang of Object.keys(cases) as (keyof typeof cases)[]) {
      language.set(lang)
      for (const n of [0, 1, 2, 5, 11, 21, 22, 25, 101]) {
        const expected = cases[lang][n === 1 || lang === 'fr' && n === 0 ? 0 : 1].replace(/\d+/, String(n))
        expect(dodoWords().watching(n)).toBe(expected)
      }
    }
  } finally { language.set(before) }
})

test('Dodo header summaries fit their language budget with two-digit counts', () => {
  const before = language()
  try {
    for (const lang of ['en', 'es', 'fr', 'ru', 'ko', 'zh', 'zh-Hant', 'ja'] as const) {
      language.set(lang)
      const w = dodoWords(), limit = ['zh', 'zh-Hant', 'ja'].includes(lang) ? 15 : 30
      for (const summary of [w.offline, w.waiting, w.dispatching, w.watching(88), w.intro, w.archivedLabel, w.archivedRestore]) {
        expect(summary.replace(/\{[wn]\}/g, '88').length <= limit).toBe(true)
      }
    }
  } finally { language.set(before) }
})

test('Dodo names successful actions, other outcomes and report events without protocol names', () => {
  const w = dodoWords()
  for (const [tool, label] of Object.entries({ sessions_start: 'Started', sessions_list: 'Listed', sessions_send: 'Sent', sessions_read: 'Read', sessions_stop: 'Stopped', interactions_list: 'Checked requests', interactions_respond: 'Answered', events_subscribe: 'Watching', events_unsubscribe: 'Stopped watching', events_emit: 'Queued', memory_write: 'Saved a note', models_list: 'Listed models', sessions_model: 'Changed the model' })) {
    expect(w.action(tool, 'completed')).toBe(label); expect(w.action(tool, 'failed')).toBe('Failed'); expect(w.action(tool, 'in_progress')).toBe('Running')
  }
  expect(['interaction.opened', 'interaction.closed', 'session.turn_end', 'session.report', 'custom.reminder'].map(w.event)).toEqual(['Request opened', 'Request closed', 'Turn ended', 'Report received', 'Update'])
})

test('only a Dodo status refusal means Dodo needs every project', async () => {
  let refusedPhone = false
  linkDodo(new Dsh('http://synthetic.invalid/dsh', 'sample', { fetch: async url => !refusedPhone && String(url).endsWith('/capabilities')
    ? new Response(JSON.stringify({ capabilities: { dodo: true } })) : new Response('', { status: 403 }) }))
  try {
    await refreshDodo(); expect(status().state).toBe('forbidden')
    refusedPhone = true; await refreshDodo(); expect(status().state).toBe('hidden')
  } finally { linkDodo() }
})

const card = { session: 'sample/worker', workspace: 'app', workspace_name: 'Sample project', title: 'Fix login redirect', link: '[Fix login redirect](#dsh-session/sample/worker)' }
for (const tool of ['sessions_list', 'sessions_model']) test(`Dodo's ${tool} keeps a session card when the host adds fields`, () => {
  expect(sessionCards(tool, JSON.stringify({ ...card, model: 'sample/pro', task: 'Investigate retry', task_at: '2026-12-07T00:00:00.000Z', future: { anything: true } }))).toEqual([{ session: card.session }])
})
test('Dodo keeps session cards from before link was added, and session-only start results', () => {
  const { link: _, ...legacy } = card
  expect(sessionCards('sessions_list', JSON.stringify(legacy))).toEqual([{ session: card.session }])
  expect(sessionCards('sessions_start', JSON.stringify({ session: card.session }))).toEqual([{ session: card.session }])
  expect(sessionCards('sessions_start', JSON.stringify({ session: 12, workspace: 'app', title: 'x' }))).toEqual([])
})

test('structured event notices merge across deliveries in the shared chat, never across an answer or owner message', () => {
  for (const dodo of [false, true]) {
    const fold = new Fold({ dodo }); let seq = 0
    const send = (id: string, actor = 'external', group = 'notes', rpcId = 'dodo-inbox-' + id) => fold.apply({ type: 'event', event: { type: 'user/message', seq: seq++, data: { id, source: { kind: 'user', rpcId }, content: [{ type: 'text', text: '[Dodo inbox: 1 events]\n' + JSON.stringify({ event: 'notes.changed', presentation: { group, file: 'MEMORY.md', actor, action: 'changed', time: 1700000000000 } }) }] } } })
    send('a'); send('self', 'dodo'); send('b', 'editor')
    let rows = fold.rows()
    expect(rows.length).toBe(1)
    expect(rows[0]?.kind === 'user' && rows[0].report?.entries?.map(e => e.actor)).toEqual(['external', 'editor'])
    fold.apply({ type: 'event', event: { type: 'assistant/message', seq: seq++, data: { message: { id: 'reply', content: [{ type: 'text', text: 'Done' }] } } } })
    send('c'); send('d', 'external', 'other'); send('owner', 'external', 'notes', 'human')
    rows = fold.rows()
    expect(rows.map(r => r.id)).toEqual(['a', 'reply', 'c', 'd', 'owner'])
    const owner = rows.at(-1)
    expect(owner?.kind === 'user' && owner.text).toContain('[Dodo inbox:')
  }
})

test('legacy note context has unknown provenance and never infers an explicit owner undo', () => {
  const report = inboxReport('[Dodo inbox: 1 events]\n' + JSON.stringify({ event: 'notes.undone', session: 'sample/dodo' }))
  expect(report?.groups).toEqual([{ session: '', events: ['notes.undone'] }])
  expect(report?.entries).toEqual([{ actor: 'unknown', action: 'changed' }])
  const batch = inboxReport('[Dodo inbox: 2 events]\n' + ['external', 'dodo'].map(actor => JSON.stringify({ event: 'notes.changed', presentation: { group: 'notes', file: 'AGENTS.md', actor, action: 'changed', time: 1700000000000 } })).join('\n'))
  expect(batch?.entries).toEqual([{ file: 'AGENTS.md', actor: 'external', action: 'changed', time: 1700000000000 }])
})
test('only a Dodo tool’s structured cards reach the folded and offline history, as IDs alone', async () => {
  const fold = new Fold({ dodo: true })
  const decoy = { ...card, session: 'private/decoy', title: 'private history' }; let seq = 0
  const result = (name: string, ...lines: object[]) => {
    fold.apply({ type: 'event', event: { type: 'tool/call', seq: seq++, data: { callId: name, name } } })
    fold.apply({ type: 'event', event: { type: 'tool/result', seq: seq++, data: { message: { toolCallId: name, content: [{ type: 'text', text: lines.map(l => JSON.stringify(l)).join('\n') }] } } } })
  }
  result('read', decoy); result('sessions_read', decoy, card); result('sessions_list', { session: 12, title: decoy.title }, { ...decoy, session: 'unqualified' }, { ...card, task: 'Retry', task_at: '2026-12-07T00:00:00.000Z', future: true }, card)
  expect(fold.trajectory()[0]?.calls.map(c => c.cards ?? [])).toEqual([[], [{ session: card.session }], [{ session: card.session }]])
  const cache = await OfflineCache.open('sample'); cache.history('dodo', fold.rows()); cache.flush()
  const stored = JSON.stringify((await OfflineCache.open('sample')).chat('dodo')?.rows)
  expect(stored).toContain(card.session)
  for (const secret of [decoy.session, decoy.title, card.title, 'unqualified']) expect(stored).not.toContain(secret)
})

test('only coordinator inbox deliveries compact their body; at most fifty distinct card IDs survive', () => {
  const lines = Array.from({ length: 51 }, (_, i) => JSON.stringify({ event: 'session.turn_end', session: `sample/worker${i}`, workspace: 'private workspace', title: 'private title', detail: 'private detail' }))
  const text = ['[Dodo inbox: 51 events]', ...lines].join('\n')
  const message = (coordinator: boolean, rpcId: string) => {
    const fold = new Fold({ dodo: coordinator })
    fold.apply({ type: 'event', event: { type: 'user/message', seq: 1, data: { id: 'u', source: { kind: 'user', rpcId }, content: [{ type: 'text', text }] } } })
    const r = fold.rows()[0]; if (r?.kind !== 'user') throw Error('Expected a user message'); return r
  }
  const report = message(true, 'dodo-inbox-1')
  expect(report.text).toBe(''); expect(report.report?.groups.filter(g => g.session).length).toBe(50)
  const stored = JSON.stringify(report); expect(stored).not.toContain('private'); expect(stored).not.toContain('sample/worker50')
  for (const row of [message(false, 'dodo-inbox-1'), message(true, 'dodo-prompt'), message(true, 'human')]) { expect(row.text).toBe(text); expect(row.report).toBe(undefined) }
})
