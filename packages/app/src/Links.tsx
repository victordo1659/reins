// Links in a chat (W67): plain text with its web addresses clickable, and the card under a message with a page's title and picture.
import { createContext, Fragment, useContext, useEffect, useRef, useState } from 'react';
import { linkPreview, type LinkPreview } from './api.js';
import { useMediaUrl } from './Media.js';

const URL_AT = /https?:\/\/[^\s<>"`]+/gi;
const MAX_CARDS = 3;

/** An address without the sentence around it: "(see https://a.b/c)." ends at `c`, but a bracket opened in the address stays. */
export function trimUrl(raw: string): string {
  let u = raw;
  for (;;) {
    const last = u.at(-1)!;
    const open = last === ')' ? '(' : last === ']' ? '[' : undefined;
    if (/[.,;:!?'*|\\]/.test(last) || (open && u.split(open).length < u.split(last).length)) u = u.slice(0, -1);
    else return u;
  }
}
/** `[words](address)` ends at the first bracket that closes nothing. */
const inMarkdown = (raw: string) => { let depth = 0; for (let i = 0; i < raw.length; i++) { if (raw[i] === '(') depth++; else if (raw[i] === ')' && depth-- === 0) return raw.slice(0, i); } return raw; };

/** The web addresses of a text, each once. Code blocks are left out: an address in code is code. */
export const linksOf = (text: string): string[] => [...new Set([...text.replace(/(`{3,}|~{3,})[\s\S]*?(\1|$)/g, ' ').matchAll(URL_AT)].map((m) => trimUrl(inMarkdown(m[0]))))].filter((u) => URL.canParse(u));

/** A person's own words: shown as typed, with the addresses clickable. */
export function Linked({ text }: { text: string }) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(URL_AT)) {
    const url = trimUrl(m[0]);
    if (!URL.canParse(url)) continue;
    out.push(<Fragment key={m.index}>{text.slice(at, m.index)}<a href={url} target="_blank" rel="noreferrer noopener">{url}</a></Fragment>);
    at = m.index + url.length;
  }
  return <>{out}{text.slice(at)}</>;
}

/**
 * Whether a link the AI wrote is read without a press: only while Auto-approve is on. Opening an address tells its site what is in it, so an AI that was
 * tricked by a page could send things out that way; `web_fetch` asks for the same reason.
 */
export const AutoLinksCtx = createContext(false);

function Picture({ sha }: { sha: string }) {
  const { src } = useMediaUrl(sha);
  return src ? <img src={src} alt="" /> : null;
}

function Card({ url, atOnce }: { url: string; atOnce: boolean }) {
  const [p, setP] = useState<LinkPreview>();
  const [asked, setAsked] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const go = atOnce || asked;
  useEffect(() => {
    if (!go || !ref.current) return;
    let on = true;
    // read when it comes near the window, so an old chat full of links does not open them all
    const seen = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      seen.disconnect();
      linkPreview(url).then((r) => on && setP(r), () => on && setP({}));
    }, { rootMargin: '300px' });
    seen.observe(ref.current);
    return () => { on = false; seen.disconnect(); };
  }, [url, go]);
  const host = new URL(url).hostname.replace(/^www\./, '');
  if (!go) return <button type="button" className="chip" onClick={() => setAsked(true)}>Show preview of {host}</button>;
  if (!p) return <span ref={ref} className="lwait" />;
  if (!p.title && !p.image) return asked ? <span className="chip">{host} has no preview</span> : null;
  return (
    <a className="lcard" href={url} target="_blank" rel="noreferrer noopener">
      {p.image && <Picture sha={p.image.sha} />}
      <span className="lwords"><span className="lsite">{p.site ?? host}</span>{p.title && <b>{p.title}</b>}{p.description && <span className="ldesc">{p.description}</span>}</span>
    </a>
  );
}

/** The cards under a message. `mine`: the person sent it, so its links are read at once. */
export function LinkCards({ text, mine = false }: { text: string; mine?: boolean }) {
  const auto = useContext(AutoLinksCtx);
  const links = linksOf(text).slice(0, MAX_CARDS);
  return links.length ? <div className="lcards">{links.map((u) => <Card key={u} url={u} atOnce={mine || auto} />)}</div> : null;
}
