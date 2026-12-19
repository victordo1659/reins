import { useEffect, useState } from 'react';
import { ApiError, get, put } from '../api.js';
import { Dropdown, type DropOption } from '../Dropdown.js';
import type { Provider } from '../Chat.js';
import { FormView, Row } from '../Providers.js';
import { emptyForm, manifestToForm, type ProviderForm } from '../providerForm.js';
import { AGENTS_LINE, apiProtocols, isProvider, keysLine, nextDefault } from '../providersStatus.js';
import { Section, useSaved } from './Section.js';
import type { SectionProps } from './index.js';

export function ProvidersBody({ mods }: SectionProps) {
  const [form, setForm] = useState<{ initial: ProviderForm; editing: boolean; original?: unknown } | undefined>();
  const protocols = apiProtocols(mods.rows);
  return (
    <Section title="Providers" line="The AI services your chats can use." more={<FallbackSettings />}
      details={<>{mods.secretsPath && <p className="hint">{keysLine(mods.secretsPath)}</p>}<p className="hint">{AGENTS_LINE}</p></>}>
      <p className="hint">Keys you type are saved on this computer, not encrypted. More providers: Settings &gt; Mods.</p>
      <div className="pactions">
        <button onClick={() => setForm({ initial: emptyForm(protocols[0]?.id ?? ''), editing: false })}>Add custom endpoint</button>
      </div>
      {form && (
        <FormView key={form.initial.id || 'new'} {...form} protocols={protocols} onCancel={() => setForm(undefined)} onDone={() => { setForm(undefined); void mods.reload(); }} />
      )}
      {!mods.loaded ? <p className="hint">Loading...</p> : (
        <ul className="plist pcard" aria-label="Providers">
          {mods.rows.filter((r) => isProvider(r) && r.enabled).map((r) => (
            <Row key={r.id} row={r} used={[]} next={nextDefault(mods.rows, r.id, mods.defaultProvider)} served={mods.served[r.id]} reload={mods.reload} edit={(x) => setForm({ initial: manifestToForm(x.manifest), editing: true, original: x.manifest })} />
          ))}
        </ul>
      )}
    </Section>
  );
}

type Values = Record<string, unknown>;
const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
/** `provider:model` for every model of a ready provider. */
export const fallbackOptions = (providers: Provider[]): DropOption[] =>
  providers.filter((p) => p.ready !== false).flatMap((p) => p.models.map((m) => ({ value: `${p.id}:${m.id}`, label: `${p.label}: ${m.label}`, group: p.label })));

/** Fallback models (an ordered list) and the goal judge's settings. The server's words answer a refused value. */
function FallbackSettings() {
  const [values, setValues] = useState<Values>();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [problem, setProblem] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saved, mark] = useSaved();
  const load = () => get<Values>('/api/restore/settings').then(setValues, (e) => setProblem(sayErr(e)));
  useEffect(() => { void load(); void get<{ providers?: Provider[] }>('/api/state').then((r) => setProviders(r.providers ?? []), () => undefined); }, []);
  const save = async (key: string, value: unknown) => {
    try { await put('/api/restore/settings', { key, value }); setProblem(''); mark(); } catch (e) { setProblem(sayErr(e)); }
    await load();
  };
  const options = fallbackOptions(providers);
  const list = Array.isArray(values?.['fallback.models']) ? values!['fallback.models'] as string[] : [];
  const label = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const move = (i: number) => { const n = [...list]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; void save('fallback.models', n); };
  const judge = typeof values?.['goal.judgeModel'] === 'string' ? values['goal.judgeModel'] : '';
  const number = (key: string, name: string) => (
    <label className="ffield">{name}
      <input type="number" min="0" aria-label={name} value={drafts[key] ?? String(values?.[key] ?? '')}
        onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={() => {
          if (drafts[key] === undefined) return;
          const v = drafts[key].trim() === '' ? NaN : Number(drafts[key]);
          if (Number.isFinite(v)) void save(key, v);
          setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
        }} />
    </label>
  );
  if (!values) return problem ? <p className="ferr" role="alert">{problem}</p> : null;
  return (
    <fieldset className="mset-group">
      <legend>Fallback and goal</legend>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {saved && <p className="hint" role="status">Saved.</p>}
      <p className="hint">Fallback models: when a model hits its limit or is overloaded, the chat goes on with the first of these that is ready. Empty means no fallback.</p>
      <ol aria-label="Fallback models">
        {list.map((v, i) => (
          <li key={v}>{label(v)}
            <button aria-label={`Move ${v} up`} disabled={i === 0} onClick={() => move(i)}>Up</button>
            <button aria-label={`Remove ${v}`} onClick={() => void save('fallback.models', list.filter((x) => x !== v))}>Remove</button>
          </li>
        ))}
      </ol>
      <Dropdown label="Add a fallback model" placeholder="Add a fallback model" value="" options={options.filter((o) => !list.includes(o.value))}
        onChange={(v) => void save('fallback.models', [...list, v])} />
      <Dropdown label="Goal judge model" value={judge as string} options={[{ value: '', label: 'Automatic (the judge role, else the small model)' }, ...(judge && !options.some((o) => o.value === judge) ? [{ value: judge as string, label: judge as string }] : []), ...options]}
        onChange={(v) => void save('goal.judgeModel', v)} />
      {number('goal.stall', 'Checks with no change before a pause')}
      {number('goal.rounds', 'Most goal rounds')}
      <p className="hint">0 means off for the pause and no limit for the rounds.</p>
      {number('parallel.fixRounds', 'Fix rounds per parallel copy')}
      <p className="hint">After this many fix rounds a parallel copy stops and your chat decides what to do. 0 means no cap.</p>
    </fieldset>
  );
}
