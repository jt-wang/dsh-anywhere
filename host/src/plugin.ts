import { HOST_VERSION } from './phone.ts';
import { createQuestionBridge } from './question-bridge.ts';
import { createDodo, dodoPreset } from './dodo.ts';
import { normalizeDodoStream } from './dodo-report.ts';
import type { Answer, Register } from './dodo-tools.ts';
import type { QuestionServices } from './question-bridge.ts';
import type { DshAdapterOptions } from './dsh-adapter.ts';
import { createDshAdapter } from './dsh-adapter.ts';
import type { DshAgentPresets, DshEvents, DshSessionController } from './dsh-adapter.ts';
import { HostError } from './errors.ts';
import { loadConfiguration } from './config.ts';
import { dirname, isAbsolute, join } from 'node:path';
import { startHostServer } from './server.ts';
import { createMobileAdminRoutes } from './admin.ts';
import type { MobileAdminRoute } from './admin.ts';
import type { Check, HostConfiguration } from './types.ts';
import { createWorkspaceSource } from './workspace-source.ts';
import type { DshWorkspaceRegistry } from './workspace-source.ts';
import { runningSubagentCounts } from './running-subagents.ts';
import type { LiveAgent, LiveSession } from './running-subagents.ts';
import { createDshRelay } from './dsh-relay.ts';
import type { DshRelay } from './dsh-relay.ts';
import { createSelfUpdate, installSourceAllowed, type SelfUpdate } from './self-update.ts';
import { createUiModules, uiTool } from './ui-modules.ts';
import { lifecycleLog } from './lifecycle-log.ts';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isCompatibleDshVersion, isVerifiedDshVersion } from './compatibility.ts';
import { setupTailcat } from './setup-tailcat.ts';
import { currentConfigPath, legacyCompanionActive, legacyConfigPath, runningDshVersion } from './zero-config.ts';
import type { ProfileFacts } from './zero-config.ts';
import progressPlugin from './progress-plugin.ts';
import type { ProgressPluginConfig, ProgressService } from './progress-plugin.ts';
import type { DshLlmStream } from './progress-dsh.ts';

/** Configuration is deliberately explicit and owner-local, never supplied by a mobile client. */
/** `generativeUi`: give every DSH agent the show_interface tool (ui-modules.ts); off unless the profile block sets it.
 * `nsh`: the NSH that builds those interfaces, the one the phone app runs (their APIs differ between versions). */
export type Config = ((HostConfiguration & { dshVersion: string; configPath?: never }) | { dshVersion: string; configPath: string }) & { generativeUi?: boolean; nsh?: string };
/** The bundle row (tools/pack-bundle.mjs): no configPath and no dshVersion. The companion uses the private path
 * install-host uses, creates the Tailcat configuration there on first start, and runs as the running DSH's version. */
export type BundleConfig = { generativeUi?: boolean; nsh?: string };
function isBundleRow(config: unknown): config is BundleConfig | undefined | null {
  return config === undefined || config === null || (typeof config === 'object' && !Array.isArray(config) && Object.keys(config).every(key => key === 'generativeUi' || key === 'nsh'));
}
/** Structural Cordis context avoids importing or vendoring DSH's service graph. */
export interface HostConnection {
  readonly fetch?: { register(route: MobileAdminRoute): () => Promise<void> };
  /** DSH's own sign-in URL for a local client, as the Desktop host builds it (dsh-desktop-host). */
  authenticatedUrl?(baseUrl: string): string;
}
/** DSH's web server: protocol and the OS-assigned port, read at use time (they change per launch). */
export interface HostWebServer { readonly protocol: string; readonly port: number | undefined }
export interface CompanionContext {
  sessionController: DshSessionController;
  agentPresets?: DshAgentPresets & { register?(definition: typeof dodoPreset): Promise<() => Promise<void>>; presetForSession?(session: unknown): string | null };
  fileUploads?: DshAdapterOptions['fileUploads'];
  attachments?: DshAdapterOptions['attachments'];
  userQuestions?: QuestionServices;
  llm?: { resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<{ inputModalities?: readonly string[] }> } & Partial<DshLlmStream>;
  /** DSH 0.3.0+ model catalog service (replaces sessionController.modelCatalog). */
  modelController?: { catalog(): ReturnType<NonNullable<DshSessionController['modelCatalog']>> };
  /** Inspected live state only, never used to authorize cwd or promote a Session. */
  sessions?: { get(id: string): LiveSession | undefined; list(): LiveSession[] };
  agents?: { get(id: string): LiveAgent | undefined; list(): LiveAgent[] };
  /** Public rc.2 header-only persistence observation; no event-log decoding. */
  sessionPersistence?: { stat(id: string, options?: { signal?: AbortSignal }): Promise<{ readonly header: unknown } | undefined> };
  /** Cordis 4.0.4 active lookup bypasses inject and returns fresh tracing proxies. */
  get?<K extends 'workspaceRegistry' | 'sessions' | 'agents' | 'sessionPersistence' | 'fileUploads' | 'attachments' | 'userQuestions' | 'llm' | 'modelController' | 'profileContext'>(name: K): ({ workspaceRegistry: DshWorkspaceRegistry; sessions: NonNullable<CompanionContext['sessions']>; agents: NonNullable<CompanionContext['agents']>; sessionPersistence: NonNullable<CompanionContext['sessionPersistence']>; fileUploads: NonNullable<CompanionContext['fileUploads']>; attachments: NonNullable<CompanionContext['attachments']>; userQuestions: QuestionServices; llm: NonNullable<CompanionContext['llm']>; modelController: NonNullable<CompanionContext['modelController']>; profileContext: ProfileFacts })[K] | undefined;
  on(name: string, listener: (...args: any[]) => any, options?: { global: boolean; prepend?: boolean }): () => unknown;
  emit?(subject: HostWebServer, name: 'webserver/entry-url', baseUrl: string, entries: { url: string }[]): void;
  /** Optional dynamic injection: the admin UI exists only when a Host Connection provides /api. */
  inject?(names: string[], callback: (ctx: CompanionContext & { connection?: HostConnection; webServer?: HostWebServer; tools?: { register(tool: unknown, options?: Parameters<Register>[1]): () => unknown; resolve?: Function; restrict?: Function }; progress?: ProgressService }) => (() => unknown) | undefined): unknown;
  /** Mounts a child plugin; it is unloaded with the companion. */
  plugin?(plugin: typeof progressPlugin, config: ProgressPluginConfig): { dispose(): unknown };
}
export function hostLoginUrl(ctx: Pick<CompanionContext, 'emit'>, connection: HostConnection, web: HostWebServer, origin: string): string | undefined {
  if (connection.authenticatedUrl) return connection.authenticatedUrl(origin);
  const entries: { url: string }[] = [];
  ctx.emit?.(web, 'webserver/entry-url', origin, entries);
  for (const entry of entries) {
    try {
      const url = new URL(entry.url);
      if (url.origin === origin && url.pathname === '/' && !url.username && !url.password
          && url.searchParams.getAll('token').length === 1 && url.searchParams.get('token')) return url.href;
    } catch { /* Not a launch URL. */ }
  }
  return undefined;
}
export const name = 'dsh-anywhere';
export const version = HOST_VERSION;
// Inspected rc.2 Cordis has required-only injection; production Web composition
// supplies both services. The adapter itself permits a preset-free composition.
// workspaceRegistry is conditional: ctx.get() checks availability on every use;
// adding it to required inject would break legacy compositions without the service.
export const inject = ['sessionController', 'agentPresets'];

function eventBridge(ctx: CompanionContext): DshEvents {
  return {
    subscribeDisposed(listener) {
      return ctx.on('session/disposed', (session: { id?: string }) => { if (typeof session.id === 'string') listener(session.id); }, { global: true });
    },
    subscribeNotifications(listener) {
      return ctx.on('session/event', (session: { id?: string }, value: unknown) => {
        if (typeof session.id !== 'string' || !value || typeof value !== 'object') return;
        const e = value as Record<string, unknown>, d = e.data as Record<string, unknown> | undefined;
        listener(session.id, { type: e.type as string, seq: e.seq as number, time: e.time as number,
          ...(Number.isSafeInteger(d?.turn) ? { turn: d!.turn as number } : {}),
          ...(e.type === 'turn/end' ? { completed: !!d?.reason && (d.reason as { kind?: string }).kind === 'completed' } : {}) });
      }, { global: true });
    },
    subscribe(sessionId, listener) {
      const disposers: (() => unknown)[] = [];
      try {
        disposers.push(ctx.on('session/event', (session: { id?: string }, event: unknown) => {
          if (session.id === sessionId) listener({ type: 'event', event });
        }, { global: true }));
        disposers.push(ctx.on('agent/assistant-stream', (payload: { agent?: { session?: { id?: string; seq?: number } }; frame?: unknown }) => {
          if (payload.agent?.session?.id === sessionId) listener({ type: 'assistant-stream', frame: payload.frame });
        }, { global: true }));
        disposers.push(ctx.on('api-session/status', (id: string, running: boolean) => {
          if (id === sessionId) listener({ type: 'status', running });
        }, { global: true }));
      } catch { for (const dispose of disposers) dispose(); throw new HostError('unavailable'); }
      return () => { for (const dispose of disposers) dispose(); };
    },
  };
}

/** Promise<disposer> is the inspected Cordis startup effect shape: load awaits
 * startup; unload awaits the eventual disposer even if removal races startup. */
export async function apply(ctx: CompanionContext, input: Config | BundleConfig | undefined): Promise<() => Promise<void>> {
  const bundled = isBundleRow(input);
  // dshVersion is filled in below, once the running DSH's version is known.
  // The private folder moves from DSHMobile to DSHAnywhere here, before anything (even the log) writes to either; not
  // while an install-host companion's block, which names the old folder, is in the profile (that start then refuses).
  const profile = bundled ? ctx.get?.('profileContext') : undefined;
  const legacyActive = bundled && legacyCompanionActive(profile);
  // The DSH profile directory (profileContext.dir; else beside its cordis.patch.yml): its pnpm-lock.yaml and .npmrc.
  const profileDir = typeof profile?.dir === 'string' && isAbsolute(profile.dir) ? profile.dir
    : typeof profile?.patchPath === 'string' && isAbsolute(profile.patchPath) ? dirname(profile.patchPath) : undefined;
  const config: Config = bundled ? { ...(input ?? {}), configPath: legacyActive ? legacyConfigPath() : currentConfigPath(), dshVersion: '' } : input as Config;
  let adapter: Awaited<ReturnType<typeof createDshAdapter>> | undefined;
  let questions: ReturnType<typeof createQuestionBridge> | undefined;
  let dodo: ReturnType<typeof createDodo> | undefined, unregisterPreset: (() => Promise<void>) | undefined;
  const dodoTools: (() => unknown)[] = [];
  const unregisterTools = () => { for (const dispose of dodoTools.splice(0)) dispose(); };
  let progressFiber: { dispose(): unknown } | undefined;
  const logDir = 'configPath' in config && typeof config.configPath === 'string' && isAbsolute(config.configPath) ? dirname(config.configPath) : undefined;
  const log = logDir ? lifecycleLog(logDir) : () => {};
  log('starting', HOST_VERSION);
  try {
    if (bundled) {
      if (legacyActive) throw new HostError('companion_conflict');
      const version = runningDshVersion(profile);
      if (version === undefined || !isCompatibleDshVersion(version)) throw new HostError('unsupported_dsh_version');
      config.dshVersion = version;
      // Created once, like install-host's first run; an existing configuration is only loaded, never regenerated.
      if (!existsSync(config.configPath!)) await setupTailcat({ configPath: config.configPath!, dshVersion: version });
    }
    let hostConfig: HostConfiguration;
    if ('configPath' in config && config.configPath !== undefined) {
      if (!isAbsolute(config.configPath) || Object.keys(config).some(key => key !== 'configPath' && key !== 'dshVersion' && key !== 'generativeUi' && key !== 'nsh') || ('generativeUi' in config && typeof config.generativeUi !== 'boolean') || ('nsh' in config && (typeof config.nsh !== 'string' || !isAbsolute(config.nsh)))) throw new HostError('invalid_config');
      hostConfig = await loadConfiguration(config.configPath);
    } else hostConfig = config as HostConfiguration;
    const workspaceSource = await createWorkspaceSource(hostConfig, () => ctx.get?.('workspaceRegistry'));
    // Explicit folder grants stay unchanged. Only session lookup additionally sees Dodo's private root.
    const sessionSource = workspaceSource.kind === 'explicit' ? { ...workspaceSource, list: () => dodo?.workspaces() ?? workspaceSource.list() } : workspaceSource;
    // Optional Cordis services must use get(): absent direct getters throw.
    const sessions = () => ctx.get ? ctx.get('sessions') : ctx.sessions;
    const agents = () => ctx.get ? ctx.get('agents') : ctx.agents;
    const persistence = () => ctx.get ? ctx.get('sessionPersistence') : ctx.sessionPersistence;
    const sessionHeader = persistence() ? async (id: string, signal: AbortSignal) => {
      signal.throwIfAborted();
      const store = sessions(), backend = persistence();
      if (!backend) throw new HostError('unavailable');
      const live = store?.get(id);
      if (live) return live.header;
      const result = await backend.stat(id, { signal });
      signal.throwIfAborted();
      // Fresh proxies are normal; the backend's public identity survives them.
      const current = persistence();
      const identity = (service: NonNullable<typeof backend>) => Reflect.get(service, Symbol.for('cordis.original')) ?? service;
      if (!current || identity(current) !== identity(backend)) throw new HostError('unavailable');
      return sessions()?.get(id)?.header ?? result?.header;
    } : undefined;
    const sessionStatus = sessions() && agents() ? (id: string) => {
      const store = sessions(), registry = agents();
      if (!store || !registry) throw new HostError('unavailable');
      return { running: registry.get(id)?.status === 'running', updatedAt: store.get(id)?.header.createdAt ?? 0 };
    } : undefined;
    const fileUploads = ctx.get ? ctx.get('fileUploads') : ctx.fileUploads;
    const attachments = ctx.get ? ctx.get('attachments') : ctx.attachments;
    const userQuestions = ctx.get ? ctx.get('userQuestions') : ctx.userQuestions;
    const llm = ctx.get ? ctx.get('llm') : ctx.llm;
    if (userQuestions && ctx.sessionController.resolveAgent) questions = createQuestionBridge(listener => ctx.on('user-questions/request', listener, { global: true, prepend: true }));
    const answerContinued: Answer = async (sessionId, callId, answer, check) => {
      const resolved = await ctx.sessionController.resolveAgent!(sessionId);
      if ('error' in resolved) throw resolved.error;
      check();
      return userQuestions!.answer(resolved.agent, callId, answer);
    };
    // DSH 0.3.0 moved modelCatalog from sessionController to modelController.catalog().
    const modelCatalog = () => {
      const mc = ctx.get ? ctx.get('modelController') : ctx.modelController;
      return mc ? () => mc.catalog() : undefined;
    };
    adapter = await createDshAdapter({ dshVersion: config.dshVersion, sessionController: ctx.sessionController, modelCatalog,
      ...(fileUploads ? { fileUploads } : {}), ...(attachments ? { attachments } : {}),
      ...(llm ? { modelInfo: (provider, model, signal) => llm.resolveModelInfo(provider, model, signal) } : {}),
      ...(questions ? { questionBridge: questions, answerContinued } : {}),
      ...(ctx.agentPresets ? { agentPresets: ctx.agentPresets } : {}), workspaceSource: sessionSource, events: eventBridge(ctx), ...(sessionHeader ? { sessionHeader } : {}),
      ...(sessionStatus ? { sessionStatus, runningSubagentCounts: () => {
        const store = sessions(), registry = agents();
        if (!store || !registry) throw new HostError('unavailable');
        return runningSubagentCounts(registry.list(), store.list());
      } } : {}) });
    const configPath = 'configPath' in config && typeof config.configPath === 'string' ? config.configPath : undefined;
    // The Progress page: its own plugin (progress-plugin.ts), mounted from this bundle, provides the `progress` service;
    // the phone's calls use it while it is there.
    let progress: ProgressService | undefined;
    progressFiber = ctx.plugin?.(progressPlugin, configPath && isAbsolute(configPath) ? { dir: join(dirname(configPath), 'progress') } : {});
    ctx.inject?.(['progress'], progressCtx => { progress = progressCtx.progress; return () => { progress = undefined; }; });
    // A configured NSH is required, not preferred: building with another version gives the phone modules it cannot run.
    const nsh = config.nsh !== undefined ? (existsSync(config.nsh) ? config.nsh : undefined)
      : [process.env.NSH_BIN, join(homedir(), '.local/bin/nsh'), join(homedir(), '.nsh/bin/nsh'), '/opt/homebrew/bin/nsh', '/usr/local/bin/nsh'].find(path => path && existsSync(path));
    const ui = config.generativeUi && configPath && nsh ? createUiModules({ dir: join(dirname(configPath), 'ui'), nsh }) : undefined;
    // DSH's own protocol for the owner's phone, under /dsh on this server once DSH's web server is known (below).
    let dshRelay: DshRelay | undefined;
    let selfUpdate: SelfUpdate | undefined;
    let dodoForServer: typeof dodo;
    if (configPath && ctx.sessionController) {
      const definitions: Parameters<Register>[] = [];
      let allowlist = false;
      type Agent = { id: string; session: unknown; ctx: { tools: { restrict(filter: {allow:string[]}): () => void; get(name:string,scope:Agent):unknown } } };
      const secured = new WeakSet<object>();
      function secureAgent(agent: Agent, check: Check) {
        const identity = Reflect.get(agent,Symbol.for('cordis.original')) ?? agent;
        if (secured.has(identity)) return;
        if (!allowlist || typeof agent.ctx?.tools?.restrict !== 'function') { allowlist=false; throw Error('no-tool-allowlist'); }
        // Preset tools are inherited from the preset generation; read_image exists only with attachments.
        const readers = ['read','read_image','glob','grep'].filter(name => agent.ctx.tools.get(name,agent));
        check();
        agent.ctx.tools.restrict({allow:[...readers,...definitions.map(([tool])=>tool.name)]}); secured.add(identity);
      }
      dodo = createDodo({ dir: dirname(configPath), workspaceSource, ...(hostConfig.tailcat ? {hostId:hostConfig.tailcat.hostId}:{}), controller: ctx.sessionController, modelCatalog, registry: () => ctx.get?.('workspaceRegistry'),
        register: (...definition) => definitions.push(definition), hasTools: () => dodoTools.length === definitions.length,
        hasPresets: () => !!unregisterPreset, hasAllowlist: () => allowlist && !!ctx.sessionController.resolveAgent,
        secure: async (id, check) => {
          const resolved = await ctx.sessionController.resolveAgent!(id);
          if ('error' in resolved) throw resolved.error;
          secureAgent(resolved.agent as Agent, check);
        },
        on: listener => ctx.on('session/event', listener, { global: true }),
        removed: listener => ctx.on('session/disposed', session => listener(session.id), { global:true }),
        ...(questions ? { pending: id=>questions!.pending(id), answer: async (sid, callId, answer, check) => questions!.answer(sid, callId, answer, check) || answerContinued(sid, callId, answer, check) } : {}) });
      // Explicit configurations can expose this same directory under a different mobile workspace id.
      const home = join(dirname(configPath), 'dodo');
      const explicitId = workspaceSource.kind === 'explicit' && existsSync(home)
        ? (await workspaceSource.list()).find(w => w.path === realpathSync.native(home))?.id : undefined;
      dodoForServer = explicitId ? { ...dodo, workspaceId: () => explicitId } : dodo;
      ctx.on('agent/created', ({agent})=>{if(dodo && (dodo.scopes(agent.id).length || ctx.agentPresets?.presetForSession?.(agent.session)==='dodo'))secureAgent(agent, dodo.checkActive);}, {global:true});
      ctx.on('llm/stream', (request, next) => {
        const stream = next();
        return typeof request.sessionId === 'string' && dodo!.scopes(request.sessionId).length
          ? normalizeDodoStream(stream) : stream;
      }, { global: true });
      ctx.on('agent/pre-step', async ({ agent, step, signal }, next) => {
        const decision = await next();
        if (decision.kind !== 'enter' || (step === 1 && !decision.messages.length)) return decision;
        const batch = await dodo!.prepareStep(agent.id);
        signal.throwIfAborted();
        if (!batch) return decision;
        return { ...decision, messages: [...decision.messages, { id: batch.requestId, role: 'user',
          content: [{ type: 'text', text: batch.text }], source: { kind: 'user', rpcId: batch.requestId } }] };
      }, { global: true });
      const startDodo = () => dodo!.start().catch(() => console.warn('Dodo: startup failed; status will retry'));
      ctx.inject?.(['tools'], toolsCtx => {
        // Older registries without step-time resolution must not receive globally visible tools.
        const tools = toolsCtx.tools; if (typeof tools?.resolve !== 'function') return undefined;
        allowlist = typeof tools.restrict === 'function';
        try { for (const [tool, opts] of definitions) dodoTools.push(tools.register(tool, opts));
          for(const live of agents()?.list()??[])if(dodo!.scopes(live.id).length)secureAgent(live as unknown as Agent, dodo!.checkActive);
          void startDodo(); }
        catch (e) { unregisterTools(); throw e; }
        return () => { allowlist=false; unregisterTools(); };
      });
      unregisterPreset=await ctx.agentPresets?.register?.(dodoPreset); await startDodo();
    }
    const host = await startHostServer({ config: hostConfig, adapter, workspaceSource, sessionSource, profileDir, dsh: () => dshRelay, selfUpdate: () => selfUpdate, progress: () => progress, dodo: () => dodoForServer });
    if (configPath) ctx.inject?.(['connection'], connCtx => {
      const connection = connCtx.connection;
      if (!connection?.fetch?.register) return undefined;
      const record = hostConfig as unknown as Record<string, unknown>;
      const transport = record.tailcat ? 'tailcat' as const : 'direct' as const;
      const publicUrl = typeof record.publicUrl === 'string' ? record.publicUrl : undefined;
      const disposers = createMobileAdminRoutes({ state: host.state, configPath, dshVersion: config.dshVersion, transport, ...(publicUrl === undefined ? {} : { publicUrl }) }).map(route => connection.fetch!.register(route));
      return () => Promise.all(disposers.map(dispose => dispose()));
    });
    if (ui) ctx.inject?.(['tools'], toolsCtx => toolsCtx.tools?.register(uiTool(ui)));
    // DSH's own protocol for the owner's phone: the relay signs in exactly as the Desktop host does.
    ctx.inject?.(['connection', 'webServer'], webCtx => {
      const connection = webCtx.connection, web = webCtx.webServer;
      // Without the legacy authenticatedUrl (0.2.3-alpha.2 on), DSH's token plugin answers webserver/entry-url.
      if (!connection || !web || (!connection.authenticatedUrl && !webCtx.emit)) return undefined;
      const origin = () => `${web.protocol}//127.0.0.1:${String(web.port)}`;
      const relay = createDshRelay({ upstream: () => {
        const baseUrl = origin();
        return { origin: baseUrl, get loginUrl() { return hostLoginUrl(webCtx, connection, web, baseUrl); } };
      }, ...(ui ? { ui } : {}), selfSource: call => installSourceAllowed(call, profileDir) });
      dshRelay = relay;
      const updater = configPath ? createSelfUpdate({ dir: dirname(configPath), statePath: host.config.statePath, currentVersion: HOST_VERSION, profileDir, call: (method, args, check) => relay.call(method, args, undefined, check),
        allowed: id => { const d = host.state.getDevice(id); return !!d && d.grants.readWorkspaceIds.includes('*') && d.grants.executeWorkspaceIds.includes('*'); } }) : undefined;
      selfUpdate = updater;
      // An update DSH applied by stopping the instance that asked for it is finished by this one.
      void updater?.recover();
      return async () => { updater?.close(); selfUpdate = undefined; dshRelay = undefined; await relay.close(); };
    });
    let closed = false;
    // A DSH line the canary has not run yet still connects the phone; the log says so for the next look.
    log('running', HOST_VERSION, config.dshVersion && !isVerifiedDshVersion(config.dshVersion) ? `unverified-dsh-${config.dshVersion}` : undefined);
    return async () => {
      if (closed) return; closed = true;
      log('stopping', HOST_VERSION);
      unregisterTools(); await dodo?.dispose(); await unregisterPreset?.();
      questions?.close(); adapter!.dispose(); await progressFiber?.dispose();
      try { await host.close(); } catch { log('failed', HOST_VERSION, 'close'); throw new HostError('unavailable'); }
      log('stopped', HOST_VERSION);
    };
  } catch (error) {
    unregisterTools(); await dodo?.dispose(); await unregisterPreset?.();
    questions?.close(); adapter?.dispose(); await Promise.resolve(progressFiber?.dispose()).catch(() => {});
    const failure = error instanceof HostError ? error : new HostError('invalid_config');
    log('failed', HOST_VERSION, failure.code);
    throw failure;
  }
}

export default { name, inject, apply };
