import { registerKind } from './registry.js';
import { record, codeProblems, toolProblems, isObj } from './shared.js';

// W32: a tool mod adds agent tools. Each name is in `provides.tools`; the code registers it with `api.registerTool`. A name never covers a tool the loop or Reins already has.
registerKind({
  id: 'tool', group: 'tools',
  label: 'Agent tools', glyph: 'M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z',
  activate: record,
  trustLines: (m) => {
    const list = (k: 'tools' | 'routes' | 'hooks') => ((isObj(m.provides) && Array.isArray(m.provides[k]) ? m.provides[k] : []) as unknown[]).map(String);
    return [
      ...(list('tools').length ? [`It adds the agent tools: ${list('tools').join(', ')}.`] : []),
      ...(list('routes').length ? [`It answers the app at: ${list('routes').map((r) => `/api/${r}`).join(', ')}.`] : []),
      ...(list('hooks').length ? ['It checks tool calls before they run.'] : []),
    ];
  },
  validate: (raw, { id }) => [...codeProblems(raw, id), ...toolProblems(raw, id, ['tools', 'routes', 'hooks'])],
});
