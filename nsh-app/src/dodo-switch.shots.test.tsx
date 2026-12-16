import { open, test } from 'nsh/test'

for (const scheme of ['light', 'dark'] as const) test(`Dodo header and conversation switcher, ${scheme}`, async () => {
  const app = await open('../dodo-fixture.tsx', { host: { params: { dodo: 'multi-three', open: 'dodo', toast: false } }, colorScheme: scheme })
  const shot = async (state: string) => {
    try { await app.screenshot(`build/shots/dodo-${state}-${scheme}.png`) } catch (e) {
      if (!String(e).includes('needs a real platform')) throw e
    }
  }
  await app.waitFor('id:dodo-new', { timeout: 90_000 }); await app.waitFor('id:reply')
  await shot('header'); await app.press('id:dodo-switch'); await app.waitFor('id:action-third >> text:Review the release checklist')
  await shot('switcher')
}, 180_000)
