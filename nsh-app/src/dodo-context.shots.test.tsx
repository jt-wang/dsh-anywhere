import { expect, open, test } from 'nsh/test'

test('adjacent file changes form one disclosure with per-change provenance', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'undo-context', open: 'dodo', toast: false, notices: 'group' } }, colorScheme: 'light' })
  await app.waitFor('id:reply >> text:Fix login redirect', { timeout: 90_000 })
  await app.waitFor('text:Instructions and memory: 15 changes')
  expect(app.shows('id:event-notice-detail')).toBe(false)
  try { await app.screenshot('build/shots/01-grouped.png') } catch (e) { if (!String(e).includes('needs a real platform')) throw e }
  await app.press('id:event-notices-toggle')
  await app.waitFor('text:Another program on the computer')
  expect(app.texts().join(' ')).toContain('You, in the editor')
  expect(app.texts().join(' ')).toContain('AGENTS.md changed')
  expect(app.texts().join(' ')).not.toContain('Source not recorded')
  await app.scroll('id:thread', -20_000)
  try { await app.screenshot('build/shots/02-expanded.png') } catch (e) { if (!String(e).includes('needs a real platform')) throw e }
  await app.press('id:event-notices-toggle')
  await app.press('id:reply >> text:Fix login redirect')
  await app.waitFor('id:from-dodo')
  await app.back()
  await app.waitFor('text:Instructions and memory: 15 changes')
}, 180_000)

for (const notices of ['external', 'undo'] as const) test(`single ${notices} file change`, async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'undo-context', open: 'dodo', toast: false, notices } }, colorScheme: 'light' })
  await app.waitFor('id:event-notices-toggle', { timeout: 90_000 })
  await app.waitFor(`text:${notices === 'undo' ? 'MEMORY.md change undone' : 'MEMORY.md changed'}`)
  await app.press('id:event-notices-toggle')
  await app.waitFor(`text:${notices === 'undo' ? 'You, in the editor' : 'Another program on the computer'}`)
  try { await app.screenshot(`build/shots/${notices === 'undo' ? '04-user-undo' : '03-external'}.png`) } catch (e) { if (!String(e).includes('needs a real platform')) throw e }
}, 180_000)

test('read-only history uses the same grouped disclosure', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'readonly', open: 'dodo', toast: false, notices: 'group' } } })
  await app.waitFor('text:Instructions and memory: 15 changes', { timeout: 90_000 })
  await app.press('id:event-notices-toggle')
  await app.waitFor('text:Another program on the computer')
  expect(app.texts().join(' ')).toContain('You, in the editor')
  expect(app.texts().join(' ')).not.toContain('Source not recorded')
}, 180_000)
