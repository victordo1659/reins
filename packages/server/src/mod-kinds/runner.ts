import { registerKind } from './registry.js';
import { record, codeProblems } from './shared.js';

registerKind({
  id: 'runner', group: 'reins',
  label: 'Test runners', glyph: 'M7 5v14l11-7z',
  validate: (raw, { id }) => codeProblems(raw, id),
  activate: record,
});
