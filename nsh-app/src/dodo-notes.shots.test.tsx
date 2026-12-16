import { expect, open, test } from 'nsh/test'
import { MEMORY_LIMIT } from '../../host/src/dodo-limits.ts'

const geometryEvent = 'fixture.notes-geometry'
type Geometry = { keyboardHeight: number; keyboardTop: number; footerBottom: number | null }

for (const scheme of ['light', 'dark'] as const) test(`Dodo notes and conversation changes, ${scheme}`, async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'idle', open: 'dodo', toast: false, notes: 'conflict' } }, colorScheme: scheme })
  const shot = async (state: string) => {
    try { await app.screenshot(`build/shots/notes-${state}-${scheme}.png`); return true } catch (e) {
      if (!String(e).includes('needs a real platform')) throw e
      return false
    }
  }
  await app.waitFor('id:chat-more', { timeout: 90_000 })
  await app.waitFor('id:notes-change-memory-change')
  expect(app.shows('text:Updated memory')).toBe(true)
  const device = scheme === 'light' && await shot('chat-row')
  if (scheme === 'dark') {
    await app.press('id:chat-more'); await app.waitFor('id:menu-notes'); await shot('menu')
    await app.press('id:chat-more')
  }
  await app.press('id:notes-change-memory-change'); await app.waitFor('id:notes-undo')
  expect(app.shows('text:− Prefers detailed reports.')).toBe(true)
  expect(app.shows('text:+ Prefers short reports.')).toBe(true)
  if (scheme === 'light') await shot('change-sheet')
  await app.press('id:notes-open'); await app.waitFor('id:notes-editor')
  if (scheme === 'dark') {
    await app.press('id:notes-tab-instructions')
    const reader = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'readonly', open: 'dodo', toast: false, notes: 'sample' } }, colorScheme: scheme })
    await reader.waitFor('id:dodo-readonly', { timeout: 90_000 })
    await reader.press('id:chat-more'); await reader.waitFor('id:menu-notes'); await reader.press('id:menu-notes')
    await reader.waitFor('id:notes-readonly'); await reader.waitFor('id:notes-editor')
    expect(reader.shows('id:notes-save')).toBe(false)
    expect(reader.shows('id:notes-undo-last')).toBe(false)
    try { await reader.screenshot('build/shots/notes-readonly-dark.png') } catch (e) {
      if (!String(e).includes('needs a real platform')) throw e
    }
  } else {
    expect(app.value('id:notes-editor')).toContain('Prefers short reports.')
    await app.type('id:notes-editor', ' Sample edit.')
    expect(app.value('id:notes-editor')).toContain('Sample edit.')
    const used = Math.round([...app.value('id:notes-editor')!].length / MEMORY_LIMIT * 100)
    expect(app.shows(`id:notes-usage >> text:Memory ${used}% used`)).toBe(true)
    let geometry: Geometry | undefined
    for (let attempt = 0; attempt < 20; attempt++) {
      await app.host.send(geometryEvent)
      const sample = app.storage()[geometryEvent]
      if (sample) geometry = JSON.parse(sample) as Geometry
      if (geometry?.footerBottom != null && (!device || geometry.keyboardHeight > 0 && geometry.footerBottom <= geometry.keyboardTop)) break
      await app.wait(100)
    }
    expect(geometry?.footerBottom ?? 0).toBeGreaterThan(0)
    // The software keyboard belongs to the OS, outside app.screenshot's window.
    if (device) {
      expect(geometry!.keyboardHeight).toBeGreaterThan(0)
      expect(geometry!.footerBottom).toBeLessThanOrEqual(geometry!.keyboardTop)
    }
    await shot('editor-keyboard')
    await app.press('id:notes-save'); await app.waitFor('text:Changed elsewhere'); await shot('conflict')
    await app.press('id:action-keep'); expect(app.value('id:notes-editor')).toContain('Sample edit.')
    await app.press('id:notes-save'); await app.waitFor('id:action-reload'); await app.press('id:action-reload')
    await app.waitUntil(() => String(app.value('id:notes-editor')).includes('Keep review notes in the Sample project.'))
    expect(app.value('id:notes-editor')).not.toContain('Sample edit.')
    await app.type('id:notes-editor', 'Sample edit.'); await app.press('id:notes-save'); await app.waitFor('id:notes-undo-last')
    expect(app.value('id:notes-editor')).toContain('Sample edit.')
    await app.press('id:notes-undo-last'); await app.waitUntil(() => !String(app.value('id:notes-editor')).includes('Sample edit.'))
  }
}, 180_000)

test('an old Dodo row cannot undo a later change with the same content version', async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'idle', open: 'dodo', toast: false, notes: 'stale' } } })
  await app.waitFor('id:notes-change-memory-change', { timeout: 90_000 })
  await app.press('id:notes-change-memory-change'); await app.waitFor('id:notes-open')
  expect(app.shows('id:notes-undo')).toBe(false)
  await app.press('id:notes-open'); await app.waitFor('id:notes-undo-last')
  await app.press('id:notes-undo-last')
  await app.waitUntil(() => String(app.value('id:notes-editor')).includes('Prefers detailed reports.'))
}, 120_000)
