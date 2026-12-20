import { useEffect, useState } from 'react';
import { ApiError, del, get, post, put } from '../api.js';
import { say } from '../appEvents.js';
import { Dropdown } from '../Dropdown.js';
import { Section, useSaved } from './Section.js';
import type { SectionProps } from './index.js';

interface Check { tool?: string; command?: string; path?: string }
interface Rule { id: string; words: string; on: boolean; do: 'block' | 'ask'; folder?: string; check?: Check }
interface Form { id?: string; words: string; folder: string; tool: string; command: string; path: string; do: 'block' | 'ask' }
const EMPTY: Form = { words: '', folder: '', tool: '', command: '', path: '', do: 'block' };
type Field = 'tool' | 'command' | 'path';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The field a server refusal is about (`The command pattern is not valid.`), or none. */
const fieldOf = (error: string): Field | undefined => /\b(tool|command|path) pattern\b/.exec(error)?.[1] as Field | undefined;
const checkOf = (f: Form): Check | null => {
  const c: Check = { ...(f.tool.trim() ? { tool: f.tool.trim() } : {}), ...(f.command.trim() ? { command: f.command.trim() } : {}), ...(f.path.trim() ? { path: f.path.trim() } : {}) };
  return Object.keys(c).length ? c : null;
};
const checkWords = (c?: Check) => [c?.tool && `Tool: ${c.tool}`, c?.command && `Shell command: ${c.command}`, c?.path && `File path: ${c.path}`].filter(Boolean) as string[];

export function RulesBody({ mods, folders }: SectionProps) {
  const home = mods.secretsPath.replace(/[\\/][^\\/]*$/, '');
  const [saved, mark] = useSaved();
  const [list, setList] = useState<Rule[] | null>(null);
  const [off, setOff] = useState(false);
  const [broken, setBroken] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [problem, setProblem] = useState<{ field?: Field; text: string } | null>(null);
  const [note, setNote] = useState('');
  const [tryText, setTryText] = useState('');
  const [tryPath, setTryPath] = useState(false);
  const [tryIn, setTryIn] = useState(folders[0] ?? '');
  const [result, setResult] = useState<string | null>(null);

  const load = async () => {
    try {
      const r = await get<{ rules: Rule[]; error?: string }>('/api/rules');
      setList(r.rules);
      setBroken(r.error ?? '');
      setOff(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) { setOff(true); setList([]); } else say(msg(e));
    }
  };
  useEffect(() => { void load(); }, []);

  const folderOptions = [{ value: '', label: 'All folders' }, ...folders.map((f) => ({ value: f, label: f }))];
  const set = (p: Partial<Form>) => setForm((f) => (f ? { ...f, ...p } : f));
  const edit = (r: Rule) => { setProblem(null); setNote(''); setForm({ id: r.id, words: r.words, folder: r.folder ?? '', tool: r.check?.tool ?? '', command: r.check?.command ?? '', path: r.check?.path ?? '', do: r.do }); };

  const submit = async () => {
    if (!form) return;
    const check = checkOf(form);
    const body = { words: form.words.trim(), do: form.do, folder: form.folder, ...(form.id || check ? { check } : {}) };
    try {
      const r = form.id ? await put<{ warning?: string }>(`/api/rules/${encodeURIComponent(form.id)}`, body) : await post<{ warning?: string }>('/api/rules', body);
      setForm(null);
      setProblem(null);
      setNote(r.warning ?? '');
      mark();
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) setProblem({ field: fieldOf(e.message), text: e.message });
      else say(msg(e));
    }
  };
  const flip = async (r: Rule, on: boolean) => {
    setList((l) => l && l.map((x) => (x.id === r.id ? { ...x, on } : x)));
    try { await put(`/api/rules/${encodeURIComponent(r.id)}`, { on }); mark(); } catch (e) { say(msg(e)); }
    await load();
  };
  const remove = async (r: Rule) => {
    if (!window.confirm(`Delete the rule "${r.words}"?`)) return;
    try { await del(`/api/rules/${encodeURIComponent(r.id)}`); mark(); } catch (e) { say(msg(e)); }
    await load();
  };
  const tryIt = async () => {
    try {
      const r = await post<{ rule?: string; do?: 'block' | 'ask' }>('/api/rules/try', { [tryPath ? 'path' : 'command']: tryText, ...(tryIn ? { cwd: tryIn } : {}) });
      setResult(!r.rule ? 'No rule stops this.' : r.do === 'ask' ? `Ask first: ${r.rule}` : `Blocked by rule: ${r.rule}`);
    } catch (e) { setResult(null); say(msg(e)); }
  };

  const err = (f: Field) => problem?.field === f && <span className="bad" role="alert">{problem.text}</span>;
  const line = `Rules are saved in ${home}/rules.json. The agent cannot change them.`;
  if (off) return <Section title="Rules" line={line}><p className="hint">The Rules mod is off, so no rule is checked. Turn it on in Mods.</p></Section>;
  return (
    <Section title="Rules" line={line} saved={saved}>
      {broken && <p className="bad" role="alert">{broken}</p>}
      {note && <p className="hint">{note}</p>}
      {list && list.length === 0 && !broken && <p className="hint">No rules yet.</p>}
      <ul className="rules-list">
        {(list ?? []).map((r) => (
          <li key={r.id} className="rules-item">
            <label><input type="checkbox" aria-label={`On: ${r.words}`} checked={r.on} onChange={(e) => void flip(r, e.target.checked)} /></label>
            <span className="rules-words">{r.words}</span>
            <span className="hint">{r.folder ?? 'All folders'}</span>
            {checkWords(r.check).map((w) => <span key={w} className="hint">{w}</span>)}
            <span className="hint">{!r.check ? 'Prompt only' : r.do === 'ask' ? 'Ask' : 'Block'}</span>
            <button aria-label={`Edit ${r.words}`} onClick={() => edit(r)}>Edit</button>
            <button aria-label={`Delete ${r.words}`} onClick={() => void remove(r)}>Delete</button>
          </li>
        ))}
      </ul>
      {form ? (
        <form className="rules-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <label>Words <input type="text" maxLength={200} value={form.words} onChange={(e) => set({ words: e.target.value })} /></label>
          {problem && !problem.field && <span className="bad" role="alert">{problem.text}</span>}
          <Dropdown label="Folder" value={form.folder} onChange={(v) => set({ folder: v })} options={folderOptions} />
          <label>Tool name <input type="text" value={form.tool} onChange={(e) => set({ tool: e.target.value })} /></label>
          {err('tool')}
          <label>Shell command pattern <input type="text" value={form.command} onChange={(e) => set({ command: e.target.value })} /></label>
          {err('command')}
          <label>File path pattern <input type="text" value={form.path} onChange={(e) => set({ path: e.target.value })} /></label>
          {err('path')}
          <Dropdown label="When it matches" value={form.do} onChange={(v) => set({ do: v === 'ask' ? 'ask' : 'block' })} options={[{ value: 'block', label: 'Block' }, { value: 'ask', label: 'Ask' }]} />
          <div className="btns">
            <button type="submit" className="primary">Save rule</button>
            <button type="button" onClick={() => { setForm(null); setProblem(null); }}>Cancel</button>
          </div>
        </form>
      ) : <div className="btns"><button onClick={() => { setProblem(null); setNote(''); setForm({ ...EMPTY }); }}>Add rule</button></div>}
      <div className="rules-form">
        <label>Try a command or a path <input type="text" value={tryText} onChange={(e) => { setTryText(e.target.value); setResult(null); }} /></label>
        <label><input type="checkbox" checked={tryPath} onChange={(e) => { setTryPath(e.target.checked); setResult(null); }} /> A path</label>
        {folders.length > 1 && <Dropdown label="Try in folder" value={tryIn} onChange={setTryIn} options={folders.map((f) => ({ value: f, label: f }))} />}
        <div className="btns"><button disabled={!tryText.trim()} onClick={() => void tryIt()}>Try it</button></div>
        {result && <p role="status">{result}</p>}
        {result && tryPath && <p className="hint">A path rule does not read paths inside a shell command.</p>}
        {result && tryPath && <p className="hint">A path rule does not see files under a folder that Glob or Grep is given.</p>}
      </div>
    </Section>
  );
}
