import type { Nodes } from 'mdast';
import { parseReportMarkdown } from './dodo-links.ts';

type Mention = { start: number; end: number; title: string; url?: string };
export function sessionReportLink(host: string, id: string, title: string): string {
  const label = (title || 'Untitled session').replace(/\s+/g, ' ').replace(/[\\`*_[\]<>()]/g, '\\$&');
  return `[${label}](#dsh-session/${host}/${id})`;
}
const label = (node: Nodes): string | undefined => {
  if (node.type === 'text') return node.value;
  if (!('children' in node)) return undefined;
  const parts = node.children.map(label);
  return parts.some(part => part === undefined) ? undefined : parts.join('');
};
const hasHtml = (node: Nodes): boolean => node.type === 'html' ||
  ('children' in node && node.children.some(hasHtml));

/** Normalize completed Dodo text before DSH assembles and persists its reply. */
export function renderDodoReport(markdown: string): string {
  if (!markdown.includes('#dsh-session/')) return markdown;
  const tree = parseReportMarkdown(markdown), definitions = new Map<string, string>();
  const edits: { start: number; end: number; text: string }[] = [];
  const collect = (node: Nodes) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if ('children' in node) node.children.forEach(collect);
  };
  collect(tree);
  const paragraph = (node: Nodes) => {
    if (hasHtml(node)) return;
    const groups: { nodes: Nodes[]; links: Mention[] }[] = [{ nodes: [], links: [] }];
    let group = groups[0]!;
    const visit = (n: Nodes) => {
      const start = n.position?.start.offset, end = n.position?.end.offset;
      if (start === undefined || end === undefined) return;
      const url = n.type === 'link' ? n.url : n.type === 'linkReference' ? definitions.get(n.identifier) : undefined;
      if (url && /^#dsh-session\/[^/\s]+\/[^/\s]+$/.test(url)) {
        const title = label(n);
        if (title) group.links.push({ start, end, title, url });
        return;
      }
      if (n.type === 'text') {
        // Segment only parsed prose, never Markdown destinations or code contents.
        let cursor = start;
        for (const match of n.value.matchAll(/[.!?]+(?:["'”’）)]*)(?:\s+|$)|[。！？]+/gu)) {
          // Escapes/entities change source offsets: leave this text node alone.
          if (markdown.slice(start, end) !== n.value) return;
          const boundary = start + match.index + match[0].length;
          group.nodes.push({ ...n, value: markdown.slice(cursor, boundary), position: { start: { ...n.position!.start, offset: cursor }, end: { ...n.position!.end, offset: boundary } } });
          group = { nodes: [], links: [] }; groups.push(group); cursor = boundary;
        }
        if (cursor < end) group.nodes.push({ ...n, value: markdown.slice(cursor, end), position: { start: { ...n.position!.start, offset: cursor }, end: n.position!.end } });
        return;
      }
      if (n.type === 'strong') {
        // Keep a whole bold title's delimiters in its replacement range.
        if (n.children.length === 1 && n.children[0]!.type === 'text' && !/[.!?。！？]/u.test(n.children[0]!.value)) { group.nodes.push(n); return; }
      }
      if (n.type === 'emphasis' || n.type === 'strong' || n.type === 'delete') n.children.forEach(visit);
      // Links to other destinations, images, code, math and HTML are opaque.
    };
    if ('children' in node) node.children.forEach(visit);
    for (const sentence of groups) {
      const sessions = new Map<string, Mention[]>();
      for (const link of sentence.links) {
        const key = link.url! + '\n' + link.title.toLowerCase();
        const links = sessions.get(key) ?? []; links.push(link); sessions.set(key, links);
      }
      for (const links of sessions.values()) {
        const first = links[0]!, title = first.title.toLowerCase();
        // An identical title for a different session is not evidence of identity.
        if (sentence.links.some(l => l.title.toLowerCase() === title && l.url !== first.url)) continue;
        const mentions = [...links];
        for (const n of sentence.nodes) {
          const value = label(n), from = n.position!.start.offset!, to = n.position!.end.offset!;
          // Case folding may expand characters, invalidating source offsets.
          if (value === undefined || value.toLowerCase().length !== value.length || title.length !== first.title.length) continue;
          const raw = markdown.slice(from, to);
          if (n.type !== 'strong' && raw !== value) continue;
          let cursor = 0, index: number;
          while ((index = value.toLowerCase().indexOf(title, cursor)) !== -1) {
            cursor = index + first.title.length;
            if (/[\p{L}\p{N}\p{M}_]$/u.test(value.slice(0, index)) || /^[\p{L}\p{N}\p{M}_]/u.test(value.slice(cursor))) continue;
            let start = from + index, end = from + cursor;
            if (n.type === 'strong') {
              if (index !== 0 || cursor !== value.length) continue;
              start = from; end = to;
            } else {
              const pairs: Record<string, string> = { '"': '"', "'": "'", '“': '”', '‘': '’', '「': '」', '『': '』' };
              if (pairs[markdown[start - 1]!] && pairs[markdown[start - 1]!] === markdown[end]) { start--; end++; }
            }
            mentions.push({ start, end, title: first.title });
          }
        }
        mentions.sort((a, b) => a.start - b.start);
        // Only erase a redundant label connected by punctuation, or a trailing
        // appositive link. Retain clauses needing a language-specific rewrite.
        let kept = mentions[0];
        for (const next of mentions.slice(1)) {
          if (!kept || (!kept.url && !next.url)) { kept = next; continue; }
          const gap = markdown.slice(kept.end, next.start);
          const adjacent = /^[ \t:：—–-]*(?:[(（][ \t]*)?$/u.test(gap);
          const tail = markdown.slice(next.end, node.position!.end.offset!);
          const trailing = !kept.url && !!next.url && /^(?:[.!?。！？]|\s*$)/u.test(tail) &&
            (/^[ \t]+session[ \t]+$/iu.test(gap) || /[:：—–-][ \t]*$/u.test(gap));
          if (!adjacent && !trailing) { kept = next; continue; }
          const link = next.url ? next : kept;
          const text = markdown.slice(link.start, link.end);
          let end = next.end;
          if (adjacent) {
            const opening = gap.trim().at(-1), closing = markdown[end];
            if ((opening === '(' && closing === ')') || (opening === '（' && closing === '）')) end++;
            edits.push({ start: kept.start, end, text });
          } else {
            edits.push({ start: kept.start, end: kept.end, text });
            const separator = /[ \t:：—–-]+$/u.exec(gap)![0].length;
            edits.push({ start: next.start - separator, end, text: '' });
          }
          // Multiple adjacent mentions are handled in a fresh parse, avoiding
          // overlapping source edits and preserving the original link bytes.
          return;
        }
      }
    }
  };
  const walk = (node: Nodes) => {
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') { paragraph(node); return; }
    if (node.type === 'code' || node.type === 'html' || node.type === 'definition') return;
    if ('children' in node) node.children.forEach(walk);
  };
  walk(tree);
  if (!edits.length) return markdown;
  for (const edit of edits.sort((a, b) => b.start - a.start)) markdown = markdown.slice(0, edit.start) + edit.text + markdown.slice(edit.end);
  return renderDodoReport(markdown);
}

type Chunk = { type: string; index?: number; text?: string; block?: { type: string; text?: string; [key: string]: unknown }; [key: string]: unknown };

/** DSH 0.2.3 BlockAssembler treats block-end as authoritative, including delta-only adapters. */
export async function* normalizeDodoStream(source: AsyncIterable<Chunk>): AsyncIterable<Chunk> {
  const partial = new Map<number, string>(), closed = new Set<number>();
  for await (const chunk of source) {
    if (chunk.type === 'text-delta' && chunk.index !== undefined && !closed.has(chunk.index))
      partial.set(chunk.index, (partial.get(chunk.index) ?? '') + chunk.text!);
    if (chunk.type === 'block-end' && chunk.index !== undefined) {
      partial.delete(chunk.index);
      if (!closed.has(chunk.index) && chunk.block?.type === 'text') {
        closed.add(chunk.index);
        yield { ...chunk, block: { ...chunk.block, text: renderDodoReport(chunk.block.text!) } };
        continue;
      }
      closed.add(chunk.index);
    }
    if (chunk.type === 'finish') for (const [index, text] of partial) {
      yield { type: 'block-end', index, block: { type: 'text', text: renderDodoReport(text) } };
    }
    yield chunk;
  }
}
