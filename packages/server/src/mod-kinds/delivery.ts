import type { Problem } from '../mods/types.js';
import { registerKind } from './registry.js';
import { record, oneLine, dataOnly, badHole } from './shared.js';

// W32: where a finished scheduled run goes (spec D5). Data (`via` "app" or "file", with its fields) or code (`main`, which calls `api.registerDelivery`;
// its `via` is the mod's own id, so `deliver: ["<id>:<target>"]` reaches it).
const VIA = ['app', 'file'];
const FILE_HOLES = ['home', 'job', 'time'];

registerKind({
  id: 'delivery', group: 'tools',
  label: 'Deliveries', glyph: 'M4 6h16v12H4zM4 7l8 6 8-6',
  activate: record,
  trustLines: () => ['It receives the answer of each scheduled run, which may hold anything the run read.'],
  validate(raw, { id }) {
    const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
    if (raw.main !== undefined) {
      return raw.via !== undefined ? bad('a delivery is data (`via`) or code (`main`), not both.') : [];
    }
    const out = dataOnly(raw, id, 'a data delivery');
    if (!VIA.includes(raw.via as string)) return [...out, ...bad(`\`via\` must be one of ${VIA.join(', ')}, or the mod needs code (\`main\`).`)];
    if (raw.via === 'app') return out;
    const p = raw.path;
    if (!oneLine(p, 300)) return [...out, ...bad('`path` must be one line of 1 to 300 characters, such as "{home}/cron/output/{job}/{time}.md".')];
    const hole = badHole(p, FILE_HOLES);
    if (hole !== undefined) return [...out, ...bad(`\`path\` holds {${hole}}; only {home}, {job} and {time} are filled.`)];
    if (p.split(/[\\/]/).includes('..')) return [...out, ...bad('`path` must not hold `..`.')];
    return out;
  },
});
