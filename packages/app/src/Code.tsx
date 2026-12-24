import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CopyButton } from './copy.js';

type Paint = typeof import('./paint.js').paint;
let paint: Paint | undefined;   // once loaded, the next block is drawn in colour at once
const LONG = 20_000;   // a streaming block is painted again at each piece of text: a very long one stays plain

/** A fenced block: its language, Copy, and the code in colour once the painter is here. Until then, and for a language it does not know, plain. */
export function Code({ text, lang, children }: { text: string; lang?: string | undefined; children: ReactNode }) {
  const [draw, setDraw] = useState<Paint | undefined>(() => paint);
  const wants = lang !== undefined && text.length <= LONG;
  useEffect(() => {
    if (!wants || draw) return;
    let on = true;
    import('./paint.js').then((m) => { paint = m.paint; if (on) setDraw(() => m.paint); }, () => undefined);
    return () => { on = false; };
  }, [wants, draw]);
  const html = useMemo(() => (wants && draw ? draw(text, lang!) : undefined), [wants, draw, text, lang]);
  return (
    <div className="codewrap">
      {lang !== undefined && <div className="codehead">{lang}</div>}
      <pre>{html === undefined ? children : <code className={`language-${lang}`} dangerouslySetInnerHTML={{ __html: html }} />}</pre>
      <CopyButton text={text} name="Copy code" />
    </div>
  );
}
