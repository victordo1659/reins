// W34 O1: the role resolver (spec D8): the pack, a user mod, the map and the words.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { roleFor, roleModel, rolesLine, rolesOf, type RoleMap } from '../src/roles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/mods/roles-default/mod.json'), 'utf8')) as { id: string; manifest?: never; roles: unknown[]; order: number };
const modOf = (m: { id: string; order: number; roles: unknown[] }) => ({ id: m.id, manifest: m });
const registry = (...mods: Array<{ id: string; order: number; roles: unknown[] }>) => ({ list: <T>() => mods.map(modOf) as T[] });
const pack = registry(PACK);

const deps = (map: RoleMap, o: { usable?: string; cooling?: boolean } = {}) => ({
  map, chat: 'claude-sub', installed: (p: string) => p === 'claude-sub' || p === 'other',
  usable: () => o.usable, cooling: () => o.cooling ?? false,
});
const MAP: RoleMap = { build: { provider: 'claude-sub', model: 'claude-sonnet-5-5', effort: 'medium' } };

describe('the roles pack and rolesOf', () => {
  it('holds the six roles and no model', () => {
    const roles = rolesOf(pack);
    expect(roles.map((r) => r.id)).toEqual(['orchestrator', 'plan', 'review', 'build', 'easy', 'judge']);
    expect(JSON.stringify(PACK)).not.toMatch(/claude|gpt/);
  });
  it('roleFor maps each use to its default role', () => {
    const roles = rolesOf(pack);
    expect(roleFor(roles, 'helpers')).toBe('build');
    expect(roleFor(roles, 'planner')).toBe('plan');
    expect(roleFor(roles, 'chat')).toBe('orchestrator');
    expect(roleFor(roles, 'bgreview')).toBe('judge');
    expect(roleFor(roles, 'nothing')).toBeUndefined();
  });
  it('a user roles mod renames build and adds docs', () => {
    const user = { id: 'mine', order: 200, roles: [{ id: 'build', label: 'Make', for: 'Making things.' }, { id: 'docs', label: 'Docs', for: 'Writing docs.', default: [] }] };
    const roles = rolesOf(registry(user, PACK));
    expect(roles.find((r) => r.id === 'build')).toMatchObject({ label: 'Make', for: 'Making things.', default: ['helpers', 'parallel'] });
    expect(roles.map((r) => r.id)).toContain('docs');
    expect(roles).toHaveLength(7);
  });
});

describe('roleModel', () => {
  it('an empty map gives undefined for every role', () => {
    for (const r of rolesOf(pack)) expect(roleModel(r.id, deps({}))).toBeUndefined();
  });
  it('a mapped role gives provider, model, effort and the label', () => {
    expect(roleModel('build', deps(MAP), 'Build')).toEqual({ provider: 'claude-sub', model: 'claude-sonnet-5-5', effort: 'medium', label: 'Build' });
    expect(roleModel('plan', deps(MAP))).toBeUndefined();
  });
  it('a model with a provider prefix runs on that provider; a bare one stays on the entry provider', () => {
    expect(roleModel('build', deps({ build: { provider: 'claude-sub', model: 'other:x-1' } }))).toMatchObject({ provider: 'other', model: 'x-1' });
    expect(roleModel('build', deps({ build: { provider: 'claude-sub', model: 'x-1' } }))).toMatchObject({ provider: 'claude-sub', model: 'x-1' });
  });
  it('a provider that is not installed gives words', () => {
    const r = roleModel('build', deps({ build: { provider: 'gone', model: 'm' } }));
    expect(r).toEqual({ words: "Role build uses m on gone, which is not installed; using the chat's model." });
  });
  it('a provider with no login gives the words', () => {
    const r = roleModel('build', deps(MAP, { usable: 'No login for claude-sub.' }));
    expect(r).toHaveProperty('words');
    expect((r as { words: string }).words).toContain('No login for claude-sub');
  });
  it('a cooling model gives the words', () => {
    const r = roleModel('build', deps(MAP, { cooling: true }));
    expect(r).toEqual({ words: "Role build uses claude-sonnet-5-5 on claude-sub, which is resting after a limit; using the chat's model." });
  });
});

describe('rolesLine', () => {
  it('is empty for an empty map and names only the mapped roles', () => {
    const roles = rolesOf(pack);
    expect(rolesLine(roles, {})).toBe('');
    const line = rolesLine(roles, MAP);
    expect(line).toContain('build (Writing and changing code from a clear plan)');
    expect(line).not.toContain('plan (');
    expect(line).not.toMatch(/—/);
  });
});
