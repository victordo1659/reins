import { registerKind } from './registry.js';
import { record, codeProblems } from './shared.js';

registerKind({ id: 'memory', group: 'reins', label: 'Memory programs', glyph: 'M12 4a5 5 0 0 0-5 5c0 2 1 3 1 5h8c0-2 1-3 1-5a5 5 0 0 0-5-5zM9 18h6M10 21h4', validate: (raw, { id }) => codeProblems(raw, id), activate: record, trustLines: () => ['It will see the text of every reply Reins sends.'] });
