import { styleProblems } from '../agents.js';
import { registerKind } from './registry.js';
import { record, isObj, MAX_PROBLEMS, plain, NAME, oneLine, dataOnly, sourcePaths } from './shared.js';

// How agents are named and drawn. Data only (no code): the style sits in the manifest; the registry holds the mod, activeStyle picks one.
registerKind({
  id: 'agent-style', group: 'skills',
  label: 'Agent looks', glyph: 'M16 9a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4.5 20a7.5 7.5 0 0 1 15 0',
  validate: (raw, { id }) => (raw.main !== undefined ? [`\`${id}\`: an agent-style mod is data only; it cannot have code (\`main\`).`] : styleProblems(raw.style).map((p) => `\`${id}\`: ${p}`)),
  activate: record,
});

// W13: the words that tell an agent how to pick the work. Data only: the rules are the .md files of the mod folder (read, and cut to 8 KB, by `guidanceOf`).
registerKind({
  id: 'guidance', group: 'skills',
  label: 'How the agent picks the work', glyph: 'M5 4h11l3 3v13H5zM9 10h6M9 14h6',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a guidance');
    // `protocol` names the protocol the words are for; none means every protocol. `part` names a separate set of words (the work rules).
    if (raw.protocol !== undefined && !oneLine(raw.protocol, 100)) out.push(`\`${id}\`: \`protocol\` must be one line of 1 to 100 characters.`);
    if (raw.part !== undefined && !oneLine(raw.part, 40)) out.push(`\`${id}\`: \`part\` must be one line of 1 to 40 characters.`);
    return out;
  },
});

// Where skills are read from: `read` true means the agent reads them, false means they are only offered on Browse. A relative path is in the
// project; `~/...` is under the home folder, with `dirEnv` naming a variable that moves the folder (the login path form).
registerKind({
  id: 'skill-source', group: 'skills',
  label: 'Skill folders', glyph: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  activate: record,
  validate(raw, { id, source }) {
    const out = dataOnly(raw, id, 'a skill-folder');
    if (typeof raw.read !== 'boolean') out.push(`\`${id}\`: \`read\` must be true or false.`);
    return sourcePaths(raw, id, out, 'folder', '.agents/skills', '~/.claude/skills', source === 'bundled');
  },
});

// W33: the words the working line shows, by state. Data only (spec D8).
registerKind({
  id: 'vibe', group: 'skills',
  label: 'Working words', glyph: 'M4 12h3l2-6 4 12 2-6h5',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a vibe');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const ph = raw.phrases;
    if (!isObj(ph) || Object.keys(ph).length === 0) bad('`phrases` must be an object of state names, each a list of words.');
    else for (const [state, list] of Object.entries(ph)) {
      if (!NAME.test(state)) bad(`\`phrases\` has the state "${plain(state)}", which is not a plain name.`);
      else if (!Array.isArray(list) || list.length < 1 || list.length > 30 || !list.every((w) => oneLine(w, 80))) bad(`\`phrases.${state}\` must be a list of 1 to 30 one-line phrases of at most 80 characters.`);
    }
    if (raw.everyMs !== undefined && !(typeof raw.everyMs === 'number' && Number.isFinite(raw.everyMs) && raw.everyMs >= 1000 && raw.everyMs <= 60000)) bad('`everyMs` must be a number from 1000 to 60000.');
    return out;
  },
});
