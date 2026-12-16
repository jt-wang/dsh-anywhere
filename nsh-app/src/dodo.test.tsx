import { expect, open, test } from 'nsh/test'
import linkCases from '../../host/test/fixtures/dodo-links.json'
const phone = (dodo: string, screen = 'list') => open('../dodo-fixture.tsx', { host: { params: { dodo, open: screen, toast: false } } })

test('session links match the final native TextView document, including footnotes and references', async () => {
  const app = await open('../dodo-links-fixture.tsx')
  await app.waitUntil(() => !!app.storage()['textview-links'])
  expect(JSON.parse(app.storage()['textview-links']!)).toEqual(linkCases.map(c => c.sessions))
})

for (const dodo of ['ready', 'readonly', 'folded-session-links']) test(`${dodo}: preserve incoming Markdown text without client-side deduplication`, async () => {
  const report = 'Started **Build map** — [Build map](#dsh-session/sample/child) and Review route ([Review route](#dsh-session/sample/draft)).'
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo, open: 'dodo', report, toast: false } } })
  if (dodo === 'folded-session-links') { await app.waitFor('id:process'); await app.press('id:process') }
  await app.waitFor('text:Build map')
  const visible = app.texts().join(' ')
  expect((visible.match(/Build map/g) ?? []).length).toBe(2)
  expect((visible.match(/Review route/g) ?? []).length).toBe(2)
  await app.press('text:Build map'); await app.waitFor('text:Check the redirect.')
})

test('the first Dodo intro fills the draft without sending and stays dismissed after reopening', async () => {
  const app = await phone('ready'); await app.waitFor('id:dodo-row-dodo')
  await app.press('id:more'); await app.press('id:menu-dodo-new'); await app.waitFor('id:dodo-row-extra'); await app.press('id:dodo-row-extra')
  await app.waitFor('id:dodo-intro'); expect(app.shows('id:dodo-empty')).toBe(false)
  await app.waitFor('id:dodo-intro >> text:You can turn Dodo off in Settings.')
  await app.waitFor('id:dodo-intro >> text:Ask Dodo to remember a rule, or edit it yourself in ⋯ › Instructions and memory.')
  await app.press('id:dodo-intro-example-0'); expect(app.value('id:composer')).toBe('Fix the login redirect in sample-app')
  await app.press('id:dodo-intro-example-1'); expect(app.value('id:composer')).toBe('Which sessions are waiting for me?')
  await app.press('id:dodo-intro-example-2'); expect(app.value('id:composer')).toBe('From now on, run the tests before reporting back')
  expect(app.storage()['fixture-prompt']).toBe(undefined)
  await app.press('id:dodo-intro-dismiss'); await app.waitFor('id:dodo-empty')
  expect(JSON.parse(app.storage().prefs!).dodoIntroSeen).toBe(true)
  await app.back(); await app.waitFor('id:dodo-row-extra'); await app.press('id:dodo-row-extra'); await app.waitFor('id:dodo-empty')
  expect(app.shows('id:dodo-intro')).toBe(false)
})

for (const mode of ['ready', 'readonly']) test(`${mode}: existing Dodo messages suppress the first intro and remember it`, async () => {
  const app = await phone(mode, 'dodo'); await app.waitFor('text:Check the two sessions.')
  expect(app.shows('id:dodo-intro')).toBe(false)
  expect(JSON.parse(app.storage().prefs!).dodoIntroSeen).toBe(true)
  await app.press('id:chat-more'); await app.press('id:menu-dodo-about'); await app.waitFor('id:dodo-intro')
  const texts = app.texts()
  expect(texts.indexOf('Talk only to Dodo. It starts sessions in your projects, watches them and tells you when one needs you.')).toBeLessThan(texts.indexOf('Check the two sessions.'))
  await app.press('id:dodo-intro-dismiss'); expect(app.shows('id:dodo-intro')).toBe(false)
})

for (const mode of ['ready', 'readonly']) test(`${mode}: an empty Dodo automatically introduces itself`, async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: mode, open: 'dodo', empty: true, toast: false } } })
  await app.waitFor('id:dodo-intro')
  expect(JSON.parse(app.storage().prefs ?? '{}').dodoIntroSeen).not.toBe(true)
  expect(app.shows('id:dodo-intro-example-0')).toBe(mode === 'ready')
})

test('sending in empty Dodo dismisses the intro and About Dodo reopens it above the transcript', async () => {
  const app = await phone('ready'); await app.waitFor('id:dodo-row-dodo')
  await app.press('id:more'); await app.press('id:menu-dodo-new'); await app.waitFor('id:dodo-row-extra'); await app.press('id:dodo-row-extra')
  await app.waitFor('id:dodo-intro')
  await app.type('id:composer', 'Check progress'); await app.press('id:send')
  expect(app.storage()['fixture-prompt']).toBe('extra:Check progress')
  expect(JSON.parse(app.storage().prefs!).dodoIntroSeen).toBe(true)
  expect(app.shows('id:dodo-intro')).toBe(false)
  await app.press('id:chat-more'); await app.waitFor('id:menu-dodo-about >> text:About Dodo'); await app.press('id:menu-dodo-about')
  await app.waitFor('id:thread >> id:dodo-intro'); await app.press('id:dodo-intro-dismiss')
  expect(app.shows('id:dodo-intro')).toBe(false)
})

test('read-only Dodo shows the intro without write actions', async () => {
  const app = await phone('readonly', 'dodo'); await app.waitFor('id:dodo-readonly')
  await app.press('id:chat-more'); await app.press('id:menu-dodo-about'); await app.waitFor('id:dodo-intro')
  await app.waitFor('id:dodo-intro >> text:Only you can approve. Dodo never approves for you.')
  await app.waitFor('id:dodo-intro >> text:Ask Dodo to remember a rule.')
  expect(app.shows('id:dodo-intro >> text:Ask Dodo to remember a rule, or edit it yourself in ⋯ › Instructions and memory.')).toBe(false)
  for (const i of [0, 1, 2]) expect(app.shows(`id:dodo-intro-example-${i}`)).toBe(false)
  expect(app.shows('text:You can turn Dodo off in Settings.')).toBe(false)
  await app.press('id:dodo-intro-dismiss'); expect(app.shows('id:dodo-intro')).toBe(false)
  await app.press('id:chat-more'); await app.waitFor('id:menu-dodo-about >> text:About Dodo')
  await app.waitFor('id:menu-notes >> text:Instructions and memory')
  expect(app.count('id:header-menu >> role:menuitem')).toBe(3)
  await app.press('id:menu-dodo-about'); await app.waitFor('id:dodo-intro')
  expect(app.shows('id:dodo-intro-example-0')).toBe(false)
  await app.press('id:dodo-intro-dismiss'); expect(app.shows('id:dodo-intro')).toBe(false)
})

for (const mode of ['ready', 'readonly', 'offline', 'computer-offline']) test(`${mode}: current Dodo is checked in the switcher`, async () => {
  const app = await phone(mode, 'dodo'); await app.waitFor('id:dodo-switch')
  if (mode.includes('offline')) {
    await app.waitFor('id:dodo-header >> text:Desktop not connected'); await app.press('id:chat-more'); await app.waitFor('id:menu-rename')
    expect(app.shows('id:menu-archive')).toBe(false); await app.press('id:chat-more')
  }
  expect(app.shows('id:dodo-header-name')).toBe(false)
  expect(app.shows('id:dodo-new')).toBe(mode === 'ready')
  await app.press('id:dodo-switch'); await app.waitFor('id:action-dodo-on'); expect(app.count('id:action-sheet >> role:button')).toBe(1)
})
test('switching Dodo replaces the chat, with previews ordered by last use', async () => {
  const app = await phone('multi-three', 'dodo'); await app.waitFor('id:dodo-header >> text:Dodo')
  await app.waitFor('id:dodo-header >> id:dodo-header-name'); await app.waitFor('id:dodo-header >> text:Release checks')
  await app.press('label:Switch Dodo conversation, Release checks')
  await app.waitFor('id:action-extra >> text:Outline the next milestone'); await app.waitFor('id:action-dodo-on')
  const previews = ['Latest update', 'Review the release checklist', 'Outline the next milestone']
  expect(app.texts().filter(t => previews.includes(t))).toEqual(previews)
  await app.press('id:action-extra'); await app.waitFor('id:dodo-empty'); await app.waitFor('id:dodo-header >> text:Dodo')
  await app.waitFor('id:dodo-header >> id:dodo-header-name'); await app.waitFor('id:dodo-header >> text:Planning')
  await app.back(); await app.waitFor('id:dodo-row-dodo'); expect(app.shows('id:dodo-switch')).toBe(false)
})
test('a long conversation name is shown alongside Dodo', async () => {
  const app = await phone('multi-long-name', 'dodo'); await app.waitFor('id:dodo-header >> text:Dodo')
  await app.waitFor('id:dodo-header >> text:Release readiness and follow-up for next week’s launch')
})
for (const width of [320, 390, 440]) test(`long Dodo title at ${width} pt keeps the switcher and right buttons usable`, async () => {
  const app = await open('../dodo-fixture.tsx', { width, height: 844, host: { params: { dodo: 'multi-long-name', open: 'dodo', toast: false, contextPercent: 100, watched: 1 } } })
  await app.waitFor('id:activity-context')
  await app.waitFor('id:dodo-header >> text:Watching 1 session')
  await app.press('id:activity'); await app.waitFor('id:activity-panel'); await app.press('id:activity')
  await app.press('id:chat-more'); await app.waitFor('id:menu-rename'); await app.press('id:chat-more')
  await app.press('id:dodo-switch'); await app.waitFor('id:action-extra')
})
test('a new Dodo shows only Dodo until DSH titles its first message', async () => {
  const app = await phone('multi-idle', 'dodo'); await app.waitFor('id:reply')
  await app.waitFor('id:dodo-new'); await app.press('id:dodo-new'); await app.waitFor('id:dodo-empty')
  await app.waitFor('id:dodo-header >> text:Dodo'); expect(app.shows('id:dodo-header-name')).toBe(false)
  await app.press('id:dodo-switch'); await app.waitFor('id:action-third-on'); await app.waitFor('id:action-third >> text:Dodo')
  expect(app.storage()['fixture-new-conversation']).toBe('1')
  await app.press('id:action-third'); await app.waitFor('id:action-sheet', { state: 'gone' })
  await app.type('id:composer', 'Review the release checklist'); await app.press('id:send')
  expect(app.storage()['fixture-prompt']).toBe('third:Review the release checklist')
  await app.host.send('fixture.autotitle', {}); await app.waitFor('id:dodo-header >> text:Release checks'); expect(app.shows('id:dodo-header-name')).toBe(true)
  await app.press('id:dodo-switch'); await app.waitFor('id:action-third >> text:Release checks'); await app.waitFor('id:action-dodo >> text:Dodo')
  await app.press('id:action-dodo'); await app.waitFor('id:reply'); await app.waitFor('id:dodo-header >> text:Dodo')
  expect(app.shows('id:dodo-header-name')).toBe(false)
})
test('an older companion opens the new conversation without returning its ID', async () => {
  const app = await phone('old-new-conversation', 'dodo'); await app.waitFor('id:reply')
  await app.waitFor('id:dodo-new'); await app.press('id:dodo-new'); await app.waitFor('id:dodo-empty')
  await app.press('id:dodo-switch'); await app.waitFor('id:action-extra-on')
  expect(app.storage()['fixture-new-conversation']).toBe('1')
})
test('several new conversations on an older companion prompt a choice without resending', async () => {
  const app = await phone('old-new-conversation-ambiguous', 'dodo'); await app.waitFor('id:dodo-new'); await app.press('id:dodo-new')
  await app.waitFor('id:action-sheet >> text:Conversation created. Tap the title to choose it.')
  expect(app.storage()['fixture-new-conversation']).toBe('1')
})
test('renaming the only Dodo shows the new name immediately', async () => {
  const app = await phone('ready', 'dodo'); await app.waitFor('id:reply')
  await app.press('id:chat-more'); await app.press('id:menu-rename'); await app.waitFor('id:rename')
  await app.clear('id:rename'); await app.type('id:rename', 'Pinned follow-up'); await app.press('id:save-title')
  await app.waitFor('id:dodo-header >> text:Pinned follow-up'); expect(app.shows('id:dodo-header-name')).toBe(true)
  await app.waitFor('id:dodo-header >> text:Dodo')
  await app.press('id:dodo-switch'); await app.waitFor('id:action-dodo >> text:Pinned follow-up')
})
test('archiving Dodo opens the remaining chat, then returns to Restore', async () => {
  const app = await phone('multi-idle', 'dodo'); await app.waitFor('id:dodo-switch')
  for (const id of ['dodo', 'extra']) {
    await app.press('id:chat-more'); await app.waitFor('id:menu-archive'); expect(app.shows('id:menu-pin') || app.shows('id:menu-fork')).toBe(false)
    await app.press('id:menu-archive'); await app.waitFor(id === 'dodo' ? 'id:dodo-empty' : 'text:Archived. Tap to restore'); expect(app.storage()['fixture-archive']).toBe(id)
    if (id === 'dodo') await app.waitFor('id:dodo-header >> text:Planning')
  }
})
test('ordinary chat menu still offers fork and pin', async () => {
  const app = await phone('ready','child'); await app.waitFor('id:from-dodo'); await app.press('id:chat-more'); await app.waitFor('id:menu-fork'); expect(app.shows('id:menu-pin')).toBe(true)
})
for (const [mode, summary] of [['idle', 'Not watching any sessions'], ['dispatching', 'Dispatching, 2 watched']]) test(`${mode}: the Dodo entry shows its current activity`, async () => {
  const app = await phone(mode); await app.waitFor(`id:dodo-row-dodo >> text:${summary}`)
  expect(app.shows('id:dodo-row-dodo >> id:dodo-running')).toBe(mode === 'dispatching')
})
for (const mode of ['archived', 'archived-explicit-workspace-id']) test(`${mode}: the Dodo conversation returns after confirming Restore`, async () => {
  const app = await phone(mode); await app.waitFor('id:dodo-row-dodo >> text:Archived. Tap to restore')
  await app.press('id:dodo-row-dodo'); await app.waitFor('id:action-unarchive >> text:Restore')
  expect(app.storage()['fixture-unarchive']).toBe(undefined)
  await app.press('id:action-unarchive'); await app.waitFor('id:dodo-row-dodo >> text:Not watching any sessions')
  expect(app.storage()['fixture-unarchive']).toBe('dodo')
})
for (const mode of ['ready', 'readonly', 'explicit-workspace-id']) test(`${mode}: Dodo is pinned but has no project folder`, async () => {
  const app = await phone(mode); await app.waitFor('id:dodo-row-dodo'); await app.waitFor('id:workspace-group-h:sample-app')
  expect(app.shows('id:workspace-group-h:private')).toBe(false)
  expect(app.shows('id:workspace-group-h:sample-app >> id:folder-chevron')).toBe(true)
})
test('owner list recognises the Dodo-only workspace before status arrives', async () => {
  const app = await phone('pending-status'); await app.waitFor('id:workspace-group-h:sample-app'); await app.waitFor('id:session-child')
  expect(app.shows('id:dodo-row-dodo')).toBe(false)
  expect(app.shows('id:workspace-group-h:private')).toBe(false)
})
test('Dodo is first; expanded actions and the approval link to their source sessions', async () => {
  const app = await open('../dodo-fixture.tsx', { platform: 'ios', host: { params: { dodo: 'ready', toast: false } } }); await app.waitFor('id:dodo-row-dodo >> id:dodo-mark'); await app.waitFor('id:dodo-row-dodo >> text:1 waiting for you, 2 watched')
  expect(app.shows('id:attention-banner')).toBe(false)
  expect(app.shows('id:dodo-row-dodo')).toBe(true)
  expect(app.shows('id:sessions >> id:dodo-row-dodo')).toBe(false)
  expect(app.shows('id:session-dodo')).toBe(false)
  await app.press('id:dodo-row-dodo'); await app.waitFor('id:allow'); await app.waitFor('id:process')
  expect(app.shows('id:from-dodo')).toBe(false)
  expect(app.shows('text:Called tools 2')).toBe(true)
  expect(app.shows('id:dodo-link-child')).toBe(false)
  expect(app.shows('id:approval-sample-approval >> id:dodo-link-draft')).toBe(true)
  expect(app.count('id:approval-sample-approval >> text:Waiting for you')).toBe(1)
  await app.press('id:process'); await app.waitFor('id:step-list')
  expect(app.shows('id:step-start >> text:Started')).toBe(true)
  expect(app.shows('id:step-list >> text:Listed')).toBe(true)
  expect(app.shows('id:step-start >> id:dodo-running')).toBe(true)
  expect(app.count('id:step-start >> id:dodo-link-child')).toBe(1)
  expect(app.count('id:step-list >> id:dodo-link-draft')).toBe(1)
  expect(app.shows('id:step-list >> id:dodo-link-child')).toBe(false)
  expect(app.shows('id:dodo-card-child') || app.shows('id:dodo-card-draft')).toBe(false)
  await app.press('id:dodo-link-child'); await app.waitFor('id:from-dodo'); await app.back(); await app.waitFor('id:allow')
  await app.press('id:approval-sample-approval >> id:dodo-link-draft'); await app.waitFor('label:Message DSH'); await app.waitFor('id:approval-sample-approval')
})
test('the fixed Dodo entry stays above search results and their empty state', async () => {
  const app = await phone('ready'); await app.waitFor('id:dodo-row-dodo')
  await app.type('id:search', 'redirect'); await app.waitFor('id:session-child'); expect(app.shows('id:dodo-row-dodo')).toBe(true)
  await app.type('id:search', 'no such chat'); await app.waitFor('text:No chats match'); expect(app.shows('id:dodo-row-dodo')).toBe(true)
})
test('the watching list opens sessions and stopping one updates the same header', async () => {
  const app = await phone('ready', 'dodo'); await app.waitFor('id:dodo-watching')
  await app.press('id:dodo-watching'); await app.waitFor('id:watched-child')
  await app.waitFor('id:watched-child >> text:sample-app')
  await app.press('id:watched-child'); await app.waitFor('text:Check the redirect.')
  await app.back(); await app.waitFor('id:dodo-header'); expect(app.shows('id:watched-child')).toBe(false)
  await app.press('id:dodo-watching'); await app.press('id:unwatch-draft')
  await app.waitUntil(() => !app.shows('id:watched-draft'))
  expect(app.storage()['fixture-unwatch']).toBe('sample/dodo:sample/draft')
  await app.press('id:unwatch-child'); await app.waitFor('id:watching-empty')
  await app.back(); await app.waitFor('id:dodo-watching'); expect(app.shows('id:allow')).toBe(false)
  await app.press('id:reply >> text:Fix login redirect'); await app.waitFor('text:Check the redirect.')
  await app.back(); await app.waitFor('id:reply >> text:Fix login redirect')
})

test('the watching list uses the confirmed explicit workspace name without registry membership', async () => {
  const app = await phone('explicit-watching', 'dodo'); await app.waitFor('id:dodo-watching')
  await app.press('id:dodo-watching')
  await app.waitFor('id:watched-child >> text:Configured project')
  expect(app.shows('id:watched-child >> text:sample-app')).toBe(false)
})

test('the watching list shows offline instead of stale sessions', async () => {
  const app = await phone('ready', 'dodo'); await app.waitFor('id:dodo-watching')
  await app.press('id:dodo-watching'); await app.waitFor('id:watched-child')
  await app.host.send('fixture.disconnect', {})
  await app.waitFor('id:watching-offline'); expect(app.shows('id:watched-child')).toBe(false)
})

test('a session link in a Dodo reply opens the worker and Back returns to Dodo', async () => {
  const app = await phone('ready', 'dodo'); await app.waitFor('id:reply >> text:Fix login redirect')
  await app.press('id:reply >> text:Fix login redirect'); await app.waitFor('id:from-dodo')
  await app.back(); await app.waitFor('label:Ask Dodo to start or check work'); await app.waitFor('id:reply >> text:Fix login redirect')
})
test('read-only Dodo opens only visible same-host explicit links and returns without a relay', async () => {
  const app = await phone('readonly-session-links', 'dodo')
  await app.waitFor('id:dodo-readonly')
  for (const title of ['Unknown session', 'Other computer', 'Archived worker']) {
    const text = `id:reply >> text:${title}`
    await app.waitFor(text); await expect(() => app.press(text)).rejects.toThrow('press')
  }
  await app.press('id:reply >> text:Open redirect worker'); await app.waitFor('text:Check the redirect.')
  expect(app.shows('id:composer')).toBe(false)
  await app.back(); await app.waitFor('id:reply >> text:Open redirect worker'); await app.waitFor('id:dodo-header')
  expect(app.shows('id:composer')).toBe(false); expect(app.storage()['fixture-relay']).toBe(undefined)
})
test('Dodo replies show unknown and foreign session links as plain text', async () => {
  const app = await phone('session-links', 'dodo')
  for (const title of ['Unknown session', 'Other computer']) {
    const text = `id:reply >> text:${title}`
    await app.waitFor(text); await expect(() => app.press(text)).rejects.toThrow('press')
  }
})
test('a folded Dodo reply opens only known same-host sessions', async () => {
  const app = await phone('folded-session-links', 'dodo'); await app.waitFor('id:process')
  const link = 'text:Open redirect worker'
  expect(app.shows(link)).toBe(false)
  await app.press('id:process'); await app.waitFor(link)
  for (const title of ['Unknown session', 'Other computer']) {
    const text = `text:${title}`
    await app.waitFor(text); await expect(() => app.press(text)).rejects.toThrow('press')
  }
  await app.press(link); await app.waitFor('id:from-dodo')
  await app.back(); await app.waitFor('label:Ask Dodo to start or check work'); await app.waitFor('id:process')
})
test('the composer names Dodo only in the coordinator chat', async () => {
  const app = await phone('ready'); await app.waitFor('id:dodo-row-dodo'); await app.press('id:dodo-row-dodo'); await app.waitFor('id:composer')
  expect(app.shows('text:Ask Dodo to start or check work')).toBe(true)
  expect(app.shows('label:Ask Dodo to start or check work')).toBe(true)
  await app.waitFor('id:dodo-header >> text:1 waiting for you')
  await app.type('id:composer', 'Check progress'); await app.press('id:send'); expect(app.storage()['fixture-prompt']).toBe('dodo:Check progress')
  await app.waitFor('id:process'); await app.press('id:process'); await app.press('id:dodo-link-child'); await app.waitFor('id:from-dodo')
  expect(app.shows('text:Message DSH')).toBe(true)
  expect(app.shows('label:Message DSH')).toBe(true)
  expect(app.shows('id:dodo-header')).toBe(false)
})
test('a new Dodo conversation becomes the single entry and opens the empty chat', async () => {
  const app = await phone('ready'); await app.waitFor('id:dodo-row-dodo'); await app.press('id:more'); await app.waitFor('text:New Dodo conversation'); await app.press('id:menu-dodo-new'); await app.waitFor('id:dodo-row-extra >> text:Dodo'); expect(app.storage()['fixture-new-conversation']).toBe('1')
  expect(app.count('id:dodo-mark')).toBe(1)
  await app.waitFor('id:dodo-row-extra >> text:1 waiting for you, 2 watched'); await app.press('id:dodo-row-extra'); await app.waitFor('id:dodo-header >> text:Nothing running'); await app.waitFor('id:dodo-intro-dismiss'); await app.press('id:dodo-intro-dismiss'); await app.waitFor('id:dodo-empty >> text:Dodo')
  await app.waitFor('id:dodo-empty >> text:Dodo starts sessions in your projects, watches them and tells you when one needs you.')
  for (const place of ['header', 'empty']) expect(app.shows(`id:dodo-${place} >> id:dodo-mark >> id:dodo-idle`)).toBe(true)
})
test('one Dodo entry counts distinct sessions watched by either conversation', async () => {
  const app = await phone('multi-waiting'); await app.waitFor('id:dodo-row-dodo >> text:1 waiting for you, 3 watched')
  expect(app.count('id:dodo-mark')).toBe(1)
})
test('the newest chat preview stays out of its header', async () => {
  const app = await phone('multi-idle'); await app.waitFor('id:dodo-row-dodo >> text:Latest update')
  expect(app.count('id:dodo-mark')).toBe(1)
  await app.press('id:dodo-row-dodo'); await app.waitFor('id:dodo-header >> text:Nothing running')
  expect(app.shows('id:dodo-header >> text:Latest update')).toBe(false)
})
test('headers count their own workers while the Chats entry counts both conversations', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'multi-idle', watched: 1, watchedBy: 'extra' } } })
  await app.press('id:dodo-row-dodo'); await app.waitFor('id:dodo-header >> text:Nothing running')
  await app.press('id:dodo-switch'); await app.press('id:action-extra'); await app.waitFor('id:dodo-header >> text:Watching 1 session')
  await app.back(); await app.waitFor('id:dodo-row-dodo >> text:Watching 1 session')
})
test('a read-only phone shows no entry for archived Dodo', async () => {
  const app = await phone('readonly-archived'); await app.waitFor('id:session-draft')
  expect(app.count('id:dodo-mark')).toBe(0)
})
test('read-only Dodo opens live snapshots without a composer or decisions', async () => {
  const app = await phone('readonly'); await app.waitFor('id:dodo-row-dodo'); await app.press('id:more'); await app.waitFor('id:menu-settings'); expect(app.shows('id:menu-dodo-new')).toBe(false); await app.press('id:menu-settings'); await app.back(); await app.press('id:dodo-row-dodo')
  await app.waitFor('id:dodo-readonly'); await app.waitFor('text:Check the two sessions.'); expect(app.shows('id:composer')).toBe(false); expect(app.shows('id:allow')).toBe(false)
  expect(app.shows('id:dodo-header >> id:dodo-mark')).toBe(true)
  const reply = 'text:The redirect fix is running. The release notes need your approval.'
  await app.waitFor(reply); await expect(() => app.press(reply)).rejects.toThrow('press')
  await app.press('id:process'); await app.waitFor('text:Started'); expect(app.shows('text:Listed')).toBe(true); expect(app.shows('id:dodo-link-child') || app.shows('id:dodo-link-draft')).toBe(false)
  await app.press('id:dodo-report'); await app.waitFor('id:dodo-link-child'); expect(app.count('id:dodo-link-child')).toBe(1)
  expect(app.texts().join(' ')).not.toContain('Sample report detail')
  await app.press('id:dodo-link-child'); await app.waitFor('text:Check the redirect.'); expect(app.shows('id:composer')).toBe(false)
  expect(app.shows('text:From Dodo')).toBe(true); expect(app.storage()['fixture-relay']).toBe(undefined)
})
test('scoped phone explains access without revealing coordinator sessions', async () => { const app = await phone('forbidden'); await app.waitFor('text:Needs every project. Ask the owner to turn on Allow changes for this phone in DSH Desktop › Settings › DSH Anywhere.'); expect(app.shows('id:dodo-row-dodo')).toBe(false) })
for (const mode of ['readonly', 'readonly-old']) test(`${mode}: both catalog pages, project and waiting row, without a relay`, async () => {
  const app = await phone(mode); await app.waitFor('id:session-draft'); await app.waitFor('id:session-child'); await app.waitFor('text:Sample project'); await app.waitFor('id:needs-you')
  expect(app.texts().some(t => t.startsWith('Connected'))).toBe(true)
  expect(/isn’t answering|can’t reach/i.test(app.texts().join(' '))).toBe(false)
  await app.press('id:session-child'); await app.waitFor('text:From Dodo'); expect(app.shows('id:composer')).toBe(false); expect(app.storage()['fixture-relay']).toBe(undefined)
})
test('live inbox expands to event names and one link per source', async () => {
  const app = await phone('report', 'dodo'); await app.waitFor('text:Reports 2'); expect(app.shows('id:dodo-link-child')).toBe(false); await app.press('id:dodo-report'); await app.waitFor('id:dodo-link-child')
  expect(app.texts()).toContain('Turn ended, Report received'); expect(app.count('id:dodo-link-child')).toBe(1)
  expect(app.texts().join(' ')).not.toContain('Earlier title'); expect(app.texts().join(' ')).not.toContain('Sample report detail')
})
for (const [button, panel] of [['chat-more','header-menu'], ['controls-open','controls']]) test(`Dodo fixture opens ${panel} with approval and composer`, async () => {
  const app = await phone('ready','dodo'); await app.waitFor('id:allow'); await app.type('id:composer', 'Draft'); await app.press(`id:${button}`); await app.waitFor(`id:${panel}`)
})
test('opening directly from the fixture works on the linked phone', async () => { const app = await phone('ready', 'child'); await app.waitFor('id:from-dodo') })
test('offline shows one saved-copy notice and disables the Dodo action', async () => {
  const app = await phone('offline'); await app.waitFor('id:saved-copy')
  expect(app.texts().filter(t => t.startsWith('Saved copy ·')).length).toBe(1)
  await app.waitFor('id:dodo-row-dodo >> text:Desktop not connected')
  expect(app.shows('id:dodo-row-dodo >> id:dodo-running')).toBe(false)
  await app.press('id:more'); await app.waitFor('id:menu-settings'); expect(app.shows('id:menu-dodo-new')).toBe(false)
})
test('computer outage keeps saved Dodo rows until the computer recovers', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'computer-offline', recoverMs: 10000, toast: false } } }); await app.waitFor('text:Your computer isn’t answering', { timeout: 10000 }); await app.waitFor('id:saved-copy'); expect(app.shows('id:dodo-row-dodo')).toBe(true)
  await app.wait(8000); expect(app.shows('text:Your computer isn’t answering') && app.shows('id:saved-copy')).toBe(true)
  await app.press('id:more'); await app.waitFor('id:menu-settings'); expect(app.shows('id:menu-dodo-new')).toBe(false)
  await app.waitFor('id:saved-copy', { state: 'gone' }); await app.waitFor('id:menu-dodo-new'); await app.press('id:menu-dodo-new'); await app.waitFor('id:dodo-row-extra >> text:Dodo')
})
test('a cold offline launch hides cached Dodo sessions until the computer reports ready again', async () => {
  const warm = await open('../dodo-fixture.tsx', { host: { params: { dodoEnabled: false, toast: false } } })
  await warm.waitFor('id:session-child'); await warm.host.send('app.state', { active: false })
  await warm.waitUntil(() => (warm.storage()['offline-v1'] ?? '').includes('"agentPreset":"dodo"'))
  const cold = await open('../dodo-fixture.tsx', { storage: warm.storage(), host: { params: { dodo: 'cold-offline', toast: false } } })
  await cold.waitFor('id:saved-copy'); await cold.waitFor('id:session-child')
  expect(cold.shows('id:dodo-row-dodo')).toBe(false)
  expect(cold.shows('id:session-dodo')).toBe(false)
  await cold.host.send('fixture.recover', {}); await cold.waitFor('id:dodo-row-dodo >> text:1 waiting for you, 2 watched')
  const restarted = await open('../dodo-fixture.tsx', { storage: cold.storage(), host: { params: { dodo: 'cold-offline', toast: false } } })
  await restarted.waitFor('id:saved-copy'); await restarted.waitFor('id:dodo-row-dodo >> text:Desktop not connected')
})
for (const first of ['status', 'settings']) test(`${first} first: off status wins over stale settings on screen and after offline restart`, async () => {
  const origin = 'http://127.0.0.1:40001/dsh'
  const handlers = { 'link.state': { paired: true, origin, token: 'synthetic-device-token', cacheId: 'synthetic-header' }, 'network.state': { online: true }, 'app.state': { active: true } }
  const rpc = (value: unknown, delay = 0) => ({ body: { result: { ok: true, value } }, delay })
  const warm = await open('./fixtures/connected/App.tsx', { clock: {}, host: { handlers }, network: {
    'GET http://127.0.0.1:40001/v1/capabilities': { body: { capabilities: { control: true, dodo: true, dodoSettings: true } } },
    [`POST ${origin}/api/session/list`]: rpc({ items: [{ sessionId: 's1', updatedAt: 2 }, { sessionId: 'dodo', updatedAt: 1, projections: { values: { agentPreset: 'dodo' } } }] }),
    [`POST ${origin}/companion/dodo/settings`]: rpc({ enabled: true }, first === 'settings' ? 0 : 1000),
    [`POST ${origin}/companion/dodo/status`]: rpc({ state: 'off' }, first === 'status' ? 0 : 1000),
  } })
  await warm.waitFor('id:session-s1'); await warm.press('id:more'); await warm.press('id:menu-settings')
  await warm.waitUntil(() => JSON.parse(warm.storage()['offline-v1'] ?? '{}').dodoEnabled === (first === 'settings'))
  await warm.clock.runFor(3000); await warm.waitUntil(() => warm.enabled('id:dodo-enabled'))
  await warm.host.send('app.state', { active: false }); await warm.waitUntil(() => (warm.storage()['offline-v1'] ?? '').includes('"agentPreset":"dodo"'))
  const storage = warm.storage()
  await warm.press('id:dodo-enabled') // An off switch requests on. Restart from the cache captured before the tap.
  const writes = warm.requests().filter(r => r.url.endsWith('/dodo/settings')).map(r => JSON.parse(r.body!).payload.args.enabled).filter(v => v !== undefined)
  const cold = await open('../dodo-fixture.tsx', { storage, host: { params: { dodo: 'cold-offline', toast: false } } })
  await cold.waitFor('id:saved-copy'); await cold.waitFor('id:session-s1')
  expect({ writes, entries: cold.count('id:dodo-row-dodo') + cold.count('id:session-dodo') }).toEqual({ writes: [true], entries: 0 })
})
test('a cold offline launch opens the saved Dodo conversation without live status', async () => {
  const warm = await phone('multi-waiting'); await warm.waitFor('id:dodo-row-dodo >> text:1 waiting for you, 3 watched')
  await warm.press('id:dodo-row-dodo'); await warm.waitFor('text:Check the two sessions.'); await warm.host.send('app.state', { active: false })
  await warm.waitUntil(() => (warm.storage()['offline-v1'] ?? '').includes('Check the two sessions.'))
  const cold = await open('../dodo-fixture.tsx', { storage: warm.storage(), host: { params: { dodo: 'cold-offline', toast: false } } })
  await cold.waitFor('id:saved-copy'); await cold.waitFor('id:dodo-row-dodo >> text:Desktop not connected')
  expect(cold.shows('id:dodo-row-dodo >> id:dodo-idle')).toBe(true)
  await cold.press('id:dodo-row-dodo'); await cold.waitFor('text:Check the two sessions.')
  await cold.press('id:dodo-switch'); await cold.waitFor('id:action-dodo-on'); await cold.waitFor('id:action-extra >> text:Planning')
})
test('read-only catalog failure and recovery update the connection without a relay', async () => {
  const app = await phone('readonly'); await app.waitFor('id:session-draft'); await app.host.send('fixture.disconnect', {})
  await app.waitFor('text:Your computer isn’t answering', { timeout: 10000 }); expect(app.shows('id:saved-copy')).toBe(true)
  await app.host.send('fixture.recover', {}); await app.waitFor('id:saved-copy', { state: 'gone' }); expect(app.texts().some(t => t.startsWith('Connected'))).toBe(true)
  expect(app.storage()['fixture-relay']).toBe(undefined)
})
for (const [mode, message] of [['old-companion', 'Update DSH Anywhere'], ['unsupported', 'For Dodo, update DSH Desktop on your computer.']]) test(`${mode}: explain which update is needed`, async () => {
  const app = await phone(mode); await app.waitFor(`text:${message}`); expect(app.shows('id:dodo-row-dodo')).toBe(false)
  await app.press('id:more'); await app.waitFor('id:menu-settings'); expect(app.shows('id:menu-dodo-new')).toBe(false)
})
test('read-only search reaches the 501st chat', async () => {
  const app = await phone('readonly-large'); await app.waitFor('id:search'); await app.type('id:search', 'Catalog chat 501'); await app.waitFor('id:session-sample-501')
})
test('read-all with only project A configured opens the private Dodo snapshot', async () => {
  const app = await phone('readonly-explicit-A'); await app.waitFor('id:dodo-row-dodo'); await app.press('id:dodo-row-dodo'); await app.waitFor('text:Check the two sessions.')
  expect(app.shows('id:dodo-readonly')).toBe(true); expect(app.storage()['fixture-relay']).toBe(undefined)
})
for (const mode of ['tool-outcomes', 'readonly-tool-outcomes']) test(`${mode}: the rail distinguishes failed and unfinished calls from successful actions without links`, async () => {
  const app = await phone(mode, 'dodo'); await app.waitFor('id:process'); await app.press('id:process'); await app.waitFor('text:Saved a note')
  expect(app.shows('text:Queued')).toBe(true)
  expect(app.shows('text:Failed') && app.shows('text:Running')).toBe(true); expect(app.shows('text:Stopped') || app.shows('text:Sent')).toBe(false)
})
for (const code of [403, 404]) test(`snapshot ${code}: explain the refusal and recover on the same read-only phone`, async () => {
  const app = await phone(`readonly-refused-${code}`); await app.waitFor('id:dodo-row-dodo'); await app.press('id:dodo-row-dodo')
  const line = code === 403 ? 'Needs every project' : 'Deleted'
  await app.waitFor('id:action-sheet'); const body = app.texts().join(' ')
  if (code === 403) expect(body).toContain('Ask the owner to turn on Allow changes for this phone in DSH Desktop › Settings › DSH Anywhere.')
  else { expect(body).toContain('Deleted'); expect(body).not.toContain('Allow changes'); expect(body).not.toContain('Needs every project') }
  await app.back(); await app.waitFor(`id:dodo-row-dodo >> text:${line}`)
  await app.host.send('fixture.snapshot-readable', {}); await app.press('id:more'); await app.press('id:menu-settings'); await app.back()
  await app.press('id:dodo-row-dodo'); await app.waitFor('text:Check the two sessions.'); expect(app.shows('id:dodo-readonly')).toBe(true); expect(app.shows('id:composer')).toBe(false); expect(app.storage()['fixture-relay']).toBe(undefined)
  await app.back(); await app.waitFor('id:dodo-row-dodo >> text:1 waiting for you, 2 watched')
})
test('Android: allow the watched approval while typing without dragging the thread', async () => {
  const app = await open('../dodo-fixture.tsx', { platform: 'android', host: { params: { dodo: 'ready', open: 'dodo', toast: false } } }); await app.waitFor('id:allow')
  await app.waitFor('text:Check the two sessions.') // the approval can arrive before the opening chat snapshot
  await app.type('id:composer', 'Draft'); await app.keyboard.press('a'); expect(app.value('id:composer')).toBe('Drafta')
  // Headless NSH has a hardware keyboard; reserve the space of a software keyboard.
  await app.setViewport(390, 480)
  expect(app.shows('id:reject')).toBe(true); await app.press('id:allow'); await app.waitFor('id:allow', { state: 'gone' })
  expect(app.storage()['fixture-answer']).toBe('1:sample-approval:allowed-once'); expect(app.value('id:composer')).toBe('Drafta')
})
