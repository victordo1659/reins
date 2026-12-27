import { createContext, Fragment, memo, useContext } from 'react';
import Markdown, { defaultUrlTransform, type Options } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { showText } from '../../core/src/display.js';
import { Code } from './Code.js';
import { FileMedia } from './Media.js';

// No raw HTML (react-markdown drops it). A web or mail link opens in a new tab; any other has nowhere to go from here (a file of the project, a
// part of the page), so it is drawn as its words, with the path after them when it is one.
// one `~` is a plain sign ("2~3 days", a short Windows path); only `~~two~~` strikes out
const plugins: Options['remarkPlugins'] = [[remarkGfm, { singleTilde: false }], [remarkMath, { singleDollarTextMath: false }], () => displayMath];
// KaTeX reaches the page as React elements, not as HTML text: the page's policy refuses a style in HTML text. `maxSize`: no formula draws a huge box.
const drawn: Options['rehypePlugins'] = [[rehypeKatex, { strict: 'ignore', maxSize: 20 }]];
const BIG = '\\displaystyle ';
/** A formula that `mathText` marked as one of its own line. */
function displayMath(n: any): void {
  if (n.type === 'inlineMath' && n.value.startsWith(BIG)) n.data.hProperties.className = ['language-math', 'math-display'];
  n.children?.forEach(displayMath);
}
// In order: a code fence (also one still open), a code span, $$ $$, \[ \], \( \), $ $. Code is matched to be left alone. No formula goes past a blank line.
// One `$` is mostly money or a shell name, so a pair counts only with no space inside its ends and no letter or digit outside them.
const MATH = /^[ \t>]*(?:[-*+] |\d+[.)] )*(`{3,}|~{3,})[^\n]*(?:\n(?![ \t>]*\1)[^\n]*)*(?:\n[ \t>]*\1[^\n]*)?|(`+)(?!`)(?:(?!\n\n)[^])*?(?<!`)\2(?!`)|(?<!\\)\$\$((?:(?!\n\n)[^$])+)\$\$|(?<!\\)\\\[((?:(?!\n\n)[^])+?)\\\]|(?<!\\)\\\(((?:(?!\n\n)[^])+?)\\\)|(?<![\\$\w])\$(?![\s$])([^$\n`]*[^\s\\$`])\$(?![\w$])/gm;
/** Every way a model writes a formula, as the one form the parser takes: `$$x$$` on one line (a line that starts with `=` or `-` would be markdown). */
export const mathText = (text: string): string => (/[$\\]/.test(text) ? text.replace(MATH, (all, _fence, _tick, a, b, c, d) => {
  const big = a ?? b, x = (big ?? c ?? d)?.replace(/\s*\n\s*/g, ' ').trim();
  return x ? `$$${big === undefined ? '' : BIG}${x}$$` : all;
}) : text);
const textOf = (n: any): string => (n?.type === 'text' ? n.value : (n?.children ?? []).map(textOf).join(''));
const WEB = /^(https?|mailto):/i;
/** A web link, a path or a file: address as it is; any other scheme (javascript:) is dropped. "C:" is a drive, not a scheme. */
const urlOf = (url: string, key: string) => ((key === 'href' || key === 'src') && /^(file:|[a-z]:)/i.test(url) ? url : defaultUrlTransform(url));
/** The path as it was written: markdown gives it percent-encoded. */
const pathOf = (url: string) => { try { return showText(decodeURI(url)); } catch { return showText(url); } };
const InLink = createContext(false);
const Link = ({ node, href = '', children, ...p }: any) => {
  if (WEB.test(href)) return <a {...p} href={href} target="_blank" rel="noreferrer noopener"><InLink.Provider value>{children}</InLink.Provider></a>;
  const path = href.startsWith('#') ? '' : pathOf(href);
  return <>{children}{path && path !== textOf(node) && ` (${path})`}</>;
};
/** The chat a text belongs to: a picture named by path is read from its folder. '' outside a chat. */
export const ChatIdCtx = createContext('');
const Img = ({ src = '', alt = '', title }: any) => {
  const session = useContext(ChatIdCtx);
  if (/^https?:/i.test(src)) return <img src={src} alt={alt} title={title} />;
  const path = pathOf(src);
  return session && path ? <FileMedia session={session} path={path} alt={alt} /> : <>{alt}{path && ` (${path})`}</>;
};
/** The word after the fence: ```js */
const langOf = (pre: any): string | undefined => (pre?.children?.[0]?.properties?.className as string[] | undefined)?.find((c) => String(c).startsWith('language-'))?.slice(9);
/** `https://...` in code marks is still an address to open. */
const Span = ({ node, children, ...p }: any) => {
  const t = textOf(node), linked = useContext(InLink);
  const code = <code {...p}>{children}</code>;
  return !linked && /^https?:\/\/\S+$/i.test(t) ? <a href={t} target="_blank" rel="noreferrer noopener">{code}</a> : code;
};
// a fenced block gets its own Copy code button, shown on hover and focus of the block (chat.css)
const components = { a: Link, img: Img, code: Span,
  pre: ({ node, children }: any) => <Code text={textOf(node).replace(/\n$/, '')} lang={langOf(node)}>{children}</Code> };

/**
 * Cut the text at blank lines outside code fences, so a streaming reply re-renders only its last block: every finished block is the same string as
 * last time and Block's memo skips it. A blank line followed by an indented line or a list item stays inside its block (a loose list is one list).
 * A fence closes as in CommonMark: its own character, at least as long, nothing after it, and not set in four more than it. One that is left open only
 * makes a longer block, which still reads right.
 * ponytail: a reference link or footnote defined in a later block is not seen by an earlier one; use remark's own top-level nodes if that ever bites.
 */
export function blocks(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let fence: { mark: string; indent: number } | undefined; // the open one
  let gap = false; // a blank line outside a fence just passed: the next line decides whether the block ends here
  const lines = text.split('\n');
  for (const [i, line] of lines.entries()) {
    if (gap && line !== '' && !/^(\s|[-*+] |\d+[.)] )/.test(line)) { out.push(cur); cur = ''; }
    if (line !== '') gap = false;
    const m = /^((?:\s|[-*+] |\d+[.)] )*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (m && !fence) {
      if (m[2]![0] === '~' || !m[3]!.includes('`')) fence = { mark: m[2]!, indent: m[1]!.length };
    } else if (m && fence && m[2]!.startsWith(fence.mark) && !m[3]!.trim() && !m[1]!.trim() && m[1]!.length <= fence.indent + 3) fence = undefined;
    cur += i < lines.length - 1 ? `${line}\n` : line;
    if (!fence && line === '') gap = true;
  }
  if (cur !== '') out.push(cur);
  return out;
}

const Block = memo(function Block({ text }: { text: string }) {
  return <Markdown remarkPlugins={plugins} rehypePlugins={drawn} components={components} urlTransform={urlOf}>{text}</Markdown>;
});

export const Md = memo(function Md({ text }: { text: string }) {
  return <div className="md">{blocks(mathText(text)).map((b, i) => <Fragment key={i}>{i > 0 && '\n'}<Block text={b} /></Fragment>)}</div>; // the "\n" is the one react-markdown puts between block nodes: the markup, and copied text, stay the same
});
