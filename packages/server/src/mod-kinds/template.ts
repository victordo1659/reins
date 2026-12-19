import { registerKind } from './registry.js';
import { record, oneLine, triggersProblem, dataOnly } from './shared.js';

const TEMPLATE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.reins\.md$/;

registerKind({
  id: 'template', group: 'playbooks',
  label: 'Playbook templates', glyph: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h8M8 12h8M8 16h5',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a template');
    const bad = (msg: string) => out.push(`\`${id}\`: ${msg}`);
    if (typeof raw.file !== 'string' || !TEMPLATE_FILE.test(raw.file)) bad('`file` must be the name of a .reins.md file inside the mod folder.');
    if (!oneLine(raw.label, 100)) bad('`label` must be one line of 1 to 100 characters.');
    if (!oneLine(raw.description, 300)) bad('`description` must be one line of 1 to 300 characters.');
    if (raw.needs !== undefined && raw.needs !== 'check') bad('`needs` can only be "check".');
    const tp = triggersProblem(raw.triggers);
    if (tp) bad(tp);
    return out;
  },
});
