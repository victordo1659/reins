// What the Discord bot says (W39 spec D7 to D9, D14). Pure: plain strings from plain data.
// Redaction is the caller's: redact what goes in (a cut can split a key in two) and again what comes out.
import { showText } from '@reins/core';
import { QUESTIONS, type QuestionAction } from '../../questions/index.js';
import type { ChannelChat } from '../types.js';

const MAX = 1900;
const MAX_PARTS = 10;
const REST = 'The rest is in the Reins app.';

/** At most `n` characters, never half a surrogate pair. */
export function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  const last = s.charCodeAt(n - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? n - 1 : n);
}
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Plain text shown as is: a `_` or `*` in a command must not start italics that run into the next block. */
export const plainMd = (s: string) => s.replace(/[\\*_~`|>]/g, '\\$&');

const isFence = (line: string) => /^\s*```/.test(line);
/** "```npm test```": a block that opens and closes on one line leaves nothing open. */
const oneLine = (line: string) => line.trim().includes('```', 3);

/** The code block left open at the end of `s`: where its opening line starts and ends, and the line that opens it again ("```ts"). Else undefined. */
function fenceOpen(s: string): { from: number; to: number; again: string } | undefined {
  let open: { from: number; to: number; again: string } | undefined;
  let from = 0;
  for (const line of s.split('\n')) {
    const to = from + line.length;
    // only a language is worth repeating: a long opening line would come back in every part
    if (isFence(line)) open = open || oneLine(line) ? undefined : { from, to, again: /^\s*`{3,}[\w+#.-]{0,30}\s*$/.test(line) ? line.trim() : '```' };
    from = to + 1;
  }
  return open;
}

/** At most `n` characters; a code block the cut leaves open is closed again. */
export function clipBlock(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = clip(s, n - 4).replace(/\n(`{0,3}|```\n)$/, ''); // not half a fence, nor an opening line with nothing after it
  return fenceOpen(cut) ? `${cut}\n\`\`\`` : cut;
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** Discord shows no markdown tables: each one becomes a bold header line and one bullet per row (code blocks untouched). */
export function tables(s: string): string {
  const lines = s.split('\n');
  const out: string[] = [];
  let code = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isFence(line)) code = !code && !oneLine(line);
    if (!code && /^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) {
      out.push(`**${cells(line).join(' · ')}**`);
      i++;
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1]!)) out.push(`- ${cells(lines[++i]!).join(' · ')}`);
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

/** What a tool call counts as in the work line, the words of the app's own "Worked:" line. */
const COUNTED: Record<string, string> = { Read: 'read', Grep: 'search', Glob: 'search', web_search: 'search', Bash: 'command', PowerShell: 'command', Edit: 'edit', Write: 'edit', web_fetch: 'page' };
const ORDER = [...new Set(Object.values(COUNTED))];
const OTHER = 'other step';
const MANY: Record<string, string> = { search: 'searches' };

/** The live message of a turn: what was appended so far, as message-sized parts. */
export class Live {
  private buf = '';

  /** The tool calls since the last words: one line that counts them, rewritten at each call. `at`: where it starts in `buf`. */
  private work?: { at: number; counts: Map<string, number> };

  private push(line: string): void {
    this.work = undefined;
    const clean = line.replace(/\r\n/g, '\n').replace(/^\s*\n|\s+$/g, '');
    if (clean) this.buf += this.buf ? `\n${clean}` : clean;
  }
  text(s: string): void { this.push(tables(s)); }
  /** `-# ` is Discord's small grey line: tools and notes stay quiet next to the reply. */
  tool(name: string): void {
    const work = this.work ?? { at: this.buf.length, counts: new Map<string, number>() };
    const what = COUNTED[name] ?? OTHER;
    work.counts.set(what, (work.counts.get(what) ?? 0) + 1);
    const words = [...ORDER, OTHER].flatMap((w) => { const n = work.counts.get(w); return n ? [`${n} ${n === 1 ? w : MANY[w] ?? `${w}s`}`] : []; });
    this.buf = this.buf.slice(0, work.at);
    this.push(`-# 🔧 Worked: ${words.join(', ')}`);
    this.work = work;
  }
  thinking(s: string): void {
    const block = s.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      .map((line) => `-# 💭 ${plainMd(line)}`).join('\n');
    if (block.length <= 600) return this.push(block);
    const cut = clip(block, 599).replace(/\n(?:-#?(?: 💭?)? ?)?$/u, '').replace(/(?<!\\)((?:\\\\)*)\\$/, '$1');
    this.push(`${cut.trimEnd()}…`);
  }
  say(s: string): void { this.push(tables(s)); }
  note(s: string): void { this.push(`-# Note: ${flat(s)}`); }

  /**
   * Every part so far, not only the new ones: cut at line ends, each at most 1,900. Appending changes only the last part and adds parts,
   * so the caller posts the parts it has not sent and edits those that differ. ponytail: fixed cap of 10 parts.
   */
  take(): string[] {
    const parts: string[] = [];
    let rest = this.buf;
    while (rest && parts.length < MAX_PARTS) {
      // The last part keeps room for the line that says there is more.
      const max = parts.length === MAX_PARTS - 1 ? MAX - REST.length - 1 : MAX;
      let part = rest;
      if (rest.length > max) {
        let nl = rest.lastIndexOf('\n', max);
        // An opening line with nothing under it would be an empty block: it goes to the next part with its text, or, when it is first here, the line under it is cut.
        const top = nl > 0 ? fenceOpen(rest.slice(0, nl)) : undefined;
        if (top && !rest.slice(top.to, nl).trim()) nl = top.from - 1;
        part = nl > 0 ? rest.slice(0, nl) : clip(rest, max);
        rest = rest.slice(nl > 0 ? nl + 1 : part.length);
      } else rest = '';
      // a cut inside a code block: close it here and open it again in the next part, unless its closing line is all that is left of it
      const open = fenceOpen(part);
      if (open && rest) {
        part += '\n```';
        const end = /^\s*```[ \t]*(?:\n|$)/.exec(rest);
        rest = end ? rest.slice(end[0].length) : `${open.again}\n${rest}`;
      }
      if (part.trim()) parts.push(part);
    }
    if (rest.trim()) parts[parts.length - 1] += `\n${REST}`;
    return parts;
  }
}

export function modelLine(chat: Pick<ChannelChat, 'provider' | 'model' | 'modelLabel' | 'effortLabel' | 'effort'>): string {
  const prefix = `${chat.provider}:`;
  const name = flat(chat.modelLabel || (chat.model.startsWith(prefix) ? chat.model.slice(prefix.length) : chat.model));
  const effort = flat(chat.effortLabel || chat.effort || '');
  return `Model: ${name}${effort ? ` · Reasoning: ${effort}` : ''}`;
}

const actionsOf = (kind: unknown): readonly QuestionAction[] => QUESTIONS.find((c) => c.kind === kind)?.actions ?? [];

/** What the button of an action sends. null: it needs typed text, so it is answered in the app. */
function sends(a: QuestionAction): string | null {
  if (!a.field) return a.answer;
  if (a.field.empty !== undefined) return a.field.empty;
  return a.field.initial !== undefined ? a.answer.split('{text}').join(a.field.initial) : null;
}

/** The answer of button `index` of a question of `kind`. null: "Request changes in the app"; undefined: no such button. */
export function answerOf(kind: string, index: number): string | null | undefined {
  const a = actionsOf(kind)[index];
  return a ? sends(a) : undefined;
}

/** The line for a question only the app may answer (the seam refuses it too), else undefined. */
export function appOnly(question: Record<string, unknown>): string | undefined {
  const what = question.kind === 'usd' ? 'a spending limit' : question.kind === 'gate' && question.human === true ? 'a bound approval' : undefined;
  return what && `Reins is waiting for an answer in the app: ${what}.`;
}

export interface Button { type: 2; style: 1 | 2; label: string; custom_id: string }
export interface Card { content: string; components: Array<{ type: 1; components: Button[] }> }

const ID = '([A-Za-z0-9_-]{1,40})';
const CUSTOM = new RegExp(`^q:${ID}:${ID}:(\\d)$`);

export function parseCustomId(id: unknown): { chat: string; question: string; index: number } | undefined {
  const m = typeof id === 'string' ? CUSTOM.exec(id) : null;
  return m ? { chat: m[1]!, question: m[2]!, index: Number(m[3]) } : undefined;
}

/** A card is where a person decides: what hides or reorders text is shown as <U+XXXX>, also in words the server did not escape. */
const show = (s: string) => showText(s, { lines: true });

function detailBlock(question: Record<string, unknown>): string {
  let detail = typeof question.detail === 'string' ? question.detail : '';
  if (QUESTIONS.find((c) => c.kind === question.kind)?.detail === 'json') {
    try { detail = JSON.stringify(JSON.parse(detail), null, 2); } catch { /* shown as it came */ }
  }
  if (!detail.trim() || detail === '{}') return '';
  return `\n\`\`\`\n${clip(show(detail).replace(/`/g, "'"), 600)}\n\`\`\``;
}

/** A logged `question` row's data as a message with buttons, or the app-only line. */
export function card(question: Record<string, unknown>, chatId: string): Card | string {
  const only = appOnly(question);
  if (only) return only;
  const tool = question.kind === 'tool';
  // `about` is the AI's message just above in the thread, with its pictures
  const line = question.about ? 'is what is shown above OK?' : show(String((tool && question.plain) || question.prompt || ''));
  const content = `${tool ? 'Approval needed' : 'Reins asks'}: ${tool ? plainMd(clip(line, 1200)) : clip(line, 1200)}${detailBlock(question)}`;
  const buttons: Button[] = [];
  actionsOf(question.kind).forEach((a, i) => {
    const custom_id = `q:${chatId}:${String(question.id)}:${i}`;
    if (!parseCustomId(custom_id)) return; // an id that would not read back gets no button
    const sent = sends(a);
    const label = sent === null ? `${a.label} in the app` : a.field && a.field.empty === undefined ? `${a.label} ${a.field.initial}` : a.label;
    buttons.push({ type: 2, style: a.primary ? 1 : 2, label, custom_id });
  });
  return { content, components: buttons.length ? [{ type: 1, components: buttons }] : [] };
}

const HOW = { discord: 'Answered in Discord', app: 'Answered in the app', auto: 'Answered automatically', closed: 'Closed' };

/** The last line of a settled card. For `closed`, `label` is why. */
export function answered(how: keyof typeof HOW, label: string): string {
  return clip(`${HOW[how]}: ${label}`, 300);
}

const word = (s: string) => s.split(' ')[0];

export function labelOf(kind: string, answer: string): string {
  return actionsOf(kind).find((a) => word(a.answer) === word(answer))?.label ?? clip(flat(answer), 50);
}

export const appLine = (text: string) => clip(`App: ${text}`, MAX);
export const steerLine = (card: string) => clip(`App (steer): ${card}`, MAX);
export const wakeLine = (text: string) => `Reins woke this chat: ${clip(text.split('\n')[0]!.trim(), 200)}`;
export const goalLine = (text: string) => (text ? `Goal set: ${clip(flat(text), 200)}` : 'Goal cleared.');
export const failedLine = (error: string) => `The turn failed: ${clip(error, 300)}`;
