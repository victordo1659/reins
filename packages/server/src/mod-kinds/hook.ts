import { registerKind } from './registry.js';
import { record, isObj, MAX_PROBLEMS, oneLine, dataOnly, MAX_COMMAND, MAX_LISTED, secondsProblem } from './shared.js';

/** The events a hook can name: Claude Code's, so its hook scripts read the same payload. */
export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'SessionStart'] as const;

registerKind({
  id: 'hook', group: 'tools',
  label: 'Hooks', glyph: 'M7 4v6a5 5 0 0 0 10 0V4M7 4H5M17 4h2M12 15v5',
  runs: true,
  activate: record,
  trustLines: (m) => (Array.isArray(m.hooks) ? m.hooks.flatMap((h) => (isObj(h) ? [`${String(h.event)}${typeof h.matcher === 'string' && h.matcher !== '' && h.matcher !== '*' ? ` (${h.matcher})` : ''}: ${String(h.command)}`] : [])) : []),
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a hook');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const list = raw.hooks;
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_LISTED) return [...out, `\`${id}\`: \`hooks\` must be a list of 1 to ${MAX_LISTED} hooks.`];
    list.forEach((h, i) => {
      const at = `hook ${i + 1}:`;
      if (!isObj(h)) return bad(`${at} must be an object.`);
      if (!(HOOK_EVENTS as readonly unknown[]).includes(h.event)) bad(`${at} \`event\` must be one of ${HOOK_EVENTS.join(', ')}.`);
      if (h.matcher !== undefined) {
        try {
          if (typeof h.matcher !== 'string' || h.matcher.length > 200) throw new Error('not text');
          if (h.matcher !== '*') new RegExp(h.matcher); // `*` alone means every tool, as in Claude Code
        } catch {
          bad(`${at} \`matcher\` is not a valid regular expression.`);
        }
      }
      if (!oneLine(h.command, MAX_COMMAND)) bad(`${at} \`command\` must be one line of 1 to ${MAX_COMMAND} characters.`);
      if (secondsProblem(h.timeout)) bad(`${at} \`timeout\` must be a number of seconds above 0.`);
    });
    return out;
  },
});
