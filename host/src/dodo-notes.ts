import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DodoStore } from './dodo-store.ts';
import { INSTRUCTIONS_LIMIT, MEMORY_LIMIT } from './dodo-limits.ts';
import { DshCallError, HostError } from './errors.ts';
import type { Check } from './types.ts';

export { INSTRUCTIONS_LIMIT, MEMORY_LIMIT, NEAR_LIMIT } from './dodo-limits.ts';

export function writePrivateFile(path: string, text: string, check: Check) {
  check(); writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
}

type Change = { content: string; version: string } & ({ mode: 'replace' | 'append' } | { mode: 'edit'; old: string });
const versionOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

export function createNotes(home: string, store: DodoStore, hooks?: { beforeReplace?: () => void; changed?: (name: string, undone: boolean, actor: 'editor' | 'dodo' | 'external') => void; check?: Check }) {
  function current(name: string) {
    if (name !== 'MEMORY.md' && name !== 'AGENTS.md') throw new HostError('invalid_request');
    const path = join(home, name), limit = name === 'MEMORY.md' ? MEMORY_LIMIT : INSTRUCTIONS_LIMIT;
    let content = '';
    try {
      if (!lstatSync(path).isFile()) throw Error(`${name} must be a regular file.`);
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (!fstatSync(fd).isFile()) throw Error(`${name} must be a regular file.`);
        content = readFileSync(fd, 'utf8');
      } finally { closeSync(fd); }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return { name, content, version: versionOf(content), chars: [...content].length, limit };
  }
  function conflict({ name, version, content }: ReturnType<typeof current>) {
    return new DshCallError('conflict', `${name} changed (now version ${version}). Latest content:\n${content}`);
  }
  function previous(name: string): { change: string; version: string; content: string } | undefined {
    const raw = store.get('notes-previous:' + name);
    return raw ? JSON.parse(raw) : undefined;
  }
  function observe(name: string, check: Check) {
    const note = current(name), key = 'notes-observed:' + name, seen = store.get(key);
    if (seen !== note.version) {
      if (seen !== undefined) hooks?.changed?.(name, false, 'external');
      store.set(key, note.version, check);
    }
    return note;
  }
  function save(name: string, version: string, next: string, meta: string, check: Check) {
    const tmp = join(home, '.notes-' + randomUUID()), path = join(home, name);
    try {
      writePrivateFile(tmp, next, check);
      store.replaceNote(name, meta, check, () => {
        hooks?.beforeReplace?.();
        check();
        const latest = current(name);
        if (latest.version !== version) throw conflict(latest);
        renameSync(tmp, path);
      });
    } finally { rmSync(tmp, { force: true }); }
  }
  return {
    observe(check: Check) { for (const name of ['AGENTS.md', 'MEMORY.md']) observe(name, check); },
    read(name: string) {
      const note = hooks?.check ? observe(name, hooks.check) : current(name), prev = previous(name);
      return { ...note, change: prev?.version === note.version ? prev.change ?? null : null };
    },
    write(name: string, change: Change, check: Check, user = false) {
      const note = observe(name, check), { content: before, version, chars: currentChars, limit } = note;
      if (change.version !== version) throw conflict(note);
      let after = change.content;
      if (change.mode === 'append') {
        let end = after.length;
        while (end && after[end - 1] === '\n') end--;
        after = before + (before && !before.endsWith('\n') ? '\n' : '') + after.slice(0, end) + '\n';
      } else if (change.mode === 'edit') {
        const { old } = change, i = before.indexOf(old);
        if (!old || i < 0 || i !== before.lastIndexOf(old)) throw conflict(note);
        const end = i + old.length;
        after = before.slice(0, i) + after + before.slice(end + (!after && before[end] === '\n' ? 1 : 0));
      }
      const chars = [...after].length;
      if (chars > limit) throw new DshCallError('too_large', `${name} would be ${chars} of ${limit} characters (${chars - limit} over). It now holds ${currentChars} (${Math.round(currentChars / limit * 100)}%). Merge or delete entries in this turn, then write the whole file with mode replace and version ${version}. Current entries:\n${before}`);
      const newVersion = versionOf(after), id = randomUUID();
      save(name, version, after, JSON.stringify({ change: id, version: newVersion, content: before }), check);
      if (before !== after) hooks?.changed?.(name, false, user ? 'editor' : 'dodo');
      store.set('notes-observed:' + name, newVersion, check);
      return { name, version: newVersion, change: id, chars, limit, before, after };
    },
    undo(name: string, change: string, check: Check) {
      const note = observe(name, check), prev = previous(name);
      if (!prev || !prev.change || prev.change !== change || prev.version !== note.version) throw new DshCallError('conflict', `Cannot undo this change to ${name}.`);
      save(name, note.version, prev.content, '', check);
      hooks?.changed?.(name, true, 'editor');
      store.set('notes-observed:' + name, versionOf(prev.content), check);
    }
  };
}

export function diffLines(before: string, after: string, max = 40) {
  const lines = (text: string) => text ? text.replace(/\n$/, '').split('\n') : [];
  const a = lines(before), b = lines(after);
  let start = 0, endA = a.length, endB = b.length;
  while (start < Math.min(endA, endB) && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const diff = [...a.slice(start, endA).map(line => '- ' + line), ...b.slice(start, endB).map(line => '+ ' + line)];
  return diff.length > max ? [...diff.slice(0, max), `… ${diff.length - max} more lines`] : diff;
}
