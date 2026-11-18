import { useEffect, useState } from 'react';
import type { MemoryView } from '@reins/server/memory.js';
import type { MemoryCost } from '@reins/server/growth-types.js';
import { ApiError, get, post, put } from './api.js';
import { usdText } from './BlockPanel.js';
import { PreferencesTab } from './PreferencesTab.js';
import { Section, useSaved } from './settings/Section.js';
import './memory-controls.css';
import './memory-settings.css';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** The core numbers: the key, its label. The words of a refusal come from the server. */
const NUMBERS = [
  ['memory.turnTokens', 'Tokens per reply'],
  ['memory.recallItems', 'Notes per reply'],
  ['memory.alwaysTokens', 'Standing tokens'],
  ['memory.prefTokens', 'Preference tokens per reply'],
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
  return `Notes sent in open sessions: about ${n(c.tokens)} tokens${c.usd === undefined ? '' : `, about $${usdText(Math.round(c.usd * 1e4) / 1e4)}`} (${c.sessions} ${c.sessions === 1 ? 'session' : 'sessions'}${price}).`;
};

/** The automatic numbers that are shown: the key, its label (the ranges are the server's). */
const AUTO_NUMBERS = [
  ['memory.autoCentsDay', 'Spend at most, per day (cents)'],
  ['memory.autoGapMin', 'Wait between checks of one chat (minutes)'],
  ['memory.autoMaxChars', 'Longest message it reads (characters)'],
  ['memory.autoPauseHours', 'Pause after a failed check (hours)'],
] as const;
const AUTO_WORDS = "Reins reads the short messages you type, after a chat goes quiet, and keeps the sentences where you set a rule or state a fact about this project, word for word. Pasted text, code, quotes and logs are skipped. Each check goes to this chat's provider on its cheapest model. On a subscription plan, a check uses your plan's usage, which the cents limit does not measure.";
/** Spec 12: true whether or not the installed program lists the flag that skips its copy. */
export const TRANSCRIPT_WORDS = "Where the installed program cannot skip it, it keeps its own copy of each check's prompt on this computer.";

type AutoCore = Pick<MemoryView['core'], 'auto' | 'storeChats' | 'askFolder' | 'autoCentsDay' | 'autoGapMin' | 'autoMaxChars' | 'autoPauseHours'>;
/** The "Remember automatically" group (spec 9.8). `save` writes one key. */
export function AutoSettings({ core, save }: { core: AutoCore; save: (key: string, value: unknown) => void }) {
  return (
    <fieldset className="mset-tidy">
      <legend>Remember automatically</legend>
      <label><input type="checkbox" checked={core.auto} onChange={(e) => save('memory.auto', e.target.checked)} /> Remember automatically</label>
      <label><input type="checkbox" checked={core.storeChats} onChange={(e) => save('memory.storeChats', e.target.checked)} /> Write a note when a chat job changes files</label>
      <label><input type="checkbox" checked={core.askFolder} onChange={(e) => save('memory.askFolder', e.target.checked)} /> Ask before starting memory in a new project</label>
      <p className="mset-what">Reads your short messages after a chat goes quiet and keeps rules and facts.</p>
    </fieldset>
  );
}

/** The "Preferences" group: the preferences of one project folder, drawn by the same list the Memory page used to hold. */
export function PreferencesGroup({ folders }: { folders: string[] }) {
  const [picked, setPicked] = useState('');
  const cwd = folders.includes(picked) ? picked : folders[0] ?? '';
  return (
    <fieldset className="mset-tidy">
      <legend>Preferences</legend>
      <p className="mset-what">Sent with every message in this project.</p>
      {folders.length > 1 && (
        <label className="ffield">Folder
          <select value={cwd} onChange={(e) => setPicked(e.target.value)}>{folders.map((f) => <option key={f} value={f}>{f}</option>)}</select>
        </label>
      )}
      {cwd === '' ? <p className="hint">Open a chat to see the preferences of its folder.</p> : <PreferencesTab key={cwd} cwd={cwd} />}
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
  const [saved, mark] = useSaved();
  const load = async () => {
    try { setView(await get<MemoryView>('/api/memory')); } catch (e) { setProblem(sayErr(e)); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => { get<MemoryCost>('/api/memory/cost').then(setCost, () => undefined); }, []);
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
        onBlur={() => { if (drafts[key] !== undefined) void save(key, Number(drafts[key])); }} />
    </label>
  );
  const b = view.backend;
  const set =(key: string) => view.settings.find((s) => s.key === key);
  const header = !b ? (view.words ?? '') : view.health ? [b.label, view.health.state, view.health.version].filter(Boolean).join(' . ') : b.label;
  const shown = view.settings.filter((s) => !s.shownWith || Boolean(set(s.shownWith)?.value));
  const broken = view.health?.state === 'error';
  return (
    <Section title="Memory" saved={saved} line="Reins recalls a few short notes before each reply and writes one when a playbook finishes well. You see both in the chat."
      details={view.on && (
        <>
          <p className="mset-what">{AUTO_WORDS}</p>
          <p className="mset-what">{TRANSCRIPT_WORDS}</p>
        </>
      )}
      more={view.on && (
        <>
          <div className="mset-fields">{AUTO_NUMBERS.map(numberField)}</div>
          <div className="mset-fields">{NUMBERS.map(numberField)}</div>
          <div className="mset-fields">{TIDY.map(numberField)}</div>
        </>
      )}>
      <div className="mset-head">
        <label><input type="checkbox" checked={view.on} onChange={(e) => void save('memory.on', e.target.checked)} /> Remember and recall for me</label>
        {!view.on && <span className="hint">Off</span>}
      </div>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {view.on && (
        <>
          <label><input type="checkbox" checked={view.core.storeRuns} onChange={(e) => void save('memory.storeRuns', e.target.checked)} /> Write a note when a playbook finishes well</label>
          <label><input type="checkbox" checked={view.core.draftRuns} onChange={(e) => void save('memory.draftRuns', e.target.checked)} /> Suggest a playbook after a chat or run that passed a check</label>
          <fieldset className="mset-tidy">
            <legend>Tidy</legend>
            <label><input type="checkbox" checked={view.core.curator} onChange={(e) => void save('memory.curator', e.target.checked)} /> Tidy on its own</label>
          </fieldset>
          <PreferencesGroup folders={folders} />
          <AutoSettings core={view.core} save={(k, v) => void save(k, v)} />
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
                      <select disabled={off} value={String(s.value)} onChange={(e) => void save(key, e.target.value)}>
                        {(s.choices ?? []).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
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