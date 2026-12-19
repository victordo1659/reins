import { registerKind } from './registry.js';
import { record, isObj, MAX_PROBLEMS, plain, entryKeys, oneLine, dataOnly } from './shared.js';

// W34: roles name kinds of work, never models (spec D8). The models are set by hand in Settings > Roles.
export const ROLE_USES = ['chat', 'jobs', 'helpers', 'parallel', 'planner', 'goal', 'ask', 'bgreview'];
const ROLE_MODEL_WORDS = 'A roles mod names roles, not models; set the models in Settings > Roles.';
registerKind({
  id: 'roles', group: 'reins',
  label: 'Roles', glyph: 'M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 20a7 7 0 0 1 14 0',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a roles');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    if (raw.model !== undefined) bad(ROLE_MODEL_WORDS);
    const list = raw.roles;
    if (!Array.isArray(list) || list.length < 1 || list.length > 30) {
      bad('`roles` must be a list of 1 to 30 roles.');
      return out;
    }
    const seen = new Set<string>();
    list.forEach((r, i) => {
      if (!isObj(r)) return bad(`\`roles[${i}]\` must be an object.`);
      if (r.model !== undefined) return bad(ROLE_MODEL_WORDS);
      const odd = entryKeys(r, ['id', 'label', 'for', 'default']);
      if (odd !== undefined) return bad(`\`roles[${i}]\` has \`${plain(odd)}\`, which a role does not take. It takes id, label, for and default.`);
      if (typeof r.id !== 'string' || !/^[a-z0-9-]{1,30}$/.test(r.id)) return bad(`\`roles[${i}].id\` must be 1 to 30 characters: a to z, 0 to 9 and dash.`);
      if (seen.has(r.id)) return bad(`\`roles\` lists \`${r.id}\` twice.`);
      seen.add(r.id);
      if (!oneLine(r.label, 80)) bad(`\`roles[${i}].label\` must be one line of at most 80 characters.`);
      if (!oneLine(r.for, 200)) bad(`\`roles[${i}].for\` must be one line of at most 200 characters.`);
      if (r.default !== undefined && !(Array.isArray(r.default) && r.default.length <= ROLE_USES.length && r.default.every((u) => typeof u === 'string' && ROLE_USES.includes(u)))) {
        bad(`\`roles[${i}].default\` must be a list of uses: ${ROLE_USES.join(', ')}.`);
      }
    });
    return out;
  },
});
