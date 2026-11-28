import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Diagnostic, Media } from '@reins/core';
import type { Item, Palette } from '@reins/server/palette.js';
import { ApiError, get, post, sendCard, uploadMedia } from './api.js';
import { Icon } from './icons.js';
import { Thumb } from './Media.js';
import { openMarketplace } from './ModStore.js';
import './chips.css';
import { NEW_CHAT, chipsToSend, grouped, missingArg, openOf, paletteFor, pickText, type Chip } from './palette.js';

/** Where Send goes: the template route while a template chip is set, else the message route. */
export const sendTarget = (template?: { id: string }): 'template' | 'message' => (template ? 'template' : 'message');

/** Start the chat's engine early; no tokens. A failed post is not shown: the first message opens it again. */
export const warmChat = (id: string): Promise<unknown> => post(`/api/sessions/${id}/warm`).catch(() => undefined);

const sigil = (i: Item) => (i.chip === 'tags' ? '#' : '/');

/** The rows of the popup, grouped under their category. `cur` is the highlighted one; `pick` is left out for the read-only /help list. */
function Rows({ items, cur, pick, busy }: { items: Item[]; cur?: number; pick?: (i: Item) => void; busy?: boolean }) {
  let last = '';
  return <>
    {items.map((i, n) => {
      const head = i.category !== last;
      last = i.category;
      const off = busy && i.chip === 'tags';
      return (
        <div key={`${i.category}:${i.name}`} role="presentation">
          {head && <div className="dd-group" role="presentation">{i.category}</div>}
          <div role="option" ref={n === cur ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} aria-selected={n === cur} aria-disabled={off || undefined} className={`dd-opt${n === cur ? ' cur' : ''}${off ? ' off' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); if (!off) pick?.(i); }}>
            <span>{sigil(i)}{i.name} <span className="faint">{i.line}</span></span>
          </div>
        </div>
      );
    })}
  </>;
}

/** Chips (model, reasoning, auto-approve) come in as `bar`. `runLine`: the run line shows, so it has the Stop and the words say the run. */
export function Composer({ id, cwd, busy, locked, takeRefill, bar, runLine, template, onTemplate, placeholder, focusAsk }: { id: string; cwd: string; busy: boolean; locked?: boolean; takeRefill: (input: string) => string; bar?: ReactNode; runLine?: boolean;
  /** A chip "Template: <label> [x]"; Send posts /template instead of /message. `focusAsk`: a new value focuses the box. */
  template?: { id: string; label: string }; onTemplate?: (t: undefined) => void; placeholder?: string; focusAsk?: number }) {
  const [text, setText] = useState('');
  const [chips, setChips] = useState<Chip[]>([]);
  const [caret, setCaret] = useState(0);
  const [idx, setIdx] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [notice, setNotice] = useState<{ error: string; diagnostics?: Diagnostic[] } | null>(null);
  const [pal, setPal] = useState<Palette | null>(null);   // this folder's / and # items, read when the popup first opens and when the box gets focus
  const [help, setHelp] = useState(false);
  const [sending, setSending] = useState(false); // one request at a time: Enter twice is one card
  const [media, setMedia] = useState<Media[]>([]);   // stored at once when picked; Send names them by sha
  const [uploading, setUploading] = useState(0);
  // Send pressed while a file still uploads: it goes when the last upload ends, not never.
  const [sendAfter, setSendAfter] = useState(false);
  const pickFile = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const reading = useRef<Promise<Palette | null> | null>(null);

  const load = (): Promise<Palette | null> => {
    reading.current ??= get<Palette>(`/api/palette?cwd=${encodeURIComponent(cwd)}`).then((p) => { setPal(p); return p; }, () => null).finally(() => { reading.current = null; });
    return reading.current;
  };

  useEffect(() => { box.current?.focus(); }, [id]);
  // a drop that misses the composer would open the file in the tab
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);
  useEffect(() => { if (focusAsk) box.current?.focus(); }, [focusAsk]);
  useEffect(() => { if (sendAfter && !uploading) { setSendAfter(false); void send(); } }, [sendAfter, uploading]);
  useEffect(() => {
    const t = takeRefill(text);
    if (t !== text) setText(t);
  });

  const flash = (error: string, diagnostics?: Diagnostic[]) => {
    clearTimeout(timer.current);
    setNotice({ error, ...(diagnostics ? { diagnostics } : {}) });
    if (!diagnostics) timer.current = setTimeout(() => setNotice(null), 4000);
  };
  const fail = (e: unknown) => (e instanceof ApiError ? flash(e.message, e.body?.diagnostics) : flash(String(e)));

  const items = pal?.items ?? [];
  const picker = dismissed || help ? null : paletteFor(text, caret, items);
  const wanted = !pal && !dismissed && /(?:^|\s)[/#][a-z0-9-]*$/i.test(text.slice(0, caret));
  useEffect(() => { if (wanted) void load(); }, [wanted]);

  const pick = (i: Item) => {
    const r = pickText(text, picker!, i);
    if (r.chip) setChips([...chips, { name: i.name, kind: i.chip!, ...(i.arg ? { arg: '' } : {}) }]);
    setText(r.text);
    setCaret(r.caret);
    setIdx(0);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(r.caret, r.caret); });
  };

  const noAttach = template ? 'Attachments cannot go with a template.' : chips.some((c) => c.kind === 'tags') ? 'Attachments cannot go with tags.' : undefined;
  const attach = (files: FileList | File[] | null | undefined) => {
    if (noAttach || !files?.length) return;
    for (const f of Array.from(files)) {
      setUploading((n) => n + 1);
      uploadMedia(f).then((m) => setMedia((all) => [...all, m]), fail).finally(() => setUploading((n) => n - 1));
    }
  };

  // text typed since the send stays
  const sent = (body: string) => { setText((t) => (t.trim() === body ? '' : t)); };
  /** The views a `/name` item with `open` shows; the rest of the app listens for the event. */
  const views: Record<string, () => void> = { 'new-chat': () => { window.dispatchEvent(new Event(NEW_CHAT)); }, marketplace: openMarketplace, help: () => { setHelp(true); void load(); } };
  async function send() {
    const body = text.trim();
    if (uploading) { setSendAfter(true); return; }
    if ((!body && !media.length) || sending) return;
    setNotice(null);
    setSending(true);
    try {
      const opens = body.startsWith('/') ? openOf(body, (pal ?? await load())?.items ?? []) : undefined;
      if (opens !== undefined && views[opens]) {
        views[opens]!();
        setText('');
        return;
      }
      if (chips.some((c) => c.kind === 'tags') && busy) return flash('Tags start a new run; wait until the session is idle.');
      const missing = missingArg(chips, items);
      if (missing) return flash(`#${missing} needs an argument`);
      if (sendTarget(template) === 'template') {
        if (!body) return;
        await post(`/api/sessions/${id}/template`, { template: template!.id, task: body });
        onTemplate?.(undefined);
      } else await post(`/api/sessions/${id}/message`, { text: body, ...(media.length ? { media: media.map((m) => ({ sha: m.sha, name: m.name })) } : {}), ...chipsToSend(chips) });
      sent(body);
      setChips([]);
      setMedia([]);
    } catch (e) {
      fail(e);
    } finally {
      setSending(false);
    }
  }

  const card = (kind: 'now' | 'stop') => {
    if (sending) return;
    const body = kind === 'stop' ? '' : text.trim();
    setSending(true);
    sendCard(id, kind, body).then(() => { if (kind === 'now') sent(body); }).catch(fail).finally(() => setSending(false));
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (picker) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + picker.matches.length) % picker.matches.length); return; }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        const cur = picker.matches[idx % picker.matches.length]!;
        if (busy && cur.chip === 'tags') { void send(); return; }
        pick(cur);
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); setDismissed(true); return; }
    }
    if (help && e.key === 'Escape') { e.preventDefault(); setHelp(false); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };

  const typed = /^\/([^\s/]+)\s*$/.exec(text)?.[1];
  const hint = typed ? items.find((i) => i.name === typed && !i.chip)?.arg : undefined;

  return (
    <div className="composer" onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); attach(e.dataTransfer.files); } }}>
      {help && (
        <div className="dd-menu pal" role="region" aria-label="Commands, skills and playbooks">
          <Rows items={grouped(items)} />
          {pal?.shadowed.map((s) => <div key={`${s.category}:${s.name}`} className="dd-opt off"><span>/{s.name} is hidden by the {s.by} of the same name</span></div>)}
          {pal?.problems.map((p, n) => <div key={n} className="dd-opt off"><span>{p.mod ? `${p.mod}: ` : ''}/{p.name}: {p.problem}</span></div>)}
        </div>
      )}
      {picker && (
        <div className="dd-menu pal" role="listbox" aria-label="Commands and skills">
          {busy && picker.matches.some((i) => i.chip === 'tags') && <div className="dd-opt off hint" role="presentation">Tags start a new run; wait until the session is idle.</div>}
          <Rows items={picker.matches} cur={idx % picker.matches.length} pick={pick} busy={busy} />
        </div>
      )}
      {template && (
        <div className="chips">
          <span className="chip tag">Template: {template.label} <button aria-label="Remove the template" onClick={() => onTemplate?.(undefined)}>x</button></span>
        </div>
      )}
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c, i) => {
            const t = items.find((x) => x.name === c.name && x.chip === c.kind);
            const mark = c.kind === 'tags' ? '#' : '/';
            return (
              <span className="chip tag" key={i}>
                {mark}{c.name} <span className="faint">{c.kind === 'skills' ? 'skill' : t?.tag?.enforced ? 'enforced' : 'advised'}</span>
                {c.kind === 'tags' && t?.arg && (
                  <input aria-label={`Argument of #${c.name}`} placeholder={t.arg === 'until' ? 'condition, e.g. tests pass' : t.arg} value={c.arg ?? ''}
                    onChange={(e) => setChips(chips.map((x, j) => (j === i ? { ...x, arg: e.target.value } : x)))} />
                )}
                <button aria-label={`Remove ${mark}${c.name}`} onClick={() => setChips(chips.filter((_, j) => j !== i))}>×</button>
              </span>
            );
          })}
        </div>
      )}
      {media.length > 0 && (
        <div className="chips mchips">
          {media.map((m, i) => (
            <span className="chip mchip" key={`${m.sha}${i}`} title={`about ${m.tokens.toLocaleString('en-US')} tokens`}>
              <Thumb media={m} />
              <button aria-label={`Remove ${m.name}`} onClick={() => setMedia(media.filter((_, j) => j !== i))}>x</button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={box} id="chat-input" aria-label="Message" rows={2} value={text} disabled={locked}
        placeholder={hint ?? (runLine ? 'Steer the run…' : busy ? 'Steer the agent…' : 'Message, or / for commands and skills')}
        {...(placeholder === undefined ? {} : { placeholder })}
        onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setIdx(0); setDismissed(false); setHelp(false); }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKey}
        onPaste={(e) => { if (!noAttach && e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); } }}
        onFocus={() => { warmChat(id); if (pal) void load(); }}
      />
      <div className="cfoot">
        <input ref={pickFile} type="file" multiple hidden onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
        <button className="cchip" aria-label="Attach files" title={noAttach ?? 'Attach files'} disabled={locked || !!noAttach} onClick={() => pickFile.current?.click()}><Icon name="plus" /></button>
        {bar}
        <span className="grow" />
        {busy && <span className="t3 cnote">Goes to the AI at its next step</span>}
        {busy && text.trim() && <button className="cchip" disabled={sending} onClick={() => void card('now')}>Now</button>}
        {busy && !runLine && <button className="cchip stop" disabled={sending} onClick={() => void card('stop')}><Icon name="stop" />Stop</button>}
        <button className="send" aria-label="Send" title="Send" disabled={locked || sending || (!uploading && !text.trim() && !media.length)} onClick={() => void send()}><Icon name="up" /></button>
      </div>
      {notice && (
        <div className="bad" role="alert">
          {notice.error}
          {notice.diagnostics?.map((d, i) => <div key={i}>line {d.pos.line}: {d.message}</div>)}
        </div>
      )}
    </div>
  );
}
