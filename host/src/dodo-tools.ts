import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { diffLines, NEAR_LIMIT, type createNotes } from './dodo-notes.ts';
import { answerSyntax, record, type QuestionAnswer } from './phone.ts';
import { sessionWrites, type DshSessionController, type DshSessionSummary } from './dsh-adapter.ts';
import { workspaceDisplayName } from './workspace-presentation.ts';
import { sessionReportLink } from './dodo-report.ts';
import type { DodoStore } from './dodo-store.ts';
import type { Check, WorkspaceConfig } from './types.ts';
import type { WorkspaceSource } from './workspace-source.ts';
type View = { ws: readonly WorkspaceConfig[]; rows: readonly DshSessionSummary[]; checkWorkspace(w: WorkspaceConfig): undefined };
type Workspace = {
  id: string;
  path: string;
  title: string;
};
export interface Registry {
  list(): readonly Workspace[];
  readonly archivedSessionIds: readonly string[];
  resolveByPath?(path: string): Promise<Workspace | undefined>;
  create?(path: string, title: string): Promise<Workspace>;
  pinSession?(id: string): Promise<void>;
}
export type Controller = Pick<DshSessionController, 'list' | 'create' | 'page' | 'prompt' | 'rename' | 'modelCatalog' | 'selectModel' | 'cancel'>;
export type Answer = (id: string, call: string, value: QuestionAnswer, check: Check) => Promise<boolean>;
export type Interaction = {
  id: string;
  call?: string;
  bridgeOnly?: boolean;
  session: string;
  kind: 'question' | 'approval';
  prompt: string;
  options: unknown;
  answerable_by: string[];
};
type Caller = {
  agent?: {
    id: string;
  };
  signal?: AbortSignal;
};
type Args = Record<string, unknown>;
function choices(items: string[]) {
  return items.slice(0, 30).join(', ') + (items.length > 30 ? `, and ${items.length - 30} more` : '') || '(none)';
}
export function sessionCard(host: string, id: string, title: string, workspace: WorkspaceConfig) {
  return { session: `${host}/${id}`, workspace: workspace.id, workspace_name: workspaceDisplayName(workspace.name, workspace.path), title,
    link: sessionReportLink(host, id, title) };
}
function modelOf(row: DshSessionSummary): string | undefined {
  const selection = record(row.projections?.values.modelSelection);
  const model = record(selection?.next ?? selection?.lastUsed);
  if (typeof model?.provider === 'string' && typeof model.model === 'string')
    return `${model.provider}/${model.model}`;
}
export type Register = (tool: {
  name: string;
  description: string;
  parameters: object;
  output: object;
  execute(args: Args, exec: Caller): Promise<string>;
}, options: {
  when(exec: Caller): boolean;
}) => unknown;
export function registerTools(o: {
  host: string;
  home: string;
  controller: Pick<Controller, 'page' | 'modelCatalog'>;
  modelCatalog?: () => Controller['modelCatalog'];
  writes: ReturnType<typeof sessionWrites>;
  registry(): Registry | undefined;
  workspaceSource: WorkspaceSource;
  list(s: AbortSignal): Promise<View>;
  store: DodoStore;
  notes: ReturnType<typeof createNotes>;
  signal: AbortSignal;
  register: Register;
  active(id: string): boolean;
  interactions: Map<string, Interaction>;
  refreshQuestions(rows: readonly DshSessionSummary[]): void;
  watchingOf(rows: readonly DshSessionSummary[]): Record<string, string[]>;
  answer?: Answer;
  readEnd(caller: string): (subject: string, seq: number, check: Check) => void;
  schedule(): void;
  now(): number;
}) {
  const { controller: c, writes, store } = o;
  const string = { type: 'string' }, integer = { type: 'integer' }, object = { type: 'object' }, target = { session: string };
  const when = ({ agent }: Caller) => !!agent && !o.signal.aborted && o.active(agent.id) && store.scopes(agent.id).length > 0;
  const bytes: Record<string, number> = { content: 65536, old: 16384, version: 64, file: 32, mode: 16, message: 32768, type: 100, title: 200, model: 200, data: 16384, value: 16384 };
  const add = (name: string, description: string, properties: Record<string, {
    type: string;
  }>, required: string[], action: string, run: (a: Args, caller: string, s: AbortSignal, view: View, check: Check) => Promise<string> | string) => o.register({
    name, description, parameters: { type: 'object', properties, required, additionalProperties: false }, output: { schema: string, render: (_: unknown, text: string) => [{ type: 'text', text }] },
    async execute(a, exec) {
      const caller = exec.agent?.id;
      if (!when(exec) || !caller || !store.scopes(caller, action).includes('*'))
        throw Error('Dodo session grant required.');
      if (name === 'memory_write' && record(a) && a.version === undefined)
        throw Error('Call memory_read first, or pass the version from your last memory_write result.');
      if (!record(a) || required.some(k => a[k] === undefined))
        throw Error('Missing required argument.');
      const args: Args = {};
      for (const [k, v] of Object.entries(a)) {
        if (!Object.hasOwn(properties, k))
          throw Error(`Unknown argument ${k}.`);
        const kind = properties[k]!.type, allowsBlank = k === 'content' || k === 'old';
        const blank = typeof v === 'string' && !v.trim();
        if (!allowsBlank && !required.includes(k) && (v === null || blank))
          continue;
        if (kind === 'integer' ? !Number.isSafeInteger(v) : kind === 'string' ? typeof v !== 'string' || (blank && !allowsBlank) : !record(v))
          throw Error(`Invalid ${k}.`);
        const limit = bytes[k] ?? 256, size = Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v));
        if (size > limit)
          throw Error(`${k} exceeds its byte limit of ${limit} bytes (UTF-8); it has ${size} bytes.`);
        args[k] = v;
      }
      const ctl = new AbortController(), abort = () => ctl.abort();
      const signals = [o.signal, ...exec.signal ? [exec.signal] : []];
      try {
        for (const s of signals) {
          s.throwIfAborted();
          s.addEventListener('abort', abort, { once: true });
        }
        const view = await o.list(ctl.signal);
        const self = view.ws.find(w => w.path === view.rows.find(r => r.sessionId === caller)?.cwd);
        const check: Check = () => {
          ctl.signal.throwIfAborted();
          if (!self || !when(exec)) throw Error('Dodo session outside workspace scope.');
          if (!store.scopes(caller, action).includes('*')) throw Error('Dodo session grant required (outside grant scope).');
          view.checkWorkspace(self);
        };
        check();
        o.refreshQuestions(view.rows);
        return await run(args, caller, ctl.signal, view, check);
      }
      finally {
        for (const s of signals)
          s.removeEventListener('abort', abort);
      }
    }
  }, { when });
  const card = (r: DshSessionSummary, view: View) => sessionCard(o.host, r.sessionId, String(r.projections?.values.title ?? ''), view.ws.find(w => w.path === r.cwd)!);
  const targetId = (v: unknown) => {
    const parts = String(v).split('/');
    if (parts.length !== 2 || !parts[1])
      throw Error('Use host/sessionId.');
    if (parts[0] !== o.host)
      throw Error('Session belongs to another host.');
    return parts[1];
  };
  const resolve = (v: unknown, caller: string, view: View) => {
    const id = targetId(v);
    const row = view.rows.find(r => r.sessionId === id);
    if (!row || o.registry()?.archivedSessionIds.includes(id))
      throw Error('Unknown or archived session.');
    view.checkWorkspace(view.ws.find(w => w.path === row.cwd)!);
    if (store.scopes(id).some(scope => !store.scopes(caller, 'execute').includes(scope)))
      throw Error('Target session grants not covered.');
    return row;
  };
  const send = async (id: string, message: unknown, requestId: string, s: AbortSignal, check: Check) => {
    if (record(await writes.prompt(check, { sessionId: id, requestId, mode: 'queue', content: [{ type: 'text', text: String(message) }] }, s))?.accepted !== true)
      throw Error('Prompt admission not confirmed.');
  };
  // The latest task this Dodo sent each worker: information for its own follow-up decisions, never shown to another Dodo.
  const dispatchKey = (caller: string, session: string) => 'dispatch:' + JSON.stringify([caller, session]);
  const remember = (caller: string, session: string, message: unknown, check: Check) =>
    store.set(dispatchKey(caller, session), JSON.stringify({ task: [...String(message)].slice(0, 300).join(''), at: new Date(o.now()).toISOString() }), check);
  const modelCatalogFn = () => c.modelCatalog ? () => c.modelCatalog!() : o.modelCatalog?.();
  add('models_list', 'List available models as provider/model with display names. Pass the exact model value to sessions_start or sessions_model.', {}, [], 'read', async () => {
    const readCatalog = modelCatalogFn();
    if (!readCatalog) throw Error('Model list unavailable.');
    const { default: fallback, groups } = await readCatalog();
    const lines = fallback ? [JSON.stringify({ default: `${fallback.provider}/${fallback.model}` })] : [];
    for (const group of groups) for (const model of group.models) {
      lines.push(JSON.stringify({ model: `${group.id}/${model.id}`, name: model.name, provider: group.name }));
    }
    return lines.join('\n');
  });
  add('sessions_list', 'List workspaces and current top-level sessions, including other Dodos, worker owners and the last task you sent each of your workers.', { workspace_id: string }, [], 'read', (a, caller, s, view) => {
    const dodos = new Set(store.subscribers());
    const ws = view.ws.filter(w => !a.workspace_id || w.id === a.workspace_id), items = view.rows.filter(r => r.sessionId !== caller && (!r.blank || dodos.has(r.sessionId)) && !r.parentSessionId && r.origin !== 'subagent' && !o.registry()!.archivedSessionIds.includes(r.sessionId) && ws.some(w => w.path === r.cwd));
    const peers = items.filter(r => dodos.has(r.sessionId)), workers = items.filter(r => !dodos.has(r.sessionId));
    return [JSON.stringify({ workspaces: ws.slice(0, 200).map(({ id, name, path }) => ({ id, title: workspaceDisplayName(name, path) })), truncated: ws.length > 200 || workers.length > 200, watching: o.watchingOf(view.rows)[`${o.host}/${caller}`] }), ...[...peers, ...workers.slice(0, 200)].map(r => {
      const row = card(r, view), owner = store.owner(row.session), sent = store.get(dispatchKey(caller, row.session));
      const { task, at } = sent ? JSON.parse(sent) : {} as { task?: string; at?: string };
      return JSON.stringify({ ...row, model: modelOf(r), dodo: dodos.has(r.sessionId) || undefined, owner: owner && `${o.host}/${owner}`, updatedAt: r.updatedAt, task, task_at: at, state: [...o.interactions.values()].some(i => i.session === row.session) ? 'waiting' : r.running ? 'running' : 'idle' });
    })].join('\n');
  });
  add('sessions_start', 'Start a worker; model is provider/model.', { workspace_id: string, message: string, model: string, title: string }, ['workspace_id', 'message'], 'execute', async (a, caller, s, view, authorize) => {
    const ws = String(a.workspace_id), title = String(a.title ?? ''), model = String(a.model ?? ''), slash = model.indexOf('/');
    const home = realpathSync.native(o.home), workers = view.ws.filter(w => w.path !== home);
    const workspace = workers.find(w => w.id === ws);
    if (!workspace)
      throw Error(`Choose a worker workspace by ID, one of: ${workers.map(w => `${w.id} (${workspaceDisplayName(w.name, w.path)})`).join(', ') || '(none)'}`);
    const checkWorkspace: Check = () => { authorize(); view.checkWorkspace(workspace); };
    const readCatalog = modelCatalogFn();
    if (model && readCatalog) {
      const { groups } = await readCatalog();
      checkWorkspace();
      const models = groups.flatMap(group => group.models.map(m => `${group.id}/${m.id}`));
      if (!models.includes(model))
        throw Error(`Unknown model. Use provider/model, one of: ${choices(models)}`);
    }
    if (model && (slash < 1 || slash === model.length - 1 || !writes.selectModel))
      throw Error('Use an available provider/model.');
    const { sessionId: id } = await writes.create(checkWorkspace, { ...(o.workspaceSource.kind === 'explicit' ? { cwd: workspace.path } : { workspaceId: ws }), sessionId: randomUUID() });
    const line = JSON.stringify(sessionCard(o.host, id, title, workspace));
    const check: Check = () => {
      checkWorkspace();
      if (o.registry()?.archivedSessionIds.includes(id) !== false) throw Error('Worker archived.');
    };
    try {
      store.claim(caller, `${o.host}/${id}`, check);
      if (model) {
        await writes.selectModel!(check, { sessionId: id, provider: model.slice(0, slash), model: model.slice(slash + 1) });
      }
      if (title) {
        await writes.rename!(check, { sessionId: id, title });
      }
      store.subscribe(caller, `session:${o.host}/${id}`, check);
      await send(id, a.message, 'dodo-start-' + id, s, check);
    }
    catch (e) {
      throw Error(`Worker created; prompt not confirmed: ${String(e)}\n${line}`);
    }
    remember(caller, `${o.host}/${id}`, a.message, check);
    return line;
  });
  add('sessions_model', "Change a session's model from its next step. model is provider/model from models_list. DSH also makes it the default for new sessions.", { ...target, model: string }, ['session', 'model'], 'execute', async (a, caller, s, view, authorize) => {
    const r = resolve(a.session, caller, view);
    if (r.sessionId === caller)
      throw Error('Choose another session.');
    if (store.scopes(r.sessionId).length)
      throw Error("Only the owner can change another Dodo's model.");
    const model = String(a.model), slash = model.indexOf('/');
    const check: Check = () => { authorize(); resolve(a.session, caller, view); };
    const readCatalog = modelCatalogFn();
    if (readCatalog) {
      const { groups } = await readCatalog();
      check();
      const models = groups.flatMap(group => group.models.map(m => `${group.id}/${m.id}`));
      if (!models.includes(model))
        throw Error(`Unknown model. Use provider/model, one of: ${choices(models)}`);
    } else if (slash < 1 || slash === model.length - 1)
      throw Error('Use an available provider/model.');
    if (!writes.selectModel) throw Error('Model selection unavailable.');
    await writes.selectModel(check, { sessionId: r.sessionId, provider: model.slice(0, slash), model: model.slice(slash + 1) });
    return JSON.stringify({ ...card(r, view), model });
  });
  add('sessions_send', 'Queue a message to a worker or another Dodo. Works for running, idle and finished sessions; the session continues with its own history. Repeat request_id on retry.', { ...target, message: string, request_id: string }, ['session', 'message'], 'execute', async (a, caller, s, view, authorize) => {
    const r = resolve(a.session, caller, view);
    if (r.sessionId === caller)
      throw Error('Choose another session.');
    const check: Check = () => { authorize(); resolve(a.session, caller, view); };
    const session = String(a.session);
    if (!store.scopes(r.sessionId).length) {
      if (!store.owner(session)) store.claim(caller, session, check);
      if (store.owner(session) === caller) store.subscribe(caller, 'session:' + session, check);
    }
    const key = String(a.request_id ?? randomUUID());
    try {
      await send(r.sessionId, a.message, 'dodo-' + createHash('sha256').update(caller + '\0' + key).digest('hex').slice(0, 40), s, check);
    }
    catch (e) {
      throw Error(`Admission not confirmed. Retry with request_id ${key}.\n${JSON.stringify(card(r, view))}`, { cause: e });
    }
    remember(caller, session, a.message, check);
    return JSON.stringify(card(r, view));
  });
  add('sessions_read', 'Read recent committed history after an event sequence without waking a session.', { ...target, since: integer, max_chars: integer }, ['session'], 'read', async (a, caller, s, view, authorize) => {
    const r = resolve(a.session, caller, view), max = Number(a.max_chars ?? 4000);
    if (max < 1 || max > 20000 || Number(a.since ?? -1) < -1)
      throw Error('Invalid history bounds.');
    const readEnd = o.readEnd(caller);
    const p = record(await c.page({ address: { kind: 'session', sessionId: r.sessionId }, maxMessages: 100 }, s));
    if (!Array.isArray(p?.records))
      throw Error('No history page.');
    const history = p.records.filter(e => e.event?.seq > Number(a.since ?? -1)).map(e => JSON.stringify(e.event)).join('\n').slice(-max);
    for (const line of history.split('\n')) {
      let event; try { event = JSON.parse(line); } catch { continue; }
      if (event?.type === 'turn/end' && Number.isSafeInteger(event.seq))
        readEnd(`session:${o.host}/${r.sessionId}`, event.seq, () => { authorize(); resolve(a.session, caller, view); });
    }
    return [history, JSON.stringify(card(r, view))].join('\n');
  });
  add('sessions_stop', 'Cancel the current turn.', target, ['session'], 'execute', async (a, caller, s, view, authorize) => {
    const r = resolve(a.session, caller, view);
    if (record(await writes.cancel(() => {
      authorize(); resolve(a.session, caller, view);
      if (store.scopes(r.sessionId).length) throw Error('Only the owner can stop or archive a Dodo conversation.');
    }, { sessionId: r.sessionId }))?.accepted !== true)
      throw Error('Cancel not accepted.');
    return JSON.stringify(card(r, view));
  });
  add('interactions_list', 'List unanswered questions and approvals.', target, [], 'read', (a, caller, s, view) => {
    const items = view.rows;
    if (a.session)
      resolve(a.session, caller, view);
    return [...o.interactions.values()].filter(i => !a.session || i.session === a.session).flatMap(({ call, bridgeOnly, ...i }) => {
      const r = items.find(r => o.host + '/' + r.sessionId === i.session);
      return r ? [JSON.stringify(i), JSON.stringify(card(r, view))] : [];
    }).join('\n');
  });
  add('interactions_respond', 'Answer a question with {answers:[...]}. Only owners decide approvals.', { id: string, value: object }, ['id', 'value'], 'respond', async (a, caller, s, view, authorize) => {
    const i = o.interactions.get(String(a.id));
    if (!i)
      throw Error('Interaction is not pending.');
    const r = resolve(i.session, caller, view);
    const check: Check = () => {
      authorize(); resolve(i.session, caller, view);
      const owner = store.owner(i.session);
      if (owner && owner !== caller) throw Error(`Owned by ${o.host}/${owner}; ask that Dodo.`);
      if (!o.interactions.has(i.id)) throw Error('Question is no longer answerable.');
    };
    check();
    if (i.kind === 'approval')
      throw Error('Only the owner can approve this. Ask them to tap the card in the Dodo chat or open the session.');
    if (!await o.answer?.(r.sessionId, i.call!, answerSyntax(a.value), check))
      throw Error('Question is no longer answerable.');
    return JSON.stringify(card(r, view));
  });
  add('events_subscribe', 'Watch one session or workspace.', { ...target, workspace: string }, [], 'read', (a, caller, s, view, check) => {
    if (!!a.session === !!a.workspace)
      throw Error('Choose exactly one selector.');
    if (a.session) {
      const r = resolve(a.session, caller, view);
      if (r.sessionId === caller)
        throw Error('Choose another session.');
      const owner = store.owner(String(a.session));
      const id = store.subscribe(caller, 'session:' + a.session, check);
      store.resume(caller, String(a.session), check);
      return [id, ...(owner && owner !== caller ? [`Reports go to ${o.host}/${owner}.`] : []), JSON.stringify(card(r, view))].join('\n');
    }
    if (!view.ws.some(w => w.id === a.workspace))
      throw Error('Unknown workspace.');
    return store.subscribe(caller, 'workspace:' + a.workspace, check);
  });
  add('events_unsubscribe', 'Remove your subscription.', { id: string }, ['id'], 'read', (a, caller, s, view, check) => {
    if (!store.unsubscribe(caller, String(a.id), check))
      throw Error('Unknown subscription.');
    return 'Removed.';
  });
  add('events_emit', 'Emit an event now or schedule an ISO instant or local DAILY/WEEKLY RRULE.', { type: string, data: object, at: string }, ['type'], 'execute', (a, caller, s, view, check) => {
    const self = view.rows.find(r => r.sessionId === caller)!;
    const data = { ...record(a.data), ...card(self, view) }, type = String(a.type);
    if (a.at)
      return store.timer(caller, String(a.at), type, data, o.now(), check);
    const id = randomUUID();
    store.append({ id, type, data, subject: `session:${o.host}/${caller}`, source: 'dodo', time: o.now() }, check);
    o.schedule();
    return id;
  });
  type NoteMeta = Pick<ReturnType<ReturnType<typeof createNotes>['read']>, 'name' | 'version' | 'chars' | 'limit'>;
  const noteHeader = ({ name: file, version, chars, limit }: NoteMeta, change?: string) => JSON.stringify({ file, version, change, chars, limit });
  const noteAdvisory = ({ name, chars, limit }: NoteMeta) => chars >= limit * NEAR_LIMIT
    ? `Note: ${name} is at ${Math.round(chars / limit * 100)}% of its limit. Tidy it now: merge duplicates and drop stale entries.` : undefined;
  add('memory_read', 'Read MEMORY.md (default) or AGENTS.md. Returns the version, character count and limit, then the current text and any limit warning.', { file: string }, [], 'read', a => {
    const note = o.notes.read(String(a.file ?? 'MEMORY.md'));
    const advisory = noteAdvisory(note);
    return noteHeader(note) + '\n' + note.content + (advisory ? (note.content.endsWith('\n') ? '' : '\n') + advisory : '');
  });
  add('memory_write', "Edit MEMORY.md (default, your memory) or AGENTS.md (the owner's standing rules). Both reload every turn. A rule the owner sets for how you work (from now on, always, never) goes in AGENTS.md, and so does removing it when asked; MEMORY.md is shared by every Dodo and lasts across conversations, so it holds the owner's lasting preferences, corrections and facts; an instruction about one task belongs to the session doing that task. Append (default) adds a line. Edit replaces exact old text with content; empty content deletes it. Replace writes the whole file. For every mode, pass version from memory_read or your last memory_write result for that file. During existing turns, record the owner's lasting corrections without being asked. Update entries, merge duplicates, and remove stale practices and archived sessions. Each file has a character limit; memory_read shows it. In AGENTS.md, add rules for repeated owner corrections, merge duplicates or tidy formatting. Never remove or change the meaning of an owner's rule unless asked. Ask the owner about conflicting rules. After each change, tell the owner in one sentence what changed.", { file: string, mode: string, content: string, old: string, version: string }, ['content', 'version'], 'execute', (a, caller, s, view, check) => {
    const mode = a.mode ?? 'append', content = String(a.content), file = String(a.file ?? 'MEMORY.md');
    if (mode !== 'replace' && mode !== 'append' && mode !== 'edit') throw Error('Invalid mode. Use append, edit or replace.');
    if (mode === 'edit' && !a.old) throw Error('Edit requires the exact old text.');
    const saved = o.notes.write(file, { mode, content, old: String(a.old ?? ''), version: String(a.version) }, check);
    const lines = [noteHeader(saved, saved.change), ...diffLines(saved.before, saved.after)], advisory = noteAdvisory(saved);
    if (advisory) lines.push(advisory);
    return lines.join('\n');
  });
}
