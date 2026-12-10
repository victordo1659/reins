import path from 'node:path';
import type { CliCommand } from '../cli-command.js';
import { defaultProviderOf, providerViews } from '../engines.js';
import { parseModel } from '../models.js';
import { rolesOf, type RoleMap } from '../roles.js';
import { readSetting } from '../settings.js';
import { openStore, redactingStore } from '../store.js';

const NOT_SET = "Not set: everything uses the chat's model, as today.";

export const command: CliCommand = {
  name: 'roles',
  usage: [
    '  reins roles                                    (each role and the model it uses)',
    '  reins roles set <role> <provider:model> [effort]',
    '  reins roles clear [<role>]                     (no role: clear them all)',
  ],
  order: 46,
  async run(c) {
    const [sub, role, name, effort] = c.pos;
    if (sub !== undefined && sub !== 'set' && sub !== 'clear') {
      c.err(`reins roles ${sub}: not a command.`);
      return c.usage();
    }
    if (sub === 'set' && (!role || !name)) return c.usage();
    const roles = rolesOf(c.mods.registry);
    if (role !== undefined && !roles.some((r) => r.id === role)) {
      c.err(`No role \`${role.slice(0, 40)}\`. The roles are: ${roles.map((r) => r.id).join(', ')}.`);
      return 1;
    }
    const views = providerViews(c.mods);
    const store = redactingStore(openStore(path.join(c.dir, 'reins.db')), c.redactor);
    try {
      const map: RoleMap = { ...readSetting(store, 'roles.map') };
      if (sub === 'clear') {
        if (role === undefined) { for (const k of Object.keys(map)) delete map[k]; } else delete map[role];
        store.putSetting('roles.map', map);
        c.out(role === undefined ? NOT_SET : `Cleared ${role}.`);
        return 0;
      }
      if (sub === 'set') {
        const p = parseModel(name!, defaultProviderOf(views, readSetting(store, 'defaultProvider'))?.id ?? '', (id) => views.some((v) => v.id === id));
        if ('error' in p) { c.err(p.error); return 1; }
        const view = views.find((v) => v.id === p.provider);
        if (!view) { c.err(p.provider ? `No provider \`${p.provider}\` is installed.` : 'No provider is installed. Add one: reins mods add <id>.'); return 1; }
        if (!view.models.some((m) => m.id === p.model)) { c.err(`Unknown model for ${view.id}: ${p.model.slice(0, 80)}. Its models: ${view.models.map((m) => m.id).join(', ')}.`); return 1; }
        if (effort !== undefined && !view.efforts.some((e) => e.id === effort)) { c.err(`Unknown reasoning level for ${view.id}: ${effort.slice(0, 40)}. Its levels: ${view.efforts.map((e) => e.id).join(', ')}.`); return 1; }
        map[role!] = { provider: p.provider, model: p.model, ...(effort ? { effort } : {}) };
        store.putSetting('roles.map', map);
        c.out(`Set ${role}: ${p.model} on ${p.provider}${effort ? `, ${effort}` : ''}.`);
        return 0;
      }
      for (const r of roles) {
        const m = map[r.id];
        c.out(`${r.id}  ${r.label}: ${r.for}  ${m ? `${m.provider}:${m.model}${m.effort ? ` ${m.effort}` : ''}` : 'not set'}`);
      }
      if (!Object.keys(map).length) c.out(NOT_SET);
      return 0;
    } finally {
      store.close();
    }
  },
};
