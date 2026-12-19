import { dataBlock, hasHiddenChars, turnNames, viewShapeProblem } from '@reins/core';
import type { LoadedMod, ModHost, Problem, Provides } from '../mods/types.js';
import { registerKind } from './registry.js';
import { record, codeProblems, isObj, plain, NAME, MAX_VIEW, providesProblems, strings, MAX_WORDS, entryKeys, namedViewProblems, words, recordWith } from './shared.js';

const MAX_VIEW_LIST = 50;

/** The view of a block: an object whose `kind` the mod provides, with `fields` and `line`, small, and no shown text with a hidden character. */
function viewProblems(raw: Record<string, unknown>, id: string, builtin = false): Problem[] {
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  const v = raw.view;
  if (!isObj(v)) return bad('`view` must be an object.');
  if (JSON.stringify(v).length > MAX_VIEW) return bad(`\`view\` is larger than ${MAX_VIEW / 1024} KB.`);
  const kinds = (raw.provides as { steps?: string[] }).steps ?? [];
  if (typeof v.kind !== 'string' || !kinds.includes(v.kind)) return bad('`view.kind` must be one of `provides.steps`.');
  if (!Array.isArray(v.fields) || !Array.isArray(v.line)) return bad('`view` needs `fields` and `line`.');
  if (v.fields.length > MAX_VIEW_LIST || v.line.length > MAX_VIEW_LIST) return bad(`\`view.fields\` and \`view.line\` hold at most ${MAX_VIEW_LIST} entries.`);
  if (v.fresh !== undefined && !isObj(v.fresh)) return bad('`view.fresh` must be an object.');
  if (v.order !== undefined && (typeof v.order !== 'number' || !Number.isFinite(v.order))) return bad('`view.order` must be a number.');
  if (strings(v).some(hasHiddenChars)) return bad('a text in `view` holds a control, line-break or direction-changing character (a zero-width one too).');
  // The whole shape, the same check the app runs on what it is served (core's viewShape.ts).
  const p = raw.provides as Provides;
  const why = viewShapeProblem(v, { mod: { attrs: p.attrs ?? [], events: p.events ?? [], ...(builtin ? { pack: true as const } : {}) } });
  return why === undefined ? [] : bad(why);
}

/** The block's view, from the manifest, recorded under its kind. Nothing is run to get it. */
const recordView = (mod: LoadedMod, host: ModHost) => {
  const view = (mod.manifest as { view: { kind: string } }).view;
  return host.registry.register('block-view', view.kind, view);
};

/** The panel words of a card: `{ section, add }`. */
const cardEntry = (_name: string, e: Record<string, unknown>): string | undefined => {
  const extra = entryKeys(e, ['section', 'add']);
  if (extra !== undefined) return `has \`${plain(extra)}\`, which is not part of a card's view (section, add).`;
  return words(e.section, MAX_WORDS) && words(e.add, MAX_WORDS) ? undefined : `needs a \`section\` and an \`add\` text of at most ${MAX_WORDS} characters.`;
};

/** A card mod brings cards (`provides.cards`, card words in `view`); anything else is a step mod. */
const isCards = (raw: Record<string, unknown>) => typeof raw.provides === 'object' && raw.provides !== null && 'cards' in raw.provides;

function cardProblems(raw: Record<string, unknown>, id: string, replaces: boolean): Problem[] {
  const out = [...codeProblems(raw, id), ...providesProblems(raw, id, ['cards'], 'cards', false, replaces)];
  return out.length ? out : namedViewProblems(raw, id, 'cards', cardEntry);
}

const BLOCK_KEYS = ['steps', 'ops', 'attrs', 'events', 'cards'];
const MAX_TURN = 4 * 1024; // bytes
const MAX_STATUS = 200;

/** A block is code (`main`) or a data block (`turn`, no code): one of the two, never both. */
function shapeProblems(raw: Record<string, unknown>, id: string): Problem[] {
  if (raw.main !== undefined && raw.turn !== undefined) return [`\`${id}\`: a step has code (\`main\`) or a \`turn\`, not both.`];
  if (raw.main === undefined && raw.turn === undefined) return [`\`${id}\`: a step mod needs code (\`main\`). A step with no code needs a \`turn\` instead.`];
  return [];
}

/**
 * A data block has no code, so no `ops`; it adds one kind; its `turn` names only attributes it lists; and nothing in its manifest sets its policy:
 * that is the step's (`policyOf`). A line break is allowed in the prompt, since a template is several lines; no other hidden character is.
 */
function dataProblems(raw: Record<string, unknown>, id: string): Problem[] {
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  const out = providesProblems(raw, id, BLOCK_KEYS, 'steps');
  if (out.length) return out;
  const p = raw.provides as Provides;
  if (p.steps!.length !== 1) return bad('a data block adds one kind: `provides.steps` lists exactly one.');
  if (p.ops?.length) return bad('a data block has no code, so it adds no ops: `provides.ops` must be empty.');
  const set = ['policy', 'mode', 'allowShell', 'tools'].filter((k) => raw[k] !== undefined);
  if (set.length) return bad(`a data block cannot set ${set.map((k) => `\`${k}\``).join(', ')}: its policy is the step's (\`mode: read-only\` in the playbook), never the manifest.`);
  const turn = raw.turn;
  if (typeof turn !== 'string') return bad('`turn` must be text.');
  if (Buffer.byteLength(turn) > MAX_TURN) return bad('`turn` is larger than 4 KB.');
  if (hasHiddenChars(turn.replaceAll('\n', ''))) return bad('`turn` holds a control, direction-changing or zero-width character; only a line break is allowed.');
  const attrs = p.attrs ?? [];
  const named = turnNames(turn).find((n) => !attrs.includes(n));
  if (named !== undefined) return bad(`\`turn\` names {${plain(named)}}, which is not in \`provides.attrs\`.`);
  const status = raw.statusLine;
  if (status !== undefined && (typeof status !== 'string' || status.length > MAX_STATUS || hasHiddenChars(status))) {
    return bad(`\`statusLine\` must be one line of at most ${MAX_STATUS} characters, with no hidden character.`);
  }
  return [];
}

/**
 * Two optional facts a block says about itself for the people who import or share it: `tracks` (its ops may start tracks: several sessions at once, spending
 * USD; the import summary says so) and `reads` (a block that reads files from a folder of this computer, `{ noun, folder, name }`: the share file does not
 * carry them, and says so by `noun`, naming the file by the step's `name` fields).
 */
function shareProblems(raw: Record<string, unknown>, id: string): Problem[] {
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  if (raw.tracks !== undefined && typeof raw.tracks !== 'boolean') return bad('`tracks` must be true or false.');
  // W34: the role a step of this block uses when it names none (a role id; the models are the user's, in Settings > Roles).
  if (raw.defaultRole !== undefined && !(typeof raw.defaultRole === 'string' && /^[a-z0-9-]{1,30}$/.test(raw.defaultRole))) return bad('`defaultRole` must be a role id: 1 to 30 characters, a to z, 0 to 9 and dash.');
  const r = raw.reads;
  if (r === undefined) return [];
  const name = (v: unknown) => typeof v === 'string' && NAME.test(v);
  if (!isObj(r) || entryKeys(r, ['noun', 'folder', 'name']) !== undefined || !name(r.noun) || !name(r.folder) || !Array.isArray(r.name) || r.name.length < 1 || r.name.length > 4 || !r.name.every(name)) {
    return bad('`reads` must be { "noun": a name, "folder": a name, "name": a list of 1 to 4 field names }.');
  }
  return [];
}

registerKind({
  id: 'step', group: 'playbooks',
  label: 'Playbook steps', glyph: 'M5.5 4h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 4 9.5v-4A1.5 1.5 0 0 1 5.5 4zM14.5 13h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5zM11 7.5h3.5a2 2 0 0 1 2 2V13',
  after: ['test'],
  rank: (raw) => (isCards(raw) ? 0 : 1),
  startOnly: true,
  validate(raw, { id, builtin, registry }) {
    const p = raw.provides;
    if (typeof p === 'object' && p !== null && 'cards' in p && 'steps' in p) return [`\`${id}\`: a step mod brings steps (\`provides.steps\`) or cards (\`provides.cards\`), not both.`];
    if (isCards(raw)) return cardProblems(raw, id, registry.get('step', id) !== undefined);
    const shape = shapeProblems(raw, id);
    if (shape.length) return shape;
    const out = [...(raw.turn === undefined ? providesProblems(raw, id, BLOCK_KEYS, 'steps', builtin) : dataProblems(raw, id)), ...shareProblems(raw, id)];
    return out.length ? out : viewProblems(raw, id, builtin);
  },
  // The view is known before the code runs and before trust, so the server can show it and the import summary can list it.
  preview: (mod, host) => (isCards(mod.manifest as Record<string, unknown>) ? undefined : recordView(mod, host)),
  // A data block has no code: its node is built from the manifest here, and registered through the api a code mod's activate gets (so it is checked and guarded the same way).
  data(raw) {
    const p = raw.provides as Provides;
    const node = dataBlock({ kind: p.steps![0]!, attrs: p.attrs ?? [], turn: raw.turn as string, statusLine: raw.statusLine as string | undefined });
    return (api) => { api.registerBlock(node); };
  },
  activate(mod, host) {
    if (isCards(mod.manifest as Record<string, unknown>)) return recordWith('card-view')(mod, host);
    const undoMod = record(mod, host);
    let undoView: () => void;
    try {
      undoView = recordView(mod, host);
    } catch (e) {
      undoMod();
      throw e;
    }
    return () => { undoView(); undoMod(); };
  },
});
