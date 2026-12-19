import { Fragment, memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from './copy.js';

// No raw HTML (react-markdown drops it) and the default urlTransform drops javascript: links; links open in a new tab.
const plugins = [remarkGfm];
const textOf = (n: any): string => (n?.type === 'text' ? n.value : (n?.children ?? []).map(textOf).join(''));
// a fenced block gets its own Copy code button, shown on hover and focus of the block (chat.css)
const components = { a: ({ node: _n, ...p }: any) => <a {...p} target="_blank" rel="noreferrer noopener" />,
  pre: ({ node, ...p }: any) => <div className="codewrap"><pre {...p} /><CopyButton text={textOf(node).replace(/\n$/, '')} name="Copy code" /></div> };

/**
 * Cut the text at blank lines outside code fences, so a streaming reply re-renders only its last block: every finished block is the same string as
 * last time and Block's memo skips it. A blank line followed by an indented line or a list item stays inside its block (a loose list is one list).
 * ponytail: a reference link or footnote defined in a later block is not seen by an earlier one; use remark's own top-level nodes if that ever bites.
 */
export function blocks(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let fence = false;
  let gap = false; // a blank line outside a fence just passed: the next line decides whether the block ends here
  const lines = text.split('\n');
  for (const [i, line] of lines.entries()) {
    if (gap && line !== '' && !/^(\s|[-*+] |\d+[.)] )/.test(line)) { out.push(cur); cur = ''; }
    if (line !== '') gap = false;
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    cur += i < lines.length - 1 ? `${line}\n` : line;
    if (!fence && line === '') gap = true;
  }
  if (cur !== '') out.push(cur);
  return out;
}

const Block = memo(function Block({ text }: { text: string }) {
  return <Markdown remarkPlugins={plugins} components={components}>{text}</Markdown>;
});

export const Md = memo(function Md({ text }: { text: string }) {
  return <div className="md">{blocks(text).map((b, i) => <Fragment key={i}>{i > 0 && '\n'}<Block text={b} /></Fragment>)}</div>; // the "\n" is the one react-markdown puts between block nodes: the markup, and copied text, stay the same
});
