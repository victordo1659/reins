import { registerKind } from './registry.js';
import { record, codeProblems, toolProblems, isObj, MAX_PROBLEMS, ENV_NAME } from './shared.js';

// W36, widened by W39: a channel mod reads and drives the chats from another service and may offer agent tools.
registerKind({
  id: 'channel', group: 'tools',
  label: 'Chat channels', glyph: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
  activate: record,
  trustLines: () => ['It can read and drive every Reins chat: it takes messages and commands for them from another service and sends their rows back.'],
  validate(raw, { id }) {
    const out = [...codeProblems(raw, id)];
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    if (raw.provides !== undefined) out.push(...toolProblems(raw, id));
    if (raw.keys !== undefined) {
      if (!Array.isArray(raw.keys) || raw.keys.length < 1 || raw.keys.length > 4) bad('`keys` must be a list of 1 to 4 entries.');
      else {
        const seen: string[] = [];
        raw.keys.forEach((k, i) => {
          if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`key ${i + 1}: \`env\` must be a variable name.`);
          else if (seen.includes(k.env)) bad(`key ${i + 1}: \`env\` ${k.env} is listed twice.`);
          else seen.push(k.env);
        });
      }
    }
    return out;
  },
});
