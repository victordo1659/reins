import { SKILL_NAME } from '../skills.js';
import { registerKind } from './registry.js';
import { record, isObj, MAX_PROBLEMS, show, plain, oneLine, dataOnly } from './shared.js';

// W23: the / commands of the chat box, and the folders skills are read from. Data only. A command names the session action it calls, or a view
// to open; which actions and views exist is checked where the list is built (palette.ts), so this checks the shape only.
const ACTION_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** Every string below holds no `{...}` other than `{arg}`. */
const argOnly = (v: unknown): boolean =>
  typeof v === 'string' ? !/[{}]/.test(v.replaceAll('{arg}', '')) : Array.isArray(v) ? v.every(argOnly) : isObj(v) ? Object.values(v).every(argOnly) : true;

registerKind({
  id: 'command', group: 'tools',
  label: 'Chat commands', glyph: 'M5 7l5 5-5 5M12 17h7',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a command');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const list = raw.commands;
    if (!Array.isArray(list) || list.length < 1 || list.length > 100) return [...out, `\`${id}\`: \`commands\` must be a list of 1 to 100 commands.`];
    let playbooks = 0;
    list.forEach((c, i) => {
      if (!isObj(c)) return bad(`command ${i + 1}: must be an object.`);
      const at = `command ${i + 1} (${typeof c.name === 'string' ? plain(c.name) : show(c.name)}):`;
      if (typeof c.name !== 'string' || !SKILL_NAME.test(c.name)) bad(`${at} \`name\` must be lowercase letters, digits and hyphens.`);
      if (!oneLine(c.line, 120)) bad(`${at} \`line\` must be one line of 1 to 120 characters.`);
      for (const k of ['category', 'arg'] as const) if (c[k] !== undefined && !oneLine(c[k], 40)) bad(`${at} \`${k}\` must be one line of 1 to 40 characters.`);
      if (c.argRequired !== undefined && typeof c.argRequired !== 'boolean') bad(`${at} \`argRequired\` must be true or false.`);
      if (c.playbook !== undefined && typeof c.playbook !== 'boolean') bad(`${at} the playbook flag must be true or false.`);
      if ((c.call === undefined) === (c.open === undefined)) bad(`${at} give exactly one of \`call\` and \`open\`.`);
      if (c.call !== undefined) {
        const call = c.call;
        if (!isObj(call) || typeof call.action !== 'string' || !ACTION_NAME.test(call.action)) bad(`${at} \`call.action\` must be an action name.`);
        else if (call.body !== undefined && !isObj(call.body)) bad(`${at} \`call.body\` must be an object.`);
        else if (!argOnly(call.body)) bad(`${at} \`call.body\` strings may hold {arg} only.`);
      }
      if (c.open !== undefined && !oneLine(c.open, 40)) bad(`${at} \`open\` must be the name of a view.`);
      if (c.playbook === true) {
        playbooks++;
        if (c.arg === undefined) bad(`${at} a \`playbook\` command needs an \`arg\`.`);
      }
    });
    if (playbooks > 1) bad('only one command can carry the playbook flag.');
    return out;
  },
});
