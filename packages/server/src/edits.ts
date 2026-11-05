// Where an agent's file edit lands, read just before the tool runs (W1 D12, D13). Never throws; no range means "could not tell".
// An edit row means asked and located: the tool may still be refused or fail, confirm with its tool_result. After the edit the new text sits on from..from+added-1 only for a single, non-replace_all edit.
import { WRITE_TOOLS } from '@reins/core';
import { readBoundedSync } from './loop/fileio.js';
import { confine, toRel } from './loop/paths.js';

export interface AgentEdit { file: string; kind: 'edit' | 'create'; from?: number; to?: number; added: number; removed?: number }

/** Lines of a text: '' is 0, a closing line break does not start a line, CRLF is one break. */
export function lineCount(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const lineAt = (text: string, idx: number) => text.slice(0, idx).split('\n').length;
// A NUL in the first 8 KB, as the loop's tools judge a binary file.
export const binary = (buf: Buffer) => buf.subarray(0, 8192).includes(0);

/** Start index of each non-overlapping match of `old`. */
function matches(text: string, old: string): number[] {
  const at: number[] = [];
  for (let i = text.indexOf(old); i >= 0; i = text.indexOf(old, i + old.length)) at.push(i);
  return at;
}

type Old = { text: string } | 'missing' | 'unknown';

function readOld(abs: string, maxBytes: number): Old {
  try {
    const got = readBoundedSync(abs, maxBytes);
    if (got === 'notfile' || got === 'stopped' || got.over || binary(got.buf)) return 'unknown';
    return { text: got.buf.toString('utf8') };
  } catch (e) {
    return (e as { code?: string }).code === 'ENOENT' ? 'missing' : 'unknown';
  }
}

/** First and last line of `old` in `text` and how many matches, `all`: first match start to last match end. Undefined when it is not there or is ambiguous. */
function span(text: string, old: string, all: boolean): { from: number; to: number; hits: number } | undefined {
  const lines = lineCount(old);
  if (lines === 0) return undefined;
  let at = matches(text, old);
  if (at.length === 0 && text.includes('\r\n')) at = matches(text, old.replace(/\r?\n/g, '\r\n'));
  if (at.length === 0 || (at.length > 1 && !all)) return undefined;
  return { from: lineAt(text, at[0]!), to: lineAt(text, at[at.length - 1]!) + lines - 1, hits: at.length };
}

export function editOf(cwd: string, home: string, tool: string, input: unknown, maxBytes: number): AgentEdit | undefined {
  try {
    if (!WRITE_TOOLS.has(tool)) return undefined;
    const i = obj(input);
    const raw = str(tool === 'NotebookEdit' ? i?.notebook_path : i?.file_path);
    if (!i || !raw) return undefined;
    const c = confine(raw, { cwd, home });
    if (!c.ok || !c.inside) return undefined;
    const file = toRel(c.abs, c.root);

    if (tool === 'NotebookEdit') return { file, kind: 'edit', added: lineCount(str(i.new_source) ?? '') };
    const old = readOld(c.abs, maxBytes);

    if (tool === 'Write') {
      const content = str(i.content);
      if (content === undefined) return undefined;
      const added = lineCount(content);
      const out: AgentEdit = { file, kind: old === 'missing' ? 'create' : 'edit', added };
      if (old === 'unknown') return out;
      if (added > 0) { out.from = 1; out.to = added; }
      out.removed = old === 'missing' ? 0 : lineCount(old.text);
      return out;
    }

    const list = tool === 'MultiEdit'
      ? (Array.isArray(i.edits) ? i.edits.map(obj) : undefined)
      : [i];
    if (!list || list.length === 0) return undefined;
    const olds = list.map((e) => str(e?.old_string));
    const news = list.map((e) => str(e?.new_string));
    if (olds.some((s) => s === undefined) || news.some((s) => s === undefined)) return undefined;
    const out: AgentEdit = { file, kind: 'edit', added: news.reduce((n, s) => n + lineCount(s!), 0) };
    if (old === 'missing') {
      // The CLI reads an empty old_string on a missing file as a create.
      if (tool === 'Edit' && olds[0] === '') { out.kind = 'create'; if (out.added > 0) { out.from = 1; out.to = out.added; } out.removed = 0; }
      return out;
    }
    if (old === 'unknown') return out;
    const spans = olds.map((s, k) => span(old.text, s!, list[k]!.replace_all === true));
    if (spans.some((s) => !s)) return out;
    out.from = Math.min(...spans.map((s) => s!.from));
    out.to = Math.max(...spans.map((s) => s!.to));
    // A replace_all puts the new text in once per match.
    out.added = news.reduce((n, s, k) => n + lineCount(s!) * spans[k]!.hits, 0);
    out.removed = olds.reduce((n, s, k) => n + lineCount(s!) * spans[k]!.hits, 0);
    return out;
  } catch {
    return undefined;
  }
}
