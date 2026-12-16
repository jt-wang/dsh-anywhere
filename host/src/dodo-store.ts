import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Check } from './types.ts';
export function nextOccurrence(at: string, now: number): number {
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(at) && Number.isFinite(Date.parse(at)))
    return Date.parse(at);
  const fields = new Map<string, string>();
  for (const part of at.replace(/^RRULE:/, '').split(';')) {
    const m = /^(FREQ|BYHOUR|BYMINUTE|BYDAY)=([^=;]+)$/.exec(part);
    if (!m || fields.has(m[1]!))
      throw Error('Invalid RRULE.');
    fields.set(m[1]!, m[2]!);
  }
  const freq = fields.get('FREQ'), days = fields.get('BYDAY')?.split(','), names = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  if (!['DAILY', 'WEEKLY'].includes(freq ?? '') || days?.some(d => !names.includes(d)))
    throw Error('Invalid frequency or BYDAY.');
  const values = (key: string, max: number) => (fields.get(key) ?? '0').split(',').map(v => {
    if (!/^\d{1,2}$/.test(v) || Number(v) > max)
      throw Error(`Invalid ${key}.`);
    return Number(v);
  }).sort((a, b) => a - b);
  const hours = values('BYHOUR', 23), minutes = values('BYMINUTE', 59), start = new Date(now);
  for (let day = 0; day <= 14; day++) {
    const date = new Date(start);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + day);
    if (!(days ?? (freq === 'WEEKLY' ? [names[start.getDay()]] : names)).includes(names[date.getDay()]!))
      continue;
    for (const hour of hours)
      for (const minute of minutes) {
        const due = new Date(date);
        due.setHours(hour, minute, 0, 0);
        if (due.getHours() === hour && due.getTime() > now)
          return due.getTime();
      }
  }
  throw Error('No next occurrence.');
}
export type Event = {
  id: string;
  source: string;
  type: string;
  subject: string;
  time: number;
  data: Record<string, unknown>;
};
export class DodoStore {
  private db: DatabaseSync;
  constructor(dir: string) {
    const path = join(dir, 'dodo.sqlite');
    closeSync(openSync(path, 'a', 0o600));
    this.db = new DatabaseSync(path, { timeout: 5000, allowExtension: false });
    // Events are immutable, including untargeted events. Only delivery rows track admission and completion.
    const deliveries = `CREATE TABLE IF NOT EXISTS deliveries(subscriber TEXT,event_id TEXT REFERENCES events(id),request_id TEXT,delivered_at INTEGER,PRIMARY KEY(subscriber,event_id))`;
    this.db.exec(`PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
  CREATE TABLE IF NOT EXISTS grants(principal TEXT,action TEXT,scope TEXT,PRIMARY KEY(principal,action,scope));
  CREATE TABLE IF NOT EXISTS subscriptions(id TEXT PRIMARY KEY,subscriber TEXT,selector TEXT,UNIQUE(subscriber,selector));
  CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,source TEXT,type TEXT,subject TEXT,time INTEGER,data TEXT,v INTEGER);
  ${deliveries};
  CREATE TABLE IF NOT EXISTS timers(id TEXT PRIMARY KEY,subscriber TEXT,at TEXT,due INTEGER,type TEXT,data TEXT);`);
    if (this.db.prepare('PRAGMA foreign_key_list(deliveries)').get()?.on_delete === 'CASCADE')
      this.db.exec(`BEGIN IMMEDIATE; ALTER TABLE deliveries RENAME TO old_deliveries; ${deliveries};
        INSERT INTO deliveries SELECT * FROM old_deliveries ORDER BY rowid; DROP TABLE old_deliveries; COMMIT`);
    this.db.exec('CREATE INDEX IF NOT EXISTS delivery_event ON deliveries(event_id)');
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS worker_owner ON grants(scope) WHERE action='own'");
  }
  get(key: string) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value as string | undefined; }
  set(key: string, value: string, check: Check) { check(); this.db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run(key, value); }
  replaceNote(name: string, previous: string, check: Check, replace: () => void) {
    check(); this.db.exec('BEGIN IMMEDIATE');
    try {
      this.set('notes-previous:' + name, previous, check);
      replace();
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  scopes(id: string, action?: string) { return this.db.prepare("SELECT DISTINCT scope FROM grants WHERE principal=? AND action!='own' AND (? IS NULL OR action=?)").all('session:' + id, action ?? null, action ?? null).map(r => String(r.scope)); }
  owner(session: string) { return (this.db.prepare("SELECT principal FROM grants WHERE action='own' AND scope=?").get('session:' + session)?.principal as string | undefined)?.slice(8); }
  claim(id: string, session: string, check: Check) { check(); this.db.prepare("INSERT OR IGNORE INTO grants VALUES(?,'own',?)").run('session:' + id, 'session:' + session); }
  grant(id: string, check: Check) { check(); this.db.prepare("INSERT OR IGNORE INTO grants VALUES(?1,'read','*'),(?1,'execute','*'),(?1,'respond','*')").run({ '1': 'session:' + id }); }
  forget(id: string, check: Check) {
    check();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM grants WHERE principal=?').run('session:' + id);
      for (const table of ['subscriptions', 'timers'])
        this.db.prepare(`DELETE FROM ${table} WHERE subscriber=?`).run(id);
      this.db.prepare('DELETE FROM meta WHERE instr(key, ?) = 1').run('dispatch:[' + JSON.stringify(id) + ',');
      this.db.exec('COMMIT');
    }
    catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  subscribers() { return this.db.prepare("SELECT DISTINCT principal FROM grants WHERE action!='own'").all().map(r => String(r.principal).slice(8)); }
  subscribe(subscriber: string, selector: string, check: Check) {
    check();
    return String(this.db.prepare('INSERT INTO subscriptions VALUES(?,?,?) ON CONFLICT(subscriber,selector) DO UPDATE SET selector=excluded.selector RETURNING id').get(randomUUID(), subscriber, selector)!.id);
  }
  unsubscribe(subscriber: string, id: string, check: Check) { check(); return !!this.db.prepare('DELETE FROM subscriptions WHERE subscriber=? AND id=?').run(subscriber, id).changes; }
  selectors(subscriber: string) { return this.db.prepare('SELECT selector FROM subscriptions WHERE subscriber=?').all(subscriber).map(r => String(r.selector)); }
  stopped(subscriber: string, session: string) { return this.get('unwatch:' + JSON.stringify([subscriber, session])) === '1'; }
  unwatch(subscriber: string, session: string, check: Check) {
    this.set('unwatch:' + JSON.stringify([subscriber, session]), '1', check);
    this.discard(subscriber, ['session:' + session], check);
  }
  resume(subscriber: string, session: string, check: Check) { this.set('unwatch:' + JSON.stringify([subscriber, session]), '0', check); }
  recipients(subject: string, workspace: unknown) {
    const owner = this.owner(subject.slice('session:'.length));
    return this.db.prepare('SELECT DISTINCT subscriber FROM subscriptions WHERE selector IN (?,?)').all(subject, 'workspace:' + workspace)
      .map(r => String(r.subscriber)).filter(sub => (!owner || sub === owner) && !subject.endsWith('/' + sub) && !this.stopped(sub, subject.slice('session:'.length)));
  }
  append(e: Event, check: Check, direct?: string) {
    const targets = direct ? [direct] : this.recipients(e.subject, e.data.workspace);
    check(); this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.db.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?,?,?,?,1)').run(e.id, e.source, e.type, e.subject, e.time, JSON.stringify(e.data)).changes) {
        if (e.type === 'session.turn_end') this.rememberEnd(e.subject, e.time, check);
        for (const sub of targets)
          if (!(e.source === 'dsh' && e.type === 'session.turn_end' && typeof e.data.seq === 'number' && this.get('read-end-linked:' + JSON.stringify([sub, e.subject, e.data.seq])) === '1'))
            this.db.prepare('INSERT INTO deliveries VALUES(?,?,NULL,NULL)').run(sub, e.id);
      }
      this.db.exec('COMMIT');
    }
    catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  pending(waking = false) { return this.db.prepare("SELECT DISTINCT subscriber FROM deliveries JOIN events ON id=event_id WHERE delivered_at IS NULL AND (?=0 OR type NOT IN ('notes.undone','notes.changed')) AND EXISTS (SELECT 1 FROM grants WHERE principal='session:'||subscriber AND action!='own')").all(Number(waking)).map(r => String(r.subscriber)); }
  readEnd(sub: string, subject: string, seq: number, check: Check) {
    // Legacy read-only acknowledgements do not prove that the owner saw a linked reply.
    this.set('read-end-linked:' + JSON.stringify([sub, subject, seq]), '1', check);
    // Never alter an admitted or uncertain batch: its request ID must replay unchanged.
    check(); this.db.prepare(`DELETE FROM deliveries WHERE subscriber=? AND request_id IS NULL AND delivered_at IS NULL
      AND event_id IN (SELECT id FROM events WHERE subject=? AND source='dsh' AND type='session.turn_end' AND json_extract(data,'$.seq')=?)`).run(sub, subject, seq);
  }
  private rememberEnd(subject: string, time: number, check: Check) {
    const key = 'ended:' + subject;
    if (time > Number(this.get(key) ?? -Infinity)) this.set(key, String(time), check);
  }
  lastEnded(subject: string) {
    const time = this.db.prepare(`SELECT max(t) AS t FROM (SELECT CAST(value AS INTEGER) AS t FROM meta WHERE key=? UNION ALL SELECT max(time) FROM events WHERE subject=? AND type='session.turn_end')`).get('ended:' + subject, subject)!.t;
    return time === null ? undefined : Number(time);
  }
  discard(sub: string, subjects: readonly string[], check: Check) {
    if (!subjects.length) return;
    check(); this.db.prepare(`DELETE FROM deliveries WHERE subscriber=? AND request_id IS NULL AND delivered_at IS NULL AND event_id IN (SELECT id FROM events WHERE subject IN (SELECT value FROM json_each(?)))`).run(sub, JSON.stringify(subjects));
  }
  batch(sub: string, subjects: readonly string[], check: Check, context = false) {
    // An uncertain batch must replay whole with its original ID, never acknowledge a newly hidden member.
    const rows = this.db.prepare(`WITH visible AS (SELECT value FROM json_each(?)), blocked AS (
      SELECT request_id FROM deliveries JOIN events ON id=event_id WHERE subscriber=? AND delivered_at IS NULL
      AND request_id IS NOT NULL AND subject NOT IN visible)
      SELECT events.*,request_id FROM deliveries JOIN events ON id=event_id WHERE subscriber=? AND delivered_at IS NULL
      AND subject IN visible AND (type IN ('notes.undone','notes.changed'))=? AND (request_id IS NULL OR request_id NOT IN blocked) ORDER BY request_id IS NULL, request_id, deliveries.rowid LIMIT 50`).all(JSON.stringify(subjects), sub, sub, Number(context));
    if (!rows.length)
      return;
    const batch = rows.filter(r => r.request_id === rows[0]!.request_id), ids = batch.map(r => String(r.id));
    const requestId = String(batch[0]!.request_id ?? 'dodo-inbox-' + createHash('sha256').update(JSON.stringify([sub, ...ids])).digest('hex'));
    check();
    if (!batch[0]!.request_id)
      this.db.prepare(`UPDATE deliveries SET request_id=? WHERE subscriber=? AND event_id IN (${ids.map(() => '?').join(',')})`).run(requestId, sub, ...ids);
    const lines = batch.map(r => {
      const data = JSON.parse(String(r.data));
      // Only the host's notes path owns attribution; tool and timer payloads may use the same business field.
      const notes = String(r.id).startsWith('notes:') && r.source === 'dodo' && (r.type === 'notes.changed' || r.type === 'notes.undone');
      const { presentation, ...detail } = notes ? data : {};
      return JSON.stringify({ event: r.type, session: String(r.subject).replace(/^session:/, ''), workspace: String(data.workspace ?? ''), workspace_name: data.workspace_name, title: String(data.title ?? ''), link: data.link, detail: (notes ? JSON.stringify(detail) : String(r.data)).slice(0, 350),
        ...(presentation && { presentation: { ...presentation, time: Number(r.time) } }) });
    });
    return { requestId, text: [`[Dodo inbox: ${batch.length} events]`, ...lines].join('\n') };
  }
  delivered(sub: string, id: string, now: number, check: Check) { check(); this.db.prepare('UPDATE deliveries SET delivered_at=? WHERE subscriber=? AND request_id=?').run(now, sub, id); }
  timer(sub: string, at: string, type: string, data: object, now: number, check: Check) {
    if (Number(this.db.prepare('SELECT count(*) n FROM timers WHERE subscriber=?').get(sub)!.n) >= 100)
      throw Error('Timer limit reached.');
    const id = randomUUID();
    check();
    this.db.prepare('INSERT INTO timers VALUES(?,?,?,?,?,?)').run(id, sub, at, nextOccurrence(at, now), type, JSON.stringify(data));
    return id;
  }
  scan(host: string, now: number, check: Check) {
    check();
    for (const r of this.db.prepare('SELECT * FROM timers WHERE due<=?').all(now)) {
      const sub = String(r.subscriber);
      this.append({ id: `timer:${r.id}:${r.due}`, source: 'timer', type: String(r.type), subject: `session:${host}/${sub}`, time: now, data: JSON.parse(String(r.data)) }, check, sub);
      if (String(r.at).includes('FREQ='))
        this.db.prepare('UPDATE timers SET due=? WHERE id=?').run(nextOccurrence(String(r.at), now), r.id!);
      else
        this.db.prepare('DELETE FROM timers WHERE id=?').run(r.id!);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const expired = this.db.prepare(`SELECT id,subject,type,time FROM events WHERE time<=? AND NOT EXISTS
        (SELECT 1 FROM deliveries WHERE event_id=events.id AND (delivered_at IS NULL OR delivered_at>?))`).all(now - 30 * 86400000, now - 30 * 86400000);
      const removeDeliveries = this.db.prepare('DELETE FROM deliveries WHERE event_id=?'), removeEvent = this.db.prepare('DELETE FROM events WHERE id=?');
      for (const { id, subject, type, time } of expired) {
        // Preserve pre-upgrade ends before retention removes the only record.
        if (type === 'session.turn_end') this.rememberEnd(String(subject), Number(time), check);
        removeDeliveries.run(id!); removeEvent.run(id!);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close() { this.db.close(); }
}
