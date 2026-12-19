import { COND_PARAM_KEYS, COND_PARAM_LOOKS, menuProblem } from '@reins/core';
import { registerKind } from './registry.js';
import { record, codeProblems, providesProblems, isObj, MAX_PROBLEMS, show, plain, MAX_WORDS, entryKeys, namedViewProblems, words, recordWith, oneLine, DOT_PATH, insidePath, dataOnly } from './shared.js';

/** The editor data of a condition: `{ label, fresh, param? }`. `param.key` is one of the four fields the editor knows how to set. */
const condEntry = (name: string, e: Record<string, unknown>): string | undefined => {
  const extra = entryKeys(e, ['label', 'fresh', 'param', 'menu', 'gateOnly']);
  if (extra !== undefined) return `has \`${plain(extra)}\`, which is not part of a condition's view (label, fresh, param, menu, gateOnly).`;
  if (e.menu !== undefined) { const p = menuProblem(e.menu, 'has a `menu` that', true); if (p) return p; }
  if (e.gateOnly !== undefined && e.gateOnly !== true) return 'has a `gateOnly` that is not true.';
  if (!words(e.label, MAX_WORDS)) return `needs a \`label\` of at most ${MAX_WORDS} characters.`;
  const f = e.fresh;
  if (!isObj(f) || f.t !== name || !Object.values(f).every((x) => typeof x === 'string' || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)))) {
    return `needs a \`fresh\` atom with \`t\` "${name}" and only text, number or true/false values.`;
  }
  if (e.param === undefined) return undefined;
  const p = e.param;
  if (!isObj(p) || entryKeys(p, ['key', 'look', 'optional']) !== undefined) return 'has a `param` that is not { key, look, optional }.';
  if (!(COND_PARAM_KEYS as readonly unknown[]).includes(p.key)) return `has \`param.key\` ${show(p.key)}. It must be one of ${COND_PARAM_KEYS.join(', ')}.`;
  if (!(COND_PARAM_LOOKS as readonly unknown[]).includes(p.look)) return `has \`param.look\` ${show(p.look)}. It must be one of ${COND_PARAM_LOOKS.join(', ')}.`;
  if (p.optional !== undefined && p.optional !== true) return 'has a `param.optional` that is not true.';
  return undefined;
};

registerKind({
  id: 'condition', group: 'playbooks',
  label: 'Conditions', glyph: 'M12 3l8 9-8 9-8-9z',
  startOnly: true,
  validate: (raw, { id, registry }) => {
    // A mod whose id is already recorded replaces that mod (a Customize copy): the loader lets it cover only the names the original provides.
    const out = [...codeProblems(raw, id), ...providesProblems(raw, id, ['conditions'], 'conditions', false, registry.get('condition', id) !== undefined)];
    return out.length ? out : namedViewProblems(raw, id, 'conditions', condEntry);
  },
  activate: recordWith('cond-view'),
});

registerKind({
  id: 'check', group: 'playbooks',
  label: 'Checks', glyph: 'M5 12.5l4.5 4.5L19 7.5',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a check');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const rules = raw.detect;
    if (!Array.isArray(rules) || rules.length < 1 || rules.length > 20) return [...out, `\`${id}\`: \`detect\` must be a list of 1 to 20 rules.`];
    rules.forEach((r, i) => {
      const at = `rule ${i + 1}:`;
      if (!isObj(r)) return bad(`${at} a rule must be an object.`);
      if (!insidePath(r.file)) bad(`${at} \`file\` must be a path inside the project, with no \`..\`.`);
      for (const k of ['command', 'why'] as const) if (!oneLine(r[k], 200)) bad(`${at} \`${k}\` must be one line of 1 to 200 characters.`);
      if (r.json !== undefined && !(typeof r.json === 'string' && r.json.length <= 200 && DOT_PATH.test(r.json))) bad(`${at} \`json\` must be a dot path such as scripts.test.`);
      for (const k of ['has', 'not'] as const) if (r[k] !== undefined && !(typeof r[k] === 'string' && r[k].length >= 1 && r[k].length <= 200)) bad(`${at} \`${k}\` must be 1 to 200 characters.`);
    });
    return out;
  },
});
