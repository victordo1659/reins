import { useEffect, useMemo, useState } from 'react';
import { showText } from '../../core/src/display.js';
import { readFileText } from './api.js';
import { usePaint } from './Code.js';
import { cursorsOf, editResults, type Cursor } from './cursors.js';
import type { Sess } from './state.js';
import './viewer.css';

const OVER = 'This file is larger than 2 MB. Cursors show line numbers only.';

export type FileReply = { text: string } | { over: true; size: number } | { binary: true } | { gone: true } | { error: string };

/** One agent's cursor: a path filled with the agent's colour when solid, outlined when hollow. */
function Mark({ c, at }: { c: Cursor; at?: boolean }) {
  const paint = c.colour ?? 'currentColor';
  return (
    <span className="cv-mark">
      {c.shape ? (
        <svg className="cv-cursor" data-agent={c.agent} data-solid={String(c.solid)} viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d={c.shape} style={{ fill: c.solid ? paint : 'none', stroke: paint }} />
        </svg>
      ) : (
        <span className="cv-cursor cv-dot" data-agent={c.agent} data-solid={String(c.solid)} style={{ background: c.solid ? paint : 'none', borderColor: paint }} aria-hidden="true" />
      )}
      <span className="cv-cname">{c.label ?? c.name}{at && c.line !== undefined ? ` at line ${c.line}` : ''}</span>
    </span>
  );
}

const words = (r: FileReply, over: string) =>
  'over' in r ? over : 'binary' in r ? 'Binary file: there is no text to show.' : 'gone' in r ? 'File no longer on disk.' : undefined;

/** The file's numbered lines with the cursors at their lines; a cursor with no place in the text, or no text at all (no git), sits in the list. */
export function FileBody({ reply, cursors, overWords = OVER, lang = '' }: { reply?: FileReply | undefined; cursors: Cursor[]; overWords?: string; /** the file's ending: its code is in colour */ lang?: string }) {
  const lines = reply && 'text' in reply ? reply.text.replace(/\r?\n$/, '').split(/\r?\n/) : undefined;
  const wants = lang !== '' && lines !== undefined && reply !== undefined && 'text' in reply && reply.text.length <= 200_000;
  const draw = usePaint(wants);
  const html = useMemo(() => (wants && draw ? draw.paintLines(showText(lines!.join('\n'), { lines: true }), lang) : undefined), [wants, draw, reply, lang]);
  const placed = (c: Cursor) => lines !== undefined && c.line !== undefined && c.line >= 1 && c.line <= lines.length;
  return (
    <div className="cv-viewer">
      {reply && 'error' in reply && <p className="bad" role="alert">Could not read the file: {reply.error}</p>}
      {reply && words(reply, overWords) && <p className="hint">{words(reply, overWords)}</p>}
      {lines && (
        <pre className="cv-text">
          {lines.map((l, i) => (
            <div key={i} className="cv-row">
              <span className="cv-ln">{i + 1}</span>
              <span className="cv-at">{cursors.filter((c) => placed(c) && c.line === i + 1).map((c) => <Mark key={c.agent} c={c} />)}</span>
              {html?.[i] ? <span className="cv-src" dangerouslySetInnerHTML={{ __html: html[i]! }} /> : <span className="cv-src">{showText(l, { lines: true }) || ' '}</span>}
            </div>
          ))}
        </pre>
      )}
      {cursors.some((c) => !placed(c)) && <div className="cv-cursors">{cursors.filter((c) => !placed(c)).map((c) => <Mark key={c.agent} c={c} at />)}</div>}
    </div>
  );
}

/** A changed file with the cursors of the agents editing it. One read per file at a time, again after a confirmed edit of that file. */
export function FileViewer({ sess, file, read = readFileText, overWords }: { sess: Sess; file: string; read?: (id: string, file: string) => Promise<FileReply>; overWords?: string }) {
  const [reply, setReply] = useState<FileReply>();
  const cursors = useMemo(() => cursorsOf(sess.rows, file), [sess.rows, file]);
  const confirmed = useMemo(() => {
    const got = editResults(sess.rows);
    return sess.rows.filter((r) => r.type === 'agent_edit' && (r.data as any)?.file === file && got.get((r.data as any)?.call) === 'ok').length;
  }, [sess.rows, file]);
  useEffect(() => {
    let on = true;
    setReply(undefined);
    read(sess.id, file).then((r) => on && setReply(r)).catch((e: unknown) => on && setReply({ error: e instanceof Error ? e.message : String(e) }));
    return () => { on = false; };
  }, [sess.id, file, confirmed]);
  return <FileBody reply={reply} cursors={cursors} lang={/\.(\w+)$/.exec(file)?.[1]?.toLowerCase() ?? ''} {...(overWords ? { overWords } : {})} />;
}
