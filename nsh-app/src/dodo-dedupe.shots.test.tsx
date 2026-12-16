import { expect, open, test } from 'nsh/test'

for (const mode of ['ready', 'readonly', 'folded-session-links']) test(`Dodo exact title dedupe ${mode}`, async () => {
  const link = '[Build map](#dsh-session/sample/child)'
  // Completed host-normalized text; all phone paths render it without text rewriting.
  const report = `${link} finished.\n\n${link} session.\n\n${link} is ready.\n\n\`Build map\` stays code.`
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: mode, open: 'dodo', report, toast: false } }, colorScheme: 'light' })
  if (mode === 'folded-session-links') { await app.waitFor('id:process'); await app.press('id:process') }
  await app.waitFor('text:Build map >> nth=0')
  expect((app.texts().join(' ').match(/Build map/gi) ?? []).length).toBe(4)
  try { await app.screenshot(`build/shots/dodo-dedupe-${mode}.png`) } catch (error) {
    if (!String(error).includes('needs a real platform')) throw error
  }
  await app.press('text:Build map >> nth=0'); await app.waitFor('text:Check the redirect.')
})
