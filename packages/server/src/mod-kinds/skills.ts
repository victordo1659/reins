import { styleProblems } from '../agents.js';
import { registerKind } from './registry.js';
import { record, isObj, MAX_PROBLEMS, plain, NAME, oneLine, sourcePaths } from './shared.js';

type Check = (raw: Record<string, unknown>, id: string, bundled: boolean) => string[];

const needOrder = (raw: Record<string, unknown>, id: string): string[] => (typeof raw.order !== 'number' || !Number.isFinite(raw.order) ? [`\`${id}\`: \`order\` must be a number.`] : []);

// Where skills are read from: `read` true means the agent reads them, false means they are only offered on Browse. `listed` false keeps their names out of the system prompt. A relative path is in the
// project; `~/...` is under the home folder, with `dirEnv` naming a variable that moves the folder (the login path form).
const folders: Check = (raw, id, bundled) => {
  const out = needOrder(raw, id);
  if (typeof raw.read !== 'boolean') out.push(`\`${id}\`: \`read\` must be true or false.`);
  if (raw.listed !== undefined && typeof raw.listed !== 'boolean') out.push(`\`${id}\`: \`listed\` must be true or false.`);
  return sourcePaths(raw, id, out, 'folder', '.agents/skills', '~/.claude/skills', bundled);
};

// How agents are named and drawn. The style sits in the manifest; the registry holds the mod, activeStyle picks one.
const look: Check = (raw, id) => styleProblems(raw.style).map((p) => `\`${id}\`: ${p}`);

// W33: the words the working line shows, by state.
const words: Check = (raw, id) => {
  const out = needOrder(raw, id);
  const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
  const ph = raw.phrases;
  if (!isObj(ph) || Object.keys(ph).length === 0) bad('`phrases` must be an object of state names, each a list of words.');
  else for (const [state, list] of Object.entries(ph)) {
    if (!NAME.test(state)) bad(`\`phrases\` has the state "${plain(state)}", which is not a plain name.`);
    else if (!Array.isArray(list) || list.length < 1 || list.length > 30 || !list.every((w) => oneLine(w, 80))) bad(`\`phrases.${state}\` must be a list of 1 to 30 one-line phrases of at most 80 characters.`);
  }
  if (raw.everyMs !== undefined && !(typeof raw.everyMs === 'number' && Number.isFinite(raw.everyMs) && raw.everyMs >= 1000 && raw.everyMs <= 60000)) bad('`everyMs` must be a number from 1000 to 60000.');
  return out;
};

// W13: the words that tell an agent how to pick the work. The rules are the .md files of the mod folder (read, and cut to 8 KB, by `guidanceOf`).
// `protocol` names the protocol the words are for; none means every protocol. `part` names a separate set of words (the work rules).
const rules: Check = (raw, id) => {
  const g = raw.guidance;
  if (!isObj(g)) return [`\`${id}\`: \`guidance\` must be an object, such as {} or { "part": "work" }.`, ...needOrder(raw, id)];
  const out = needOrder(raw, id);
  if (g.protocol !== undefined && !oneLine(g.protocol, 100)) out.push(`\`${id}\`: \`guidance.protocol\` must be one line of 1 to 100 characters.`);
  if (g.part !== undefined && !oneLine(g.part, 40)) out.push(`\`${id}\`: \`guidance.part\` must be one line of 1 to 40 characters.`);
  return out;
};

/** The parts a skills mod can hold: a part is there when its key is. Each keeps its own check. */
const SKILL_PARTS: Array<{ key: string; check: Check }> = [
  { key: 'paths', check: folders },
  { key: 'style', check: look },
  { key: 'phrases', check: words },
  { key: 'guidance', check: rules },
];

// Know-how, data only (no code): folders of skills, how agents look, the working words, the rules of how to pick the work. At least one part.
registerKind({
  id: 'skills', group: 'skills',
  label: 'Skill packs', glyph: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  activate: record,
  validate(raw, { id, source }) {
    if (raw.main !== undefined) return [`\`${id}\`: a skills mod is data only; it cannot have code (\`main\`).`];
    const has = SKILL_PARTS.filter((p) => raw[p.key] !== undefined);
    if (has.length === 0) return [`\`${id}\`: a skills mod needs at least one of ${SKILL_PARTS.map((p) => `\`${p.key}\``).join(', ')}.`];
    return has.flatMap((p) => p.check(raw, id, source === 'bundled')).slice(0, MAX_PROBLEMS);
  },
});
