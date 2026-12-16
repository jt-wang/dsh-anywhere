import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { LlmAdapter, GenerateOptions, StreamChunk, LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm';
import type { CredentialProvider, CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials';

export const PROVIDER = 'dsh-anywhere-canary';
export const MODEL = 'deterministic-text-v1';
export const ANDROID_PROMPT = 'DSH_ANYWHERE_CANARY_ANDROID: synthetic emulator prompt.';
export const ANDROID_ANSWER = 'CANARY_SERVE_OK — deterministic real DSH; no external model.';
export const PROMPTS = {
  live: 'DSH_ANYWHERE_CANARY_LIVE: synthetic prompt; return CANARY_OK.',
  reconnect: 'DSH_ANYWHERE_CANARY_RECONNECT: synthetic prompt; complete while observer is disconnected.',
  cancel: 'DSH_ANYWHERE_CANARY_CANCEL: synthetic prompt; wait until explicitly cancelled.',
  mobile: 'DSH_ANYWHERE_CANARY_MOBILE: synthetic prompt through the real companion adapter.',
  mobileCancel: 'DSH_ANYWHERE_CANARY_MOBILE_CANCEL: synthetic companion cancellation test.',
} as const;
export const ANSWERS = {
  live: 'CANARY_OK — deterministic official LLM adapter; no external model.',
  reconnect: 'CANARY_RECONNECTED — completed while observation was disconnected.',
  cancel: 'CANARY_CANCEL_PARTIAL',
  mobile: 'CANARY_MOBILE_OK — normalized from the real DSH SessionController.',
  mobileCancel: 'CANARY_MOBILE_CANCEL_PARTIAL',
} as const;
export const NOTICE_ANSWER = 'CANARY_NOTICE_READ — a child finished.';
type Kind = keyof typeof PROMPTS;

/** Implements the exact installed official LLM adapter seam, not a SessionController mock. */
export function createDeterministicAdapter(Base: typeof LlmAdapter) {
  return new class DeterministicAdapter extends Base {
    readonly events = new EventEmitter();
    readonly started: Kind[] = [];
    readonly finished: string[] = [];
    readonly aborted: string[] = [];
    readonly controls = new Map<string, () => void>();
    /** Session ids whose turn on a child-finished notice has ended, in order. */
    readonly notices: string[] = [];
    readonly served: { sessionId: string | undefined; requestId: string | undefined; prompt: string; outcome: string }[] = [];
    calls = 0;
    active = 0;
    serve = false;

    providerInfo(provider: string) {
      assert.equal(provider, PROVIDER);
      return { id: provider, name: 'Isolated deterministic canary (no external LLM)' };
    }
    async listModels(provider: string) { return [await this.resolveModel(provider, MODEL)]; }
    async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
      signal?.throwIfAborted();
      assert.equal(provider, PROVIDER);
      assert.equal(model, MODEL);
      return { provider, id: model, name: 'Deterministic canary text', inputModalities: ['text'], context: { contextWindow: 32768 }, defaultMaxTokens: 128 };
    }
    release(kind: Kind) { this.controls.get(kind)?.(); }
    releaseAll() { for (const release of this.controls.values()) release(); }

    async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.equal(options.provider, PROVIDER);
      assert.equal(options.model, MODEL);
      assert.equal(options.tools?.length ?? 0, 0, 'Canary must offer zero tools');
      // 0.2.1-rc.2 may prepend a synthetic runtime-context user message; select the exact prompt. 0.2.2-rc.2 appends a
      // result-delivery guidance text block to a child's first message, so one whole text block may also be the prompt.
      const users = options.messages.filter(message => message.role === 'user');
      const admitted = (candidate: string) => (Object.values(PROMPTS) as string[]).includes(candidate) || (this.serve && candidate === ANDROID_PROMPT);
      const promptOf = (message: (typeof users)[number]) => {
        const blocks = message.content.filter(block => block.type === 'text').map(block => block.text);
        return [blocks.join(''), ...blocks].find(admitted) ?? blocks.join('');
      };
      const match = users.findLastIndex(message => admitted(promptOf(message)));
      // When a child finishes, DSH sends its parent a user message with source `subagent-settled` (a runtime-context
      // message may follow it), and the parent runs a turn to read it. Answer at once: replaying the parent's own
      // earlier prompt instead would hold that turn on a release that already happened, and it would stay running.
      const notice = users.findLastIndex(message => (message as { source?: { kind?: string } }).source?.kind === 'subagent-settled');
      if (notice > match) {
        try {
          options.signal?.throwIfAborted();
          yield { type: 'block-start', index: 0, blockType: 'text' };
          yield { type: 'text-delta', index: 0, text: NOTICE_ANSWER };
          yield { type: 'block-end', index: 0, block: { type: 'text', text: NOTICE_ANSWER } };
          yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
          yield { type: 'finish', reason: { kind: 'stop' } };
        } finally {
          this.notices.push(String(options.sessionId));
          this.events.emit('notice', options.sessionId);
        }
        return;
      }
      const user = match === -1 ? undefined : users[match];
      const text = user ? promptOf(user) : '';
      const kind = (Object.entries(PROMPTS).find(([, prompt]) => prompt === text)?.[0]) as Kind | undefined;
      assert.ok(kind !== undefined || this.serve && text === ANDROID_PROMPT, 'Only exact explicitly synthetic prompts are admitted');
      const key = kind ?? 'serve';
      const answer = kind === undefined ? ANDROID_ANSWER : ANSWERS[kind];
      const served = this.serve ? { sessionId: options.sessionId as string | undefined, requestId: user && 'source' in user && user.source?.kind === 'user' && 'rpcId' in user.source ? String(user.source.rpcId) : undefined, prompt: text, outcome: 'started' } : undefined;
      if (served) this.served.push(served);
      this.calls++;
      this.active++;
      try {
        options.signal?.throwIfAborted();
        yield { type: 'block-start', index: 0, blockType: 'text' };
        const partial = answer.slice(0, Math.min(20, answer.length));
        yield { type: 'text-delta', index: 0, text: partial };
        let release: () => void = () => {};
        const gate = new Promise<void>(resolve => { release = resolve; });
        const onAbort = () => release();
        options.signal?.addEventListener('abort', onAbort, { once: true });
        this.controls.set(key, release);
        if (kind !== undefined) this.started.push(kind);
        this.events.emit('started', key);
        try {
          if (this.serve && kind === undefined) {
            const timer = setTimeout(release, 200);
            try { await gate; } finally { clearTimeout(timer); }
          } else {
            if (options.signal?.aborted) release();
            await gate;
          }
        } finally {
          this.controls.delete(key);
          options.signal?.removeEventListener('abort', onAbort);
        }
        if (options.signal?.aborted) {
          this.aborted.push(key);
          if (served) served.outcome = 'aborted';
          yield { type: 'block-end', index: 0, block: { type: 'text', text: partial } };
          yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Synthetic canary cancellation' } } };
          return;
        }
        yield { type: 'text-delta', index: 0, text: answer.slice(partial.length) };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } };
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
        this.finished.push(key);
        if (served) served.outcome = 'stop';
        yield { type: 'finish', reason: { kind: 'stop' } };
      } finally {
        this.active--;
        this.events.emit('settled', key);
      }
    }
  }();
}

/** The connection and token-auth plugins require browser signing and device-credential records; keep only these NEW records in RAM. */
export function ephemeralBrowserCredentials(Base: typeof CredentialProvider) {
  return class EphemeralBrowserCredentials extends Base {
    private records = new Map<string, CredentialRecord>();
    private assertBrowser(key: CredentialKey) {
      const id = String(key);
      assert.ok(id === 'client-connection/browser-session' || /^host-authentication-token\/device-credentials-[a-f0-9]{64}$/.test(id),
        `Unexpected canary credential record: ${id}`);
      return id;
    }
    async resolve(): Promise<undefined> { throw new Error('Credential reference resolution is disabled in canary'); }
    async describe() { return { configured: false, writable: false }; }
    async set(): Promise<void> { throw new Error('Credential writes disabled in canary'); }
    async unset(): Promise<void> { throw new Error('Credential writes disabled in canary'); }
    async readRecord(key: CredentialKey) { return this.records.get(this.assertBrowser(key)); }
    async describeRecord(key: CredentialKey) { return { configured: this.records.has(this.assertBrowser(key)), writable: true }; }
    async listRecords() { return []; }
    async modifyRecord(key: CredentialKey, mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>) {
      const id = this.assertBrowser(key);
      const next = await mutate(this.records.get(id));
      if (next !== undefined) this.records.set(id, next);
      return this.records.get(id);
    }
    async deleteRecord(key: CredentialKey) { this.records.delete(this.assertBrowser(key)); }
  };
}
