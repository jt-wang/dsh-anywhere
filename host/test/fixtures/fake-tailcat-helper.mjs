// Deterministic IPC v3 fake of dsh-tailcat-host (docs/TAILCAT.md). Synthetic keys only.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const log = value => { if (process.env.FAKE_TAILCAT_LOG) appendFileSync(process.env.FAKE_TAILCAT_LOG, JSON.stringify(value) + '\n'); };
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
const NORMAL = 'tcfake-normal-address', PAIRING = 'tcfake-pairing-address';
let state = null, allowed = [], serial = 0, buffer = '';
const pendingAcks = new Map();
let windowsOpened = 0;
let asking = null; // an emoji window's open question: resolves with the computer's answer

function persist() {
  const id = String(++serial);
  emit({ event: 'persist', id, state, allowedClients: allowed });
  return new Promise(resolve => pendingAcks.set(id, resolve));
}
async function setAllowed(keys) {
  allowed = [...keys];
  if (!(await persist())) { emit({ event: 'error', code: 'operation-failed' }); return; }
  emit({ event: 'ready', address: allowed.length ? NORMAL : '' });
}
async function command(message) {
  if (message.version === 3) {
    // Offline with no identity yet: the real helper cannot pick a DERP region and exits start-failed.
    if (process.env.FAKE_TAILCAT_OFFLINE && message.state === null) { emit({ event: 'error', code: 'start-failed' }); process.exit(1); }
    state = message.state ?? 'fake-node-state-1';
    allowed = message.allowedClients;
    if (process.env.FAKE_TAILCAT_CRASH_ONCE && !existsSync(process.env.FAKE_TAILCAT_CRASH_ONCE)) {
      writeFileSync(process.env.FAKE_TAILCAT_CRASH_ONCE, 'crashed');
      setTimeout(() => process.exit(3), 50);
      return;
    }
    if (allowed.length) await setAllowed(allowed); else { if (message.state === null) await persist(); emit({ event: 'ready', address: '' }); }
    return;
  }
  if (message.command === 'ack') {
    if (process.env.FAKE_TAILCAT_DB) {
      // Proves ack-after-commit: the host's committed row is visible from another connection.
      const db = new DatabaseSync(process.env.FAKE_TAILCAT_DB, { readOnly: true });
      try { log({ ack: message.id, ok: message.ok, committedState: db.prepare('SELECT state FROM tailcat_state WHERE id=1').get()?.state ?? null }); } finally { db.close(); }
    }
    pendingAcks.get(message.id)?.(message.ok); pendingAcks.delete(message.id);
  } else if (message.command === 'pair' && message.emoji === true) {
    // An emoji window: only the v2 invite, then (with AUTOPAIR) one question the host answers with confirm.
    emit({ event: 'pairing2', invite: JSON.stringify({ v: 2, name: 'fake', exp: Math.floor(Date.now() / 1000) + 120, pk: 'K'.repeat(43), psk: 'fake-code', via: [] }), expiresAt: Math.floor(Date.now() / 1000) + 120 });
    const phone = process.env.FAKE_TAILCAT_AUTOPAIR;
    if (phone) setTimeout(async () => {
      emit({ event: 'pairRequest', device: 'Synthetic phone', route: 'tailcat', emoji: ['🐶', '🌙', '🍕', '🔑'] });
      const approve = await new Promise(resolve => { asking = resolve; });
      asking = null;
      if (!approve) { emit({ event: 'pairingClosed' }); return; }
      if (!allowed.includes(phone)) { allowed = [...allowed, phone]; if (!(await persist())) return; }
      emit({ event: 'paired', address: NORMAL, client: phone, window: message.window ?? '' });
    }, 50);
  } else if (message.command === 'confirm') {
    if (asking) asking(message.approve === true); else emit({ event: 'error', code: 'nothing-to-confirm' });
  } else if (message.command === 'pair') {
    // FAKE_TAILCAT_PAIRING_DELAYS: ms before the pairing event, per window in order (the helper still busy); default 0.
    const window = windowsOpened, opening = Number((process.env.FAKE_TAILCAT_PAIRING_DELAYS ?? '').split(',')[window] || 0);
    // FAKE_TAILCAT_WINDOW_SECONDS: each window's lifetime in order; default 120.
    const seconds = Number((process.env.FAKE_TAILCAT_WINDOW_SECONDS ?? '').split(',')[window] || 120);
    setTimeout(() => emit({ event: 'pairing', address: PAIRING, port: 48932, key: 'privkey:' + '1'.repeat(64), proof: 'P'.repeat(43), expiresAt: Math.floor(Date.now() / 1000) + seconds }), opening);
    // FAKE_TAILCAT_AUTOPAIR: the phone key, or one per window in order (the last for any after).
    const phones = (process.env.FAKE_TAILCAT_AUTOPAIR ?? '').split(','), phone = phones[Math.min(window, phones.length - 1)];
    // FAKE_TAILCAT_PAIR_DELAYS: ms before the phone pairs, per window in order ("-" = no phone); default 50 each.
    const delay = (process.env.FAKE_TAILCAT_PAIR_DELAYS ?? '').split(',')[windowsOpened++] || '50';
    if (phone && delay !== '-') setTimeout(async () => {
      if (!allowed.includes(phone)) { allowed = [...allowed, phone]; if (!(await persist())) return; }
      // FAKE_TAILCAT_PAIRED_AFTER: ms between the persist and paired. FAKE_TAILCAT_OLD_HELPER: paired without its window.
      await new Promise(resolve => setTimeout(resolve, Number(process.env.FAKE_TAILCAT_PAIRED_AFTER ?? 0)));
      emit(process.env.FAKE_TAILCAT_OLD_HELPER ? { event: 'paired', address: NORMAL, client: phone } : { event: 'paired', address: NORMAL, client: phone, window: message.window ?? '' });
    }, Number(delay));
  } else if (message.command === 'cancelPairing') emit({ event: 'pairingClosed' });
  else if (message.command === 'setAllowed') await setAllowed(message.allowedClients);
  else emit({ event: 'error', code: 'invalid-command' });
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
    const message = JSON.parse(line); log({ received: message });
    void command(message);
  }
});
process.stdin.on('end', () => process.exit(0));
