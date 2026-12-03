import { expect, open, test, type App } from 'nsh/test'
import type { TextLayoutLine } from 'nsh'

const lines = (app: App): TextLayoutLine[] => JSON.parse(app.storage()['reply-lines'] ?? '[]')
const baselines = (app: App) => lines(app).map((l) => l.bounds.origin.y + l.ascender)
const uniform = async (app: App) => {
  const ys = baselines(app)
  // Headless has one approximate line; the identical test on iOS/Android measures the actual wrapped baselines.
  try { await app.screenshot() } catch (error) {
    if (String(error).includes('needs a real platform')) return
    throw error
  }
  expect(ys.length >= 4).toBe(true)
  const gaps = ys.slice(1).map((y, i) => y - ys[i]!)
  if (gaps.some((gap) => Math.abs(gap - 23) >= 0.75)) throw new Error(`${ys.length} lines, baselines ${ys}, gaps ${gaps}; expected 23 pt`)
}

for (const streaming of [false, true]) for (const control of [false, true]) {
  test(`${streaming ? 'streamed' : 'settled'} inline code and ${control ? 'ASCII control' : '⌘'} keep a paragraph’s 23 pt baselines`, async () => {
    const app = await open('../reply-lines-fixture.tsx', { host: { params: { measure: true, streaming, control } }, width: 440, height: 956 })
    await app.waitUntil(() => lines(app).length > 0)
    if (streaming) {
      await app.press('id:append')
      await app.waitUntil(() => lines(app).map((l) => l.text).join('').endsWith('results list.'))
    }
    expect(lines(app).map((l) => l.text).join('')).toContain(`press ${control ? 'X' : '⌘'}K in the`)
    await uniform(app)
  })
}

test('follow chunks and durable settlement preserve one reply and its exact paragraph boundary', async () => {
  const app = await open('../reply-lines-fixture.tsx', { host: { params: { streaming: true } } })
  await app.waitFor('id:reply')
  expect(app.count('id:reply')).toBe(1)
  await app.press('id:append')
  await app.waitUntil(() => app.texts().some((t) => t.endsWith('results list.')))
  expect(app.count('id:reply')).toBe(1)
  const streamed = app.texts().filter((t) => t.includes('glossary is rebuilt') || t.includes('I ran '))
  expect(streamed.length).toBe(2)
  expect(streamed[1]).toContain('press ⌘K in the Quillmark reader — new entries appear at the top of the results list.')
  await app.press('id:settle')
  await app.waitFor('id:copy-reply')
  expect(app.count('id:reply')).toBe(1)
  expect(app.texts().filter((t) => t.includes('glossary is rebuilt') || t.includes('I ran '))).toEqual(streamed)
})
