// Opt-in fixed DSH 0.2.3-alpha.2 native tool chain. No loader, model, key or server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtime, sample, mode] = process.argv.slice(2);
const load = name => import(pathToFileURL(path.join(runtime, 'node_modules/@deepseek-ai', name, 'lib/index.js')));
const { Context } = await load('cordis');
const ctx = new Context();
let stage = 'composition';
try {
  assert(['workspace-write', 'read-only'].includes(mode));
  const mount = async (name, config = {}) => {
    const module = await load(name);
    await ctx.plugin(module.default ?? module, config);
  };
  for (const name of ['dsh-session', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-fs-local']) await mount(name);
  await mount('dsh-working-directory', { defaultDirectory: sample });
  for (const name of ['dsh-tools', 'dsh-tool-executor-native', 'dsh-sandbox-local']) await mount(name);
  await mount('dsh-sandbox-policy', { mode, workspaceRoot: sample });
  await mount('dsh-subprocess-local');
  await mount('dsh-bash-sandbox', { timeoutMs: 15000 });
  await mount('dsh-shell-env');
  await mount('dsh-user-approval', { policy: 'ask' });
  await mount('dsh-tool-bash');
  const session = ctx.sessions.create('sample-session', { meta: { cwd: sample } });
  const agent = { id: session.id, session, ctx };
  let expected, args, outcome, answers = 0;
  ctx.tools.guard(exec => exec.name === 'bash' && exec.agent?.id === agent.id && exec.callId === expected &&
    JSON.stringify(exec.arguments) === JSON.stringify(args) ? undefined : 'Fixed sample call only');
  ctx.on('approval/request', req => {
    assert.equal(req.callId, expected); assert.equal(req.toolName, 'bash'); assert.equal(req.agent.id, agent.id);
    answers++;
    return mode === 'workspace-write' ? 'rejected' : outcome;
  }, { global: true });
  const marker = path.join(sample, 'sample-marker.txt');
  for (const [index, allowed] of (mode === 'workspace-write' ? [[1, true]] : [[1, false], [2, true]])) {
    stage = 'execute';
    fs.writeFileSync(marker, 'sample');
    expected = 'sample-call-' + index; outcome = allowed ? 'allowed-once' : 'rejected'; answers = 0;
    args = { description: 'Remove synthetic marker', command: 'rm sample-marker.txt', workdir: sample,
      ...(mode === 'read-only' ? { sandbox_permissions: 'workspace-write', justification: 'Remove the scratch marker.' } : {}) };
    session.append('turn/start', { turn: index }); session.append('step/start', { turn: index, step: 0 });
    const batch = await ctx.tools.execute({ agent, log: { turn: index, step: 0 }, signal: AbortSignal.timeout(20000),
      calls: [{ type: 'tool_call', id: expected, name: 'bash', arguments: JSON.stringify(args) }] });
    const events = session.ownEvents(), call = events.find(e => e.type === 'tool/call' && e.data.callId === expected);
    const asked = events.filter(e => e.type === 'approval/asked' && e.data.callId === expected);
    const decided = asked.length && events.find(e => e.type === 'approval/decided' && e.data.id === asked[0].data.id);
    const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === expected);
    assert(call && result && call.seq < result.seq);
    assert.equal(answers, mode === 'read-only' ? 1 : 0);
    assert.equal(asked.length, answers);
    if (answers) {
      assert(call.seq < asked[0].seq && asked[0].seq < decided.seq && decided.seq < result.seq);
      assert.equal(decided.data.outcome, outcome);
    }
    assert.equal(fs.existsSync(marker), !allowed, 'Marker does not match approval outcome');
    assert.equal(batch.results[0].result.isError === true, !allowed);
    if (!allowed) assert.equal(fs.readFileSync(marker, 'utf8'), 'sample');
    console.log(JSON.stringify({ mode, allowed, answers, removed: !fs.existsSync(marker),
      callSeq: call.seq, askedSeq: asked[0]?.seq ?? null, decidedSeq: decided?.seq ?? null, resultSeq: result.seq }));
    session.append('step/end', { turn: index, step: 0 });
    session.append('turn/end', { turn: index, reason: { kind: 'completed' } });
  }
} catch (error) {
  console.log(JSON.stringify({ failed: true, stage, assertion: error?.code === 'ERR_ASSERTION' }));
  process.exitCode = 1;
} finally { await ctx.fiber.dispose(); }
