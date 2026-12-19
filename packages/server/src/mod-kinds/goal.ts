import { hasHiddenChars } from '@reins/core';
import { registerKind } from './registry.js';
import { record, MAX_PROBLEMS, plain, dataOnly, badHole } from './shared.js';

// W34: the judge's words for /goal (spec D5). Data only; each text may hold only these holes.
const GOAL_TEXTS = ['judge', 'user', 'continue'];
const GOAL_HOLES = ['goal', 'reply', 'calls', 'facts', 'missing'];
registerKind({
  id: 'goal', group: 'playbooks',
  label: 'Goal words', glyph: 'M12 3v18M12 5l7 3-7 3M5 21h14',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a goal');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    for (const k of GOAL_TEXTS) {
      const t = raw[k];
      if (typeof t !== 'string' || t.trim() === '' || t.length > 4000) bad(`\`${k}\` must be text of 1 to 4,000 characters.`);
      else if (hasHiddenChars(t.replaceAll('\n', ''))) bad(`\`${k}\` holds a control, direction-changing or zero-width character; only a line break is allowed.`);
      else {
        const hole = badHole(t, GOAL_HOLES);
        if (hole !== undefined) bad(`\`${k}\` holds {${plain(hole)}}; only ${GOAL_HOLES.map((h) => `{${h}}`).join(', ')} are filled.`);
      }
    }
    return out;
  },
});
