import { useEffect, useState } from 'react';
import type { MemoryView } from '@reins/server/memory.js';
import type { MemoryCost } from '@reins/server/growth-types.js';
import { ApiError, get, post, put } from './api.js';
import { usdText } from './BlockPanel.js';
import { Dropdown } from './Dropdown.js';
import { Section, useSaved } from './settings/Section.js';
import './memory-controls.css';
import './memory-settings.css';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** What a number box saves when it is left. An empty box saves nothing, so the old value comes back (Number('') is 0). */
export const typedNumber = (draft: string | undefined): number | undefined => (draft === undefined || draft.trim() === '' ? undefined : Number(draft));

/** The core numbers: the key, its label. The words of a refusal come from the server. */
const NUMBERS = [
  ['memory.turnTokens', 'Tokens per reply'],
  ['memory.recallItems', 'Notes per reply'],
  ['memory.alwaysTokens', 'Standing tokens'],
] as const;

/** The tidy numbers: the key, its label (the range words come from the server). */
const TIDY = [
  ['memory.staleDays', 'Not used after (days)'],
  ['memory.hideDays', 'Propose hiding after (days)'],
  ['memory.notUseful', 'Not useful clicks'],
  ['memory.tidyHours', 'At most every (hours)'],
] as const;

const costText = (c: MemoryCost) => {
  const n = (x: number) => x.toLocaleString('en-US');
  const price = c.unpriced > 0 ? `; ${c.unpriced} ${c.unpriced === 1 ? 'has' : 'have'} no known price` : '';
  return `Notes sent in open chats: about ${n(c.tokens)} tokens${c.usd === undefined ? '' : `, about $${usdText(Math.round(c.usd * 1e4) / 1e4)}`} (${c.sessions} ${c.sessions === 1 ? 'chat' : 'chats'}${price}).`;
};

type FileSize = { tokens: number; budget: number };
type FilesView = { user: FileSize & { path: string }; project?: FileSize & { path: string }; hardCap: boolean };

const num = (n: number) => n.toLocaleString('en-US');
/** `380 of 500 tokens`; over the budget it adds `, over the budget`; a budget of 0 shows only the size. */
export const fileSizeWords = (s: FileSize) => (s.budget === 0 ? `${num(s.tokens)} tokens` : `${num(s.tokens)} of ${num(s.budget)} tokens${s.tokens > s.budget ? ', over the budget' : ''}`);

type ChatNoteCore = Pick<MemoryView['core'], 'storeChats' | 'askFolder'>;
/** The two chat-note switches that stayed from the automatic group. `save` writes one key. */
export function ChatNoteSettings({ core, save }: { core: ChatNoteCore; save: (key: string, value: unknown) => void }) {
  return (
    <fieldset className="mset-tidy">
      <legend>Notes</legend>
      <label><input type="checkbox" checked={core.storeChats} onChange={(e) => save('memory.storeChats', e.target.checked)} /> Write a note when a chat job changes files</label>
      <label><input type="checkbox" checked={core.askFolder} onChange={(e) => save('memory.askFolder', e.target.checked)} /> Ask before starting memory in a new project</label>
    </fieldset>
  );
}

/** One file: its title, path, size line (warn tone over the budget) and its budget box. */
function FileLine({ title, file, label, value, save }: { title: string; file: FileSize & { path: string }; label: string; value: number; save: (n: number) => void }) {
  const [draft, setDraft] = useState<string | undefined>();
  return (
    <div className="mset-field">
      <strong>{title}</strong> <code>{file.path}</code>
      <p className={file.budget > 0 && file.tokens > file.budget ? 'mset-warn' : 'hint'}>{fileSizeWords(file)}</p>
      <label className="ffield">{label}
        <input type="number" aria-label={label} value={draft ?? String(value)} onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { const n = typedNumber(draft); if (n !== undefined) save(n); setDraft(undefined); }} />
      </label>
    </div>
  );
}

/** The "Memory files" group: the profile and the chosen folder's file, their budgets and the hard cap. */
export function MemoryFilesGroup({ files, folders, cwd, pick, core, save }: {
  files?: FilesView; folders: string[]; cwd: string; pick: (f: string) => void;
  core: Pick<MemoryView['core'], 'userTokens' | 'projectTokens' | 'hardCap'>; save: (key: string, value: unknown) => void;
}) {
  return (
    <fieldset className="mset-tidy">
      <legend>Memory files</legend>
      <p className="mset-what">Files you can open and edit. Reins puts them in its instructions at the start of every chat.</p>
      {files && <FileLine title="About you (every project)" file={files.user} label="About you budget (tokens)" value={core.userTokens} save={(n) => save('memory.userTokens', n)} />}
      {folders.length > 1 && (
        <label className="ffield">Folder
          <Dropdown label="Folder" value={cwd} onChange={pick} options={folders.map((f) => ({ value: f, label: f }))} />
        </label>
      )}
      {cwd === '' ? <p className="hint">Open a chat to see the memory file of its folder.</p>
        : files?.project && <FileLine title="This project" file={files.project} label="This project budget (tokens)" value={core.projectTokens} save={(n) => save('memory.projectTokens', n)} />}
      <label><input type="checkbox" checked={core.hardCap} onChange={(e) => save('memory.hardCap', e.target.checked)} /> Hold the files to their budget</label>
    </fieldset>
  );
}

/** Settings > Memory. Everything below the app's own labels is read from GET /api/memory. */
export function MemorySettings({ folders = [] }: { folders?: string[] }) {
  const [view, setView] = useState<MemoryView | undefined>();
  const [problem, setProblem] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ words: string; lines?: string[] } | undefined>();
  const [cost, setCost] = useState<MemoryCost | undefined>();
  const [files, setFiles] = useState<FilesView | undefined>();
  const [picked, setPicked] = useState('');
  const [saved, mark] = useSaved();
  const load = async () => {
    try { setView(await get<MemoryView>('/api/memory')); } catch (e) { setProblem(sayErr(e)); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => { get<MemoryCost>('/api/memory/cost').then(setCost, () => undefined); }, []);
  const cwd = folders.includes(picked) ? picked : folders[0] ?? '';
  const budgets = `${view?.core.userTokens}/${view?.core.projectTokens}/${view?.core.hardCap}`;   // a saved budget or cap changes what the files say
  useEffect(() => { get<FilesView>(`/api/memory/files${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`).then(setFiles, () => setFiles(undefined)); }, [cwd, budgets]);
  if (!view) return problem ? <p className="ferr" role="alert">{problem}</p> : null;

  const save = async (key: string, value: unknown) => {
    // shown at once; the reload below puts the server's value back when the server refused
    setView((v) => v && (key.startsWith('memory.')
      ? { ...v, ...(key === 'memory.on' ? { on: value as boolean } : {}), core: { ...v.core, [key.slice(7)]: value } }
      : { ...v, settings: v.settings.map((s) => (`${v.backend?.id}.${s.key}` === key ? { ...s, value: value as boolean | string } : s)) }));
    try { await put('/api/memory/settings', { key, value }); setProblem(''); mark(); } catch (e) { setProblem(sayErr(e)); }
    setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
    await load();
  };
  const act = async (id: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    try {
      setResult(await post<{ words: string; lines?: string[] }>(`/api/memory/actions/${id}`, view.cwd ? { cwd: view.cwd } : {}));
      setProblem('');
    } catch (e) { setProblem(sayErr(e)); }
    await load();
  };

  const numberField = ([key, label]: readonly [string, string]) => (
    <label key={key} className="ffield">{label}
      <input type="number" aria-label={label} value={drafts[key] ?? String(view.core[key.slice(7) as keyof typeof view.core])}
        onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={() => {
          const n = typedNumber(drafts[key]);
          if (n !== undefined) void save(key, n);
          else setDrafts(({ [key]: _gone, ...rest }) => rest);
        }} />
    </label>
  );
  const b = view.backend;
  const set =(key: string) => view.settings.find((s) => s.key === key);
  const header = !b ? (view.words ?? '') : view.health ? [b.label, view.health.state, view.health.version].filter(Boolean).join(' . ') : b.label;
  const shown = view.settings.filter((s) => !s.shownWith || Boolean(set(s.shownWith)?.value));
  const broken = view.health?.state === 'error';
  return (
    <Section title="Memory" saved={saved} line="Reins recalls a few short notes before each reply and writes one when a playbook finishes well. You see both in the chat."
      more={view.on && (
        <>
          <div className="mset-fields">{NUMBERS.map(numberField)}</div>
          <div className="mset-fields">{TIDY.map(numberField)}</div>
        </>
      )}>
      <div className="memp-card">
        <label><input type="checkbox" checked={view.on} onChange={(e) => void save('memory.on', e.target.checked)} /> Remember and recall for me</label>
      </div>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {view.on && (
        <>
          <label><input type="checkbox" checked={view.core.storeRuns} onChange={(e) => void save('memory.storeRuns', e.target.checked)} /> Write a note when a playbook finishes well</label>
          <fieldset className="mset-tidy">
            <legend>Tidy</legend>
            <label><input type="checkbox" checked={view.core.curator} onChange={(e) => void save('memory.curator', e.target.checked)} /> Tidy on its own</label>
          </fieldset>
          <MemoryFilesGroup files={files} folders={folders} cwd={cwd} pick={setPicked} core={view.core} save={(k, v) => void save(k, v)} />
          <ChatNoteSettings core={view.core} save={(k, v) => void save(k, v)} />
          {cost && cost.tokens > 0 && <div className="mset-costrow"><span className="mset-costlabel">Cost</span><p className="mset-cost">{costText(cost)}</p></div>}
          <div className="mset-backend">
            {view.health?.words && <p className={broken ? 'bad' : 'hint'}>{view.health.words}</p>}
            {/* the program's own fields, lines and actions are fine print: folded, and open by themselves when it needs the user */}
            <details className="sprog" {...(broken || view.health?.state === 'unsupported' ? { open: true } : {})}>
            <summary className="mset-bhead">{header}</summary>
            {b && shown.map((s) => {
              const key = `${b.id}.${s.key}`;
              const off = broken && s.type !== 'path';   // a path can still be fixed; the rest cannot work now
              return (
                <div className="mset-field" key={s.key}>
                  {s.type === 'boolean' && <label><input type="checkbox" disabled={off} checked={s.value === true} onChange={(e) => void save(key, e.target.checked)} /> {s.label}</label>}
                  {s.type === 'choice' && (
                    <label className="ffield">{s.label}
                      <Dropdown label={s.label} disabled={off} value={String(s.value)} onChange={(v) => void save(key, v)}
                        options={(s.choices ?? []).map((c) => ({ value: c.value, label: c.label }))} />
                    </label>
                  )}
                  {s.type === 'path' && (
                    <label className="ffield">{s.label}
                      <input type="text" value={drafts[key] ?? String(s.value)} placeholder={String(s.default)}
                        onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                        onBlur={() => { if (drafts[key] !== undefined) void save(key, drafts[key]); }} />
                    </label>
                  )}
                  {s.words && <span className="hint">{s.words}</span>}
                </div>
              );
            })}
            {view.lines.map((l, i) => <p key={i} className={l.tone === 'warn' ? 'mset-warn' : 'hint'}>{l.text}</p>)}
            {view.actions.length > 0 && (
              <div className="pactions">
                {view.actions.map((a) => <button key={a.id} onClick={() => void act(a.id, a.confirm)}>{a.label}</button>)}
              </div>
            )}
            {result && (
              <div className="mset-box" role="status">
                <p>{result.words}</p>
                {result.lines && <pre>{result.lines.join('\n')}</pre>}
              </div>
            )}
            </details>
          </div>
        </>
      )}
    </Section>
  );
}