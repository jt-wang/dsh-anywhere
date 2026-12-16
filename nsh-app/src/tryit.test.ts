import { expect, test } from 'nsh/test'
import { base64 } from './attach.ts'
import { Dsh } from './dsh.ts'
import { png } from './fixtures/presented/sample.ts'
import { Fold } from './fold.ts'
import { tryComputer, TRY_KEY, TRY_ORIGIN } from './tryit.ts'

test('the sample presents a PNG after its answer and the companion serves it by event reference', async () => {
  const io = tryComputer()
  const client = new Dsh(TRY_ORIGIN, TRY_KEY, io)
  const sessionId = 'try-fix'
  try {
    expect((await client.computer()).presented).toBe(true)
    const snapshot = await new Promise<unknown>(resolve => client.stream('session/follow', { request: { address: { sessionId } } }, resolve))
    const fold = new Fold({ sample: true }); fold.apply(snapshot)
    const rows = fold.rows(), delivery = rows.at(-1)
    expect(rows.slice(-2).map(row => row.kind)).toEqual(['assistant', 'presented'])
    if (delivery?.kind !== 'presented') throw new Error('Expected a presented file')
    expect(delivery.files).toHaveLength(1)
    const { seq, index } = delivery.files[0]!
    const ref = { sessionId, seq, index }
    const stat = await client.companion<{ name: string; bytes: number }>('presented/stat', ref)
    const { data } = await client.companion<{ data: Uint8Array }>('presented/read', ref)
    expect(stat.name).toBe('test-image.png')
    expect(data instanceof Uint8Array).toBe(true)
    expect(stat.bytes).toBe(data.length)
    expect(base64(data)).toBe(png)
  } finally { client.close() }
})
