import type { DshRelay } from './dsh-relay.ts';
import { DshCallError } from './errors.ts';

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const notFound = () => new DshCallError('presented/not-found', 'No presented file at these coordinates.');

/** Resolve exactly the declaration Desktop would open. Neither chat text nor tool arguments grant file access. */
export async function resolvePresented(call: DshRelay['call'], sessionId: string, seq: number, index: number, signal?: AbortSignal) {
  let page: unknown;
  try { page = await call('session/events', { request: { address: { kind: 'session', sessionId }, throughSeq: seq, maxMessages: 1 } }, signal); }
  catch (error) {
    // DSH rejects an unknown session or a history cut beyond its last event instead of returning an empty page.
    if (record(error) && (error.code === 'session/not-found' || error.code === 'gateway/bad-request')) throw notFound();
    throw error;
  }
  const event = record(page) && Array.isArray(page.records) ? page.records.find(r => r?.event?.seq === seq)?.event : undefined;
  const data: unknown = event?.data;
  if (event?.type !== 'deliverables/presented' || !record(data) || typeof data.turn !== 'number' || !Number.isSafeInteger(data.turn) || data.turn < 1
    || typeof data.callId !== 'string' || !data.callId.length || !Array.isArray(data.files)) throw notFound();
  const file: unknown = data.files[index];
  if (!record(file) || typeof file.path !== 'string' || !file.path.trim() || (file.description !== undefined && typeof file.description !== 'string')) throw notFound();
  return { path: file.path, description: file.description };
}
