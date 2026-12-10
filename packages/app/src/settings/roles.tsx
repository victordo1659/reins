import { useEffect, useState } from 'react';
import { ApiError, get, put } from '../api.js';
import { Dropdown, type DropOption } from '../Dropdown.js';
import type { Provider } from '../Chat.js';
import type { ModRow } from '../providersStatus.js';
import { Section } from './Section.js';
import type { SectionProps } from './index.js';

export type RoleInfo = { id: string; label: string; for: string };
export type RoleEntry = { provider: string; model: string; effort?: string };
export type RoleMap = Record<string, RoleEntry>;

export const NOT_SET = "Not set: everything uses the chat's model, as today.";

/** The roles of the loaded `roles` mods, by `order`; a later mod with the same id replaces the label and `for` (as the server's `rolesOf`). */
export function rolesFromRows(rows: ModRow[]): RoleInfo[] {
  const mods = rows.filter((r) => r.kind === 'roles' && r.enabled)
    .map((r) => ({ id: r.id, order: Number(r.manifest?.order ?? 0), list: (Array.isArray(r.manifest?.roles) ? r.manifest!.roles : []) as Array<Partial<RoleInfo>> }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, RoleInfo>();
  for (const m of mods) {
    for (const r of m.list) {
      if (typeof r.id !== 'string') continue;
      const was = out.get(r.id);
      out.set(r.id, { id: r.id, label: r.label ?? was?.label ?? r.id, for: r.for ?? was?.for ?? '' });
    }
  }
  return [...out.values()];
}

/** The map with one role set, or cleared when `entry` is undefined. */
export function withRole(map: RoleMap, id: string, entry: RoleEntry | undefined): RoleMap {
  const { [id]: _was, ...rest } = map;
  return entry ? { ...rest, [id]: entry } : rest;
}

/** The model a role runs on, as words: the model's label when the provider lists it. */
export function modelWords(e: RoleEntry, providers: Provider[]): string {
  return providers.find((p) => p.id === e.provider)?.models.find((m) => m.id === e.model)?.label ?? e.model;
}

/** The role picker of a step (the `role` input of the block panel): each role with the model it has now, and "none". */
export function roleOptions(roles: RoleInfo[], map: RoleMap, providers: Provider[], value: string): DropOption[] {
  const named = roles.map((r) => ({ value: r.id, label: map[r.id] ? `${r.id} -> ${modelWords(map[r.id]!, providers)}` : r.id }));
  return [{ value: '', label: 'none' }, ...(value && !roles.some((r) => r.id === value) ? [{ value, label: value }] : []), ...named];
}

/** The provider list of a role row: "not set", then the installed providers (the ones the server lists). */
export const providerOptions = (providers: Provider[]): DropOption[] => [{ value: '', label: 'not set' }, ...providers.map((x) => ({ value: x.id, label: x.label }))];

/** The entry a picked provider starts a role with: its default model; none for "not set". */
export const startEntry = (providers: Provider[], id: string): RoleEntry | undefined => {
  const p = providers.find((x) => x.id === id);
  return p ? { provider: p.id, model: p.defaultModel } : undefined;
};

/** Save the whole map (an empty one clears every role). */
export const saveRoles = (map: RoleMap) => put('/api/restore/settings', { key: 'roles.map', value: map });

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** What the Roles settings and the step panel read: the roles, their models, the installed providers. */
export function useRoleData() {
  const [data, setData] = useState<{ roles: RoleInfo[]; map: RoleMap; providers: Provider[] }>({ roles: [], map: {}, providers: [] });
  const [problem, setProblem] = useState('');
  const load = async () => {
    const [mods, set, state] = await Promise.all([
      get<{ mods: ModRow[] }>('/api/mods'),
      get<{ 'roles.map'?: RoleMap }>('/api/restore/settings'),
      get<{ providers?: Provider[] }>('/api/state'),
    ]);
    setData({ roles: rolesFromRows(mods.mods ?? []), map: set['roles.map'] ?? {}, providers: state.providers ?? [] });
  };
  useEffect(() => { void load().catch((e) => setProblem(sayErr(e))); }, []);
  const save = async (map: RoleMap) => {
    try { await saveRoles(map); setProblem(''); } catch (e) { setProblem(sayErr(e)); }
    await load().catch(() => undefined);
  };
  return { ...data, problem, save };
}

/** One role: its label and what it is for, then provider > model > effort, or "not set". */
function RoleRow({ role, entry, providers, onChange }: { role: RoleInfo; entry: RoleEntry | undefined; providers: Provider[]; onChange: (e: RoleEntry | undefined) => void }) {
  const p = providers.find((x) => x.id === entry?.provider);
  const name = role.label;
  return (
    <li className="mset-role">
      <strong>{name}</strong> <span className="hint">{role.for}</span>
      <div className="pactions">
        <Dropdown label={`${name} provider`} value={entry?.provider ?? ''} placeholder="not set"
          options={providerOptions(providers)} onChange={(v) => onChange(startEntry(providers, v))} />
        {entry && p && (
          <>
            <Dropdown label={`${name} model`} value={entry.model} options={p.models.map((m) => ({ value: m.id, label: m.label }))}
              onChange={(v) => onChange({ provider: entry.provider, model: v, ...(entry.effort ? { effort: entry.effort } : {}) })} />
            <Dropdown label={`${name} effort`} value={entry.effort ?? ''} options={[{ value: '', label: 'default effort' }, ...p.efforts.map((x) => ({ value: x.id, label: x.label }))]}
              onChange={(v) => onChange({ provider: entry.provider, model: entry.model, ...(v ? { effort: v } : {}) })} />
          </>
        )}
      </div>
    </li>
  );
}

export function RolesView({ roles, map, providers, onChange }: { roles: RoleInfo[]; map: RoleMap; providers: Provider[]; onChange: (map: RoleMap) => void }) {
  return (
    <ul className="plist" aria-label="Roles">
      {roles.map((r) => <RoleRow key={r.id} role={r} entry={map[r.id]} providers={providers} onChange={(e) => onChange(withRole(map, r.id, e))} />)}
    </ul>
  );
}

export function RolesBody({ mods }: SectionProps) {
  const d = useRoleData();
  return (
    <Section title="Roles" line="Name a model for each kind of work. Helpers, parallel tasks, playbook steps and the goal judge use them.">
      <p className="hint">{NOT_SET}</p>
      {d.problem && <p className="ferr" role="alert">{d.problem}</p>}
      {!mods.loaded ? <p className="hint">Loading...</p> : <RolesView roles={d.roles} map={d.map} providers={d.providers} onChange={(m) => void d.save(m)} />}
    </Section>
  );
}
