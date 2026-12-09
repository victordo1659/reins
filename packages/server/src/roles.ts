// Model roles (spec D8): a role names a kind of work, `roles.map` says which model does it. Empty map = every caller does what it did before.
import { parseModel } from './models.js';

export interface Role { id: string; label: string; for: string; default: string[] }
export type RoleMap = Record<string, { provider: string; model: string; effort?: string }>;
export type RoleModel = { provider: string; model: string; effort?: string; label: string } | { words: string };

/** The loaded `roles` mods by `order`; a later mod with the same id replaces the label and `for` (and `default`, when it gives one). */
export function rolesOf(registry: { list<T>(kind: string): T[] }): Role[] {
  const mods = registry.list<{ id: string; manifest?: { order?: number; roles?: Array<Partial<Role>> } }>('roles')
    .map((m) => ({ id: m.id, order: m.manifest?.order ?? 0, roles: m.manifest?.roles ?? [] }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, Role>();
  for (const m of mods) {
    for (const r of m.roles) {
      if (typeof r.id !== 'string') continue;
      const was = out.get(r.id);
      out.set(r.id, { id: r.id, label: r.label ?? was?.label ?? r.id, for: r.for ?? was?.for ?? '', default: r.default ?? was?.default ?? [] });
    }
  }
  return [...out.values()];
}

/** The role a use (`helpers`, `planner`, `goal` ...) falls to when nothing named one: the first role that lists it in `default`. */
export const roleFor = (roles: Role[], use: string): string | undefined => roles.find((r) => r.default.includes(use))?.id;

/**
 * What a role runs on. Undefined: not mapped, the caller does what it does today. `{ words }`: mapped, but the provider is not
 * installed, has no login, or the model is resting after a limit; the caller uses the chat's model. `chat` is the chat's provider.
 */
export function roleModel(role: string, deps: {
  map: RoleMap; chat: string; installed(provider: string): boolean; usable(provider: string): string | undefined; cooling(provider: string, model: string): boolean;
}, label = role): RoleModel | undefined {
  const m = deps.map[role];
  if (!m) return undefined;
  const p = parseModel(m.model, m.provider, deps.installed);
  if ('error' in p) return { words: `Role ${role}: ${p.error} Using the chat's model.` };
  const on = `Role ${role} uses ${p.model} on ${p.provider}, which`;
  if (!deps.installed(p.provider)) return { words: `${on} is not installed; using the chat's model.` };
  const refusal = deps.usable(p.provider);
  if (refusal !== undefined) return { words: `${on} cannot be used now (${refusal.replace(/\.$/, '')}); using the chat's model.` };
  if (deps.cooling(p.provider, p.model)) return { words: `${on} is resting after a limit; using the chat's model.` };
  return { provider: p.provider, model: p.model, ...(m.effort ? { effort: m.effort } : {}), label };
}

/** One line for a tool description: the roles that have a model. Empty when the map is empty, so nothing is offered. */
export function rolesLine(roles: Role[], map: RoleMap): string {
  const set = roles.filter((r) => map[r.id]);
  if (!set.length) return '';
  return `Roles: ${set.map((r) => `${r.id} (${r.for.replace(/\.$/, '')})`).join('; ')}. Name the role by the kind of work; another role or a model is fine when it is reasonable, with a few words of why.`;
}
