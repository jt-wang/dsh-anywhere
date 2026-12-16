import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { mathFromMarkdown } from 'mdast-util-math';
import { gfm } from 'micromark-extension-gfm';
import { math } from 'micromark-extension-math';
import type { FootnoteDefinition, Nodes } from 'mdast';

export function parseReportMarkdown(markdown: string) {
  return fromMarkdown(markdown, { extensions: [gfm(), math()], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()] });
}

/** HTML vetoes the entire turn; otherwise use GFM/math links, never Markdown-looking code. */
export function reportSessionLinks(markdown: string): Set<string> | undefined {
  const sessions = new Set<string>();
  const tree = parseReportMarkdown(markdown);
  const definitions = new Map<string, string>(), footnotes = new Map<string, FootnoteDefinition>();
  let hasHtml = false;
  const collect = (node: Nodes) => {
    if (node.type === 'html') hasHtml = true;
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === 'footnoteDefinition' && !footnotes.has(node.identifier)) footnotes.set(node.identifier, node);
    if ('children' in node) for (const child of node.children) collect(child);
  };
  collect(tree);
  if (hasHtml) return undefined;
  const referenced = new Set<string>(), pending: FootnoteDefinition[] = [];
  const visit = (node: Nodes) => {
    if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'definition' || node.type === 'footnoteDefinition') return;
    const url = node.type === 'link' ? node.url : node.type === 'linkReference' ? definitions.get(node.identifier) : undefined;
    if (url) {
      const session = /^#dsh-session\/([^/\s]+\/[^/\s]+)$/.exec(url)?.[1];
      if (session) sessions.add(session);
    }
    if (node.type === 'footnoteReference' && !referenced.has(node.identifier)) {
      referenced.add(node.identifier);
      const definition = footnotes.get(node.identifier);
      if (definition) pending.push(definition);
    }
    if ('children' in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  // NSH appends only referenced footnotes, including references found in their text.
  for (let i = 0; i < pending.length; i++) for (const child of pending[i]!.children) visit(child);
  return sessions;
}
