// W3 B2a: a memory backend for tests. It reads its fields at each call, so a test may change them between calls.
import type { HostConfig, MemoryAction, MemoryBackend, MemoryCan, MemoryFactory, MemoryHealth, MemoryItem, MemoryWrite } from '../src/mods/types.js';

export interface FakeMemory {
  factory: MemoryFactory;
  calls: Array<{ fn: string; args: unknown[] }>;
  /** Own and not own; recall returns the own ones, list all. */
  items: MemoryItem[];
  /** Returned by start and health; default ready, can = every MemoryCan, kinds ['alpha', 'beta'], statuses ['active', 'archived']. */
  health: MemoryHealth;
  packText: string;
  /** Members that never settle (their signal is ignored); a test may delete a name later. */
  hang: Set<string>;
  /** fn -> ms the call takes before it answers (a cold start). */
  slow: Map<string, number>;
  /** Members that throw these words. */
  throws: Map<string, string>;
  writes: MemoryWrite[];
  /** The id each key last wrote; a second write with the key answers it as replaced. */
  keyed: Map<string, string>;
  writeResult: { id: string; kind: string; duplicate?: true; replaced?: string } | { skipped: string };
  actions: MemoryAction[];
  hostConfig?: HostConfig;
  /** The text `callTool` answers. */
  toolAnswer: string;
  /** The store key `health` serves for a folder; undefined serves none. Default: 'fake-store'. `start` never serves it. */
  store?: (cwd: string) => string | undefined;
  /** The folder `health` says the next start would create (never `start`); undefined: none. */
  creates?: string;
  /** The answer of `toolText`; undefined answers none. */
  toolText?: (server: string, name: string) => string | undefined;
}

const ALL: MemoryCan[] = ['pack', 'recall', 'write', 'edit', 'hide', 'feedback', 'history', 'note'];
const OTHER_STORE = "This note is in another store; Reins edits only this project's notes.";

export function fakeMemory(o: Partial<Omit<FakeMemory, 'factory' | 'calls'>> = {}): FakeMemory {
  const f: FakeMemory = {
    calls: [],
    items: [],
    health: { state: 'ready', can: [...ALL], kinds: ['alpha', 'beta'], statuses: ['active', 'archived'] },
    packText: '- [alpha] Standing one: first standing note',
    hang: new Set(),
    slow: new Map(),
    throws: new Map(),
    writes: [],
    keyed: new Map(),
    writeResult: { id: 'n_1', kind: 'alpha' },
    actions: [{ id: 'check', label: 'Check' }],
    store: () => 'fake-store',
    toolAnswer: 'tool answer',
    ...o,
    factory: () => backend,
  };
  // Records the call, then hangs, throws or answers.
  const call = async <T>(fn: string, args: unknown[], answer: () => T): Promise<T> => {
    f.calls.push({ fn, args });
    if (f.hang.has(fn)) return new Promise<T>(() => undefined);
    const slow = f.slow.get(fn);
    if (slow) await new Promise<void>((r) => { setTimeout(r, slow); });
    const words = f.throws.get(fn);
    if (words !== undefined) throw new Error(words);
    return answer();
  };
  const own = (id: string) => {
    const it = f.items.find((i) => i.id === id);
    if (it && !it.own) throw new Error(OTHER_STORE);
  };
  const backend: ReturnType<MemoryFactory> = {
    id: 'fake-memory',
    label: 'Fake memory',
    settings: [
      { key: 'mode', label: 'Mode', type: 'choice', choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], default: 'a' },
      { key: 'extra', label: 'Extra', type: 'boolean', default: false, words: 'Costs nothing.' },
      { key: 'program', label: 'Program', type: 'path', default: '' },
    ],
    check(key, value) { f.calls.push({ fn: 'check', args: [key, value] }); return undefined; },
    configure(values, limits) { f.calls.push({ fn: 'configure', args: [values, limits] }); },
    start: (scope, signal) => call('start', [scope, signal], () => f.health),
    health: (scope) => call('health', [scope], () => { const key = f.store?.(scope.cwd); return { ...f.health, ...(key ? { store: key } : {}), ...(f.creates ? { creates: f.creates } : {}) }; }),
    stopUnused: (cwds) => call('stopUnused', [cwds], () => undefined),
    stopAll: () => call('stopAll', [], () => undefined),
    pack: (scope, q, signal) => call('pack', [scope, q, signal], () => ({ text: f.packText, tokens: Math.ceil(f.packText.length / 4), titles: [] as string[] })),
    recall: (scope, q, signal) => call('recall', [scope, q, signal], () => f.items.filter((i) => i.own && !i.hidden).slice(0, q.limit)),
    list: (scope, q) => call('list', [scope, q], () => f.items.filter((i) => (q.hidden || !i.hidden) && (q.byReins === undefined || !!i.byReins === q.byReins)).slice(0, q.limit)),
    get: (scope, id) => call('get', [scope, id], () => f.items.find((i) => i.id === id)),
    write: (scope, w) => call('write', [scope, w], () => {
      f.writes.push(w);
      const earlier = w.key ? f.keyed.get(w.key) : undefined;
      if (w.key && 'id' in f.writeResult) f.keyed.set(w.key, f.writeResult.id);
      return earlier ? { ...f.writeResult, replaced: earlier } : f.writeResult;
    }),
    edit: (scope, id, patch) => call('edit', [scope, id, patch], () => { own(id); }),
    hide: (scope, id, hidden) => call('hide', [scope, id, hidden], () => { own(id); f.items = f.items.map((i) => (i.id === id ? { ...i, hidden } : i)); }),
    feedback: (scope, id, fb) => call('feedback', [scope, id, fb], () => undefined),
    toolText: (server, name) => f.toolText?.(server, name),
    writeTools: ['fake_write', 'mcp__fake__fake_write'],
    settingsLines: (scope) => call('settingsLines', [scope], () => [{ text: 'Fake memory 1.0' }]),
    actions: () => f.actions,
    act: (id, scope) => call('act', [id, scope], (): Awaited<ReturnType<MemoryBackend['act']>> => {
      if (id === 'check') return { words: 'All good.', lines: ['line one'] };
      if (id === 'swap') return { words: 'Swapped.', settings: { mode: 'b' } };
      if (id === 'bad') return { words: 'Bad.', settings: { mode: 'zzz' } };
      return { words: `${f.actions.find((a) => a.id === id)?.label ?? id} done.`, ...(id === 'bundled' ? { settings: { program: '' } } : {}) };
    }),
    doctor: () => call('doctor', [], () => ['fake memory ok']),
    hostConfig: (host, scope) => call('hostConfig', [host, scope], () => f.hostConfig),
    callTool: (scope, name, input, signal) => call('callTool', [scope, name, input, signal], () => f.toolAnswer),
  };
  return f;
}
