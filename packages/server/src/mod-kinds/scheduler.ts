import { registerKind } from './registry.js';
import { record, codeProblems, toolProblems } from './shared.js';

// W32: the one scheduler in force (`activeScheduler`). Code. It may bring tools (`provides.tools`, as a tool mod does).
registerKind({
  id: 'scheduler', group: 'reins',
  label: 'Schedulers', glyph: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  activate: record,
  trustLines: () => ['It starts chats on its own and sees what they answer.'],
  validate: (raw, { id }) => [...codeProblems(raw, id), ...(raw.provides === undefined ? [] : toolProblems(raw, id))],
});
