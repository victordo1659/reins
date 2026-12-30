import type { CatalogModel } from './catalog.js';
import type { JobSettings, Limit } from './job-limits.js';
import { cutsOf, inCut, liveRows } from './live-rows.js';
import type { LogRow, Store } from './store.js';

/** What a price lookup needs of a provider: its measured table (USD per million tokens) and its cache-write multiple. */
export interface PriceTable {
  prices: Record<string, { input: number; cacheWrite?: number }>;
  cacheWritePerInput?: number;
  /** The provider's default price for a model with no row of its own (local servers declare 0/0). */
  price?: { input: number; output?: number };
}

const isLimit = (v: unknown): v is Limit => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const { pct, min, max } = o;
  return Object.keys(o).length === 3 && [pct, min, max].every((n) => typeof n === 'number' && Number.isFinite(n))
    && (pct as number) >= 0 && (pct as number) <= 100 && (min as number) >= 0 && (min as number) <= (max as number);
};
const isSlots = (v: unknown) => isLimit(v) && Number.isInteger(v.min) && Number.isInteger(v.max) && v.min >= 1;
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10;
const noControl = (s: string) => [...s].every((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127);
const isMoney = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
/** The two web tools W32 pinned by default; the one-time drop removes them from a saved list. */
export const WEB_PINS = ['tool:web_search', 'tool:web_fetch'] as const;
// ponytail: the estimate uses the provider file's measured price table, else catalog prices; both can go stale; a model with no price is refused.
export const SETTINGS = {
  switchApprovalTokens: { default: 200_000, valid: (v: unknown) => Number.isInteger(v) && (v as number) > 0 },
  switchApprovalUsd: { default: 0.5, valid: (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 },
  // W12: the most one chat spends before Reins asks. 0 is no limit. A chat's own `settings` row (an "allow more" answer, --cap) wins.
  chatCapUsd: { default: 0, valid: (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 },
  // How far the model catalog may fill up a provider's list. A model the provider itself lists is never cut (models.ts).
  pickerLimit: { default: 8, valid: (v: unknown) => Number.isInteger(v) && (v as number) > 0 },
  // The fraction of the window at which a reply is preceded by a compression. 1 is off: at 100 % the window is already full.
  autoCompressAt: { default: 0.9, valid: (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1 },
  // Tokens of history over which, before a model call, the bodies of old tool results are cleared (to about 55 % of this; the newest 30k of results stay).
  // The smaller of this and 75 % of the model's window (from the provider manifest) is used.
  // 150k: a 200k window is the common one, and a long coding agent's runs peak near 160k. One big cut leaves ~80k, so the cache breaks once per ~70k of growth. 0 is off.
  clearResultsAt: { default: 150_000, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  // The shell tool refuses a command that writes file content itself (a heredoc into a file, sed -i) and names Write or Edit. false: no check.
  shellWriteGuard: { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // Windows: the shell the agent gets, Windows PowerShell or the bash of Git for Windows. A chat keeps the one it first opened with; no effect on other systems.
  'shell.windows': { default: 'powershell' as 'powershell' | 'bash', valid: (v: unknown) => v === 'powershell' || v === 'bash' },
  // A subagent's tool request: a card on the parent run (ask), or refused with a note and a hook row (deny, Hermes's default).
  // The provider a new session uses when the request names none. '' = the provider whose manifest says `default`, else the first installed.
  defaultProvider: { default: '', valid: (v: unknown) => typeof v === 'string' },
  // Most model calls one reply of the API agent loop may make (after Hermes's iteration budget). Whole number, 1 or more.
  maxCallsPerTurn: { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },   // 0: no limit unless the user sets one
  // W15: names of CLI tools a protocol turns off by default (its mod's cli.json) that the user turns back on.
  subagentApprovals: { default: 'ask' as 'ask' | 'deny', valid: (v: unknown) => v === 'ask' || v === 'deny' },
  // W31 T6: after a turn, a background agent reviews the chat for skills (every `reviewEvery` tool calls) and memory (every 10 user turns). `reviewModel`: '' is the chat's model, else `provider:model`.
  review: { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  reviewEvery: { default: 50, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1 },
  reviewModel: { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 400 },
  // W52 (owner 2026-12-21): on, the 6 installed items that best fit a message go in a note before it, ranked over the list taken at open (no disk read on a message).
  'suggest.onMessage': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // W40: learning from the owner's corrections. A day is since local midnight: lessons saved, passes started, known spend (USD).
  'learn.on': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // 0 is no limit (the owner's rule: no caps unless the user sets one).
  'learn.dayMax': { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'learn.dayPasses': { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'learn.dayUsd': { default: 0, valid: isMoney },
  // Job queue limits (spec 4.2): each is clamp(pct of the machine, min, max). Cores for the CPU and slot limits, GB for ramFree.
  'jobs.ceiling': { default: { pct: 50, min: 2, max: 16 }, valid: isSlots },
  'jobs.cpuFree': { default: { pct: 10, min: 1, max: 4 }, valid: isLimit },
  'jobs.ramFree': { default: { pct: 10, min: 1, max: 8 }, valid: isLimit },
  'jobs.limited': { default: { pct: 10, min: 1, max: 2 }, valid: isSlots },
  // Most tasks of one group that run at once. Names are whatever the maker of a job calls its group.
  'jobs.groups': {
    default: {} as Record<string, number>,
    valid: (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)
      && Object.entries(v).every(([k, n]) => k !== '' && Number.isInteger(n) && (n as number) >= 1),
  },
  // Fix turns a failed task gets, then new directions from the run's planner. Whole numbers 0 to 10; both 0 is off.
  // W34: null is no limit, the default; the loop then stops on a stall (`jobs.stall`).
  'jobs.fixTries': { default: null as number | null, valid: (v: unknown) => v === null || isCount(v) },
  'jobs.redirects': { default: null as number | null, valid: (v: unknown) => v === null || isCount(v) },
  // W34: the same normalized fix failure this many times in a row ends a task as stalled. 0 is off.
  'jobs.stall': { default: 3, valid: isCount },
  // W34 F2: most fix rounds one parallel copy gets before the main chat decides. 0 is no cap. `jobs.fixTries`, when set, wins.
  'parallel.fixRounds': { default: 3, valid: isCount },
  // W34 fallback: an ordered list of `provider:model` (a bare model is the chat's provider); empty is no fallback.
  'fallback.models': {
    default: [] as string[],
    valid: (v: unknown) => Array.isArray(v) && v.length <= 10 && v.every((s) => typeof s === 'string' && s.length >= 1 && s.length <= 200 && noControl(s)),
  },
  // Who answers a playbook's `llm says` and `reviewer approves` in a chat: a model, or the person. `you approve` is always the person.
  'playbook.conditions': { default: 'model', valid: (v: unknown) => v === 'model' || v === 'you' },
  // W34 goal: the judge's model ('' = the judge role, else the provider's small one), checks with no file change before a pause (0 = off), most rounds (0 = no cap).
  'goal.judgeModel': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 200 && noControl(v) },
  'goal.stall': { default: 3, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'goal.rounds': { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  // W34 roles: a role id to the model it uses. Empty is today's behaviour everywhere.
  'roles.map': {
    default: {} as Record<string, { provider: string; model: string; effort?: string }>,
    valid: (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 30 && Object.entries(v).every(([k, m]) => {
      if (!/^[a-z0-9-]{1,30}$/.test(k) || !m || typeof m !== 'object' || Array.isArray(m)) return false;
      const o = m as Record<string, unknown>;
      const text = (s: unknown, max: number) => typeof s === 'string' && s.length >= 1 && s.length <= max && noControl(s);
      return Object.keys(o).every((x) => x === 'provider' || x === 'model' || x === 'effort') && text(o.provider, 80) && text(o.model, 200) && (o.effort === undefined || text(o.effort, 40));
    }),
  },
  // Most times a run auto-answers a paused run with resume before it answers stop. Whole number 0 to 10.
  autoResumes: { default: 3, valid: isCount },
  // Largest file (bytes) the edit-range reader opens before an agent's edit; read through editCap, which clamps it.
  'edits.maxBytes': { default: 2_097_152, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1 },
  // Programs that, while running, lower the slots to jobs.limited. Empty is off: no limiting and no process list.
  'jobs.limitApps': {
    default: [] as string[],
    valid: (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s !== '' && s.length <= 400 && noControl(s)),
  },
  // Memory (W3): on by default; numbers are read through readMemory, which clamps.
  'memory.on': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  'memory.scope': { default: 'project' as const, valid: (v: unknown) => v === 'project' },
  'memory.alwaysTokens': { default: 1000, valid: Number.isInteger },
  'memory.turnTokens': { default: 0, valid: Number.isInteger },
  'memory.recallItems': { default: 5, valid: Number.isInteger },
  'memory.timeoutMs': { default: 10_000, valid: Number.isInteger },   // memory recall takes 0.5 to 2 s on Windows even when empty
  'memory.idleMinutes': { default: 30, valid: Number.isInteger },
  'memory.maxProjects': { default: 4, valid: Number.isInteger },
  'memory.storeRuns': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // Memory (W4): the tidy pass. Numbers are read through readMemory, which clamps.
  // W14: the budgets of the two memory files in tokens (0 = none) and whether a write that would pass one is refused. Read through readMemory.
  'memory.userTokens': { default: 2000, valid: Number.isInteger },
  'memory.projectTokens': { default: 3000, valid: Number.isInteger },
  'memory.hardCap': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  'memory.curator': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  'memory.staleDays': { default: 14, valid: Number.isInteger },
  'memory.hideDays': { default: 30, valid: Number.isInteger },
  'memory.notUseful': { default: 2, valid: Number.isInteger },
  'memory.tidyHours': { default: 24, valid: Number.isInteger },
  // Memory (W6): job notes and the chat store. Numbers are read through readMemory, which clamps.
  'memory.storeChats': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // false: a folder with no answer counts as yes (memory just works, and its store folder is made); true: ask first, as before.
  'memory.askFolder': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  // Restore points and the check after a job (W5). Numbers are read through readRestore, which clamps; check.timeoutMs is read as stored.
  'restore.on': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  'restore.keepDays': { default: 14, valid: Number.isInteger },
  'restore.maxFiles': { default: 20_000, valid: Number.isInteger },
  // A file over this many MB is not copied: Restore leaves it alone.
  'restore.maxFileMB': { default: 20, valid: Number.isInteger },
  'restore.waitMs': { default: 30_000, valid: Number.isInteger },
  'restore.skip': {
    default: ['node_modules/'] as string[],
    valid: (v: unknown) => Array.isArray(v) && v.length <= 200 && v.every((s) => typeof s === 'string' && s.length >= 1 && s.length <= 400 && noControl(s)),
  },
  // W27: items always loaded in a new chat, one `<kind>:<name>` per entry (read at open only).
  // W49: nothing is pinned by default; `loader.webPinsDropped` records that the two web pins W32 added were removed once from a saved list.
  'loader.pinned': {
    default: [] as string[],
    valid: (v: unknown) => Array.isArray(v) && v.length <= 20 && v.every((s) => typeof s === 'string' && s.length <= 200 && /^[^\s:]+:\S+$/.test(s) && noControl(s)),
  },
  'loader.webPinsDropped': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  // W32: one auto-approve for every chat, run and scheduled job (A1 wires the readers).
  autoApprove: { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  // W32: the desktop app starts hidden at login and keeps running in the tray when its window is closed.
  'desktop.tray': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  'start.atLogin': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  // W32 scheduler. 0 is none for each limit: no limit unless the user sets one.
  'cron.capUsd': { default: 0, valid: isMoney },
  'cron.dayUsd': { default: 0, valid: isMoney },
  'cron.maxMinutes': { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'cron.maxRunning': { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  // Each entry is `<delivery id>` or `<delivery id>:<target>`; the target is one line.
  'cron.deliver': {
    default: ['delivery-app', 'delivery-file'] as string[],
    valid: (v: unknown) => Array.isArray(v) && v.length <= 20 && v.every((s) => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,39}(:[^\r\n]{1,200})?$/.test(s) && noControl(s)),
  },
  // W32 fetch. `fetch.search` names the search mod to try first ('' is the default order).
  'fetch.search': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 40 && noControl(v) },
  'fetch.timeoutMs': { default: 30_000, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1000 && (v as number) <= 600_000 },
  'fetch.maxBytes': { default: 10_485_760, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1024 },
  'fetch.minChars': { default: 500, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'fetch.browser': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 400 && noControl(v) },
  // Hosts (or host:port) web_fetch may open though they are local or private, such as a dev server.
  'fetch.allowHosts': {
    default: [] as string[],
    valid: (v: unknown) => Array.isArray(v) && v.length <= 50 && v.every((s) => typeof s === 'string' && /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(:\d{1,5})?$/.test(s)),
  },
  'fetch.allowPrivate': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  // W33 fetch: the order of the search rows (ids first), the cheap reader's model (`provider:model` or a bare id; '' = the provider's small one), the digest of a long page.
  'fetch.searchOrder': { default: [] as string[], valid: (v: unknown) => Array.isArray(v) && v.length <= 40 && v.every((s) => typeof s === 'string' && s.length >= 1 && s.length <= 80 && noControl(s)) },
  // W35 media: row ids tried first, per-row hole values (`voice`, `voice.vi`, `model`...), the speech speed factor.
  'media.order': { default: [] as string[], valid: (v: unknown) => Array.isArray(v) && v.length <= 40 && v.every((s) => typeof s === 'string' && s.length >= 1 && s.length <= 80 && noControl(s)) },
  'media.rows': {
    default: {} as Record<string, Record<string, string>>,
    valid: (v: unknown) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
      const rows = Object.entries(v);
      return rows.length <= 50 && rows.every(([id, vals]) => id.length >= 1 && id.length <= 80 && noControl(id) && typeof vals === 'object' && vals !== null && !Array.isArray(vals)
        && Object.entries(vals).every(([k, x]) => /^[A-Za-z][A-Za-z0-9.]{0,39}$/.test(k) && typeof x === 'string' && x.length >= 1 && x.length <= 400 && noControl(x)));
    },
  },
  'discord.statusReactions': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  'discord.showReasoning': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  'media.speed': { default: 1, valid: (v: unknown) => typeof v === 'number' && v >= 0.25 && v <= 4 },
  'fetch.askModel': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 200 && noControl(v) },
  'fetch.digest': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // W33 background work: a finished item wakes its chat; 0 minutes = no limit on a background command.
  'bg.wake': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // W49 T9: a model or tool call with no output shows "No output for N s" after showSecs; after stopSecs it is stopped and the agent is told. 0 = never stop. No limit on total time.
  'silence.showSecs': { default: 40, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1 },
  'silence.stopSecs': { default: 600, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  'bg.maxMinutes': { default: 0, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 0 },
  // W33 browser: '' = Reins starts its own; show = a visible window; idleMinutes: the browser closes after that long unused.
  'browser.cdpUrl': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 400 && noControl(v) },
  'browser.show': { default: false, valid: (v: unknown) => typeof v === 'boolean' },
  'browser.downloads': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 400 && noControl(v) },
  'browser.idleMinutes': { default: 10, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1440 },
  // W33 computer: the widest screenshot sent, the agent's cursor while it has the mouse.
  'computer.maxWidth': { default: 1366, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 320 && (v as number) <= 7680 },
  'computer.cursor': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  // W33 vibe: the id of the phrase pack for the working line ('' = the default one).
  'vibe.pack': { default: '', valid: (v: unknown) => typeof v === 'string' && v.length <= 80 && noControl(v) },
  'check.afterJob': { default: true, valid: (v: unknown) => typeof v === 'boolean' },
  'check.timeoutMs': { default: 600_000, valid: (v: unknown) => Number.isInteger(v) && (v as number) >= 10_000 && (v as number) <= 3_600_000 },
};

export function readSetting<K extends keyof typeof SETTINGS>(store: Store, key: K): (typeof SETTINGS)[K]['default'] {
  const v = store.getSetting(key);
  return SETTINGS[key].valid(v) ? (v as (typeof SETTINGS)[K]['default']) : SETTINGS[key].default;
}

/** The words for a value a setting refuses. The bad lines of a list are named, so the person knows which one to mend. */
export function refusedWords(key: keyof typeof SETTINGS, value: unknown): string {
  const bad = Array.isArray(value) ? value.filter((line) => typeof line === 'string' && !SETTINGS[key].valid([line])) as string[] : [];
  if (!bad.length) return `${key} does not take that value.`;
  const named = bad.slice(0, 3).map((line) => JSON.stringify(line.length > 60 ? `${line.slice(0, 60)}...` : line)).join(', ');
  return `${key} does not take ${named}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}. Nothing was saved.`;
}

/**
 * Once: the two web tools W32 added to a saved pin list are taken out (the web tools load on first use, so a plain reply does not carry their schemas),
 * then `loader.webPinsDropped` is set, so a pin the person adds later is honoured.
 */
export function dropWebPins(store: Store): void {
  if (readSetting(store, 'loader.webPinsDropped')) return;
  const saved = store.getSetting('loader.pinned');
  if (SETTINGS['loader.pinned'].valid(saved)) {
    const list = saved as string[];
    const kept = list.filter((p) => !(WEB_PINS as readonly string[]).includes(p));
    if (kept.length !== list.length) store.putSetting('loader.pinned', kept);
  }
  store.putSetting('loader.webPinsDropped', true);
}

export const editCap =(db: Store): number => Math.min(Math.max(readSetting(db, 'edits.maxBytes'), 65_536), 16_777_216);

/** Each whole-number memory setting: its smallest and largest value. */
export const MEMORY_RANGES = {
  'memory.alwaysTokens': [0, 4000], 'memory.turnTokens': [0, 4000], 'memory.recallItems': [0, 10],
  'memory.timeoutMs': [200, 10_000], 'memory.idleMinutes': [1, 1440], 'memory.maxProjects': [1, 16],
  'memory.userTokens': [0, Number.MAX_SAFE_INTEGER], 'memory.projectTokens': [0, Number.MAX_SAFE_INTEGER], 'memory.staleDays': [1, 365], 'memory.hideDays': [2, 730], 'memory.notUseful': [0, 10], 'memory.tidyHours': [1, 720],
} as const;
export interface MemoryCore {
  on: boolean; scope: 'project'; alwaysTokens: number; turnTokens: number; recallItems: number; timeoutMs: number; idleMinutes: number; maxProjects: number; storeRuns: boolean;
  userTokens: number; projectTokens: number; hardCap: boolean; curator: boolean; staleDays: number; hideDays: number; notUseful: number; tidyHours: number;
  storeChats: boolean; askFolder: boolean;
}
const clampMemory = (store: Store, key: keyof typeof MEMORY_RANGES): number => {
  const [lo, hi] = MEMORY_RANGES[key];
  return Math.min(Math.max(readSetting(store, key), lo), hi);
};
/** The core memory settings, each number clamped into its range. */
export function readMemory(db: Store): MemoryCore {
  return {
    on: readSetting(db, 'memory.on'), scope: readSetting(db, 'memory.scope'), storeRuns: readSetting(db, 'memory.storeRuns'),
    alwaysTokens: clampMemory(db, 'memory.alwaysTokens'), turnTokens: clampMemory(db, 'memory.turnTokens'), recallItems: clampMemory(db, 'memory.recallItems'),
    timeoutMs: clampMemory(db, 'memory.timeoutMs'), idleMinutes: clampMemory(db, 'memory.idleMinutes'), maxProjects: clampMemory(db, 'memory.maxProjects'),
    userTokens: clampMemory(db, 'memory.userTokens'), projectTokens: clampMemory(db, 'memory.projectTokens'), hardCap: readSetting(db, 'memory.hardCap'), curator: readSetting(db, 'memory.curator'),
    staleDays: clampMemory(db, 'memory.staleDays'), hideDays: clampMemory(db, 'memory.hideDays'), notUseful: clampMemory(db, 'memory.notUseful'), tidyHours: clampMemory(db, 'memory.tidyHours'),
    storeChats: readSetting(db, 'memory.storeChats'), askFolder: readSetting(db, 'memory.askFolder'),
  };
}
export interface RestoreSettings { keepDays: number; maxFiles: number; maxFileMB: number; waitMs: number; skip: string[] }
const clampRestore = (store: Store, key: 'restore.keepDays' | 'restore.maxFiles' | 'restore.maxFileMB' | 'restore.waitMs', lo: number, hi: number): number =>
  Math.min(Math.max(readSetting(store, key), lo), hi);
/** The restore settings, each number clamped into its range. */
export function readRestore(store: Store): RestoreSettings {
  return {
    keepDays: clampRestore(store, 'restore.keepDays', 1, 365),
    maxFiles: clampRestore(store, 'restore.maxFiles', 100, 200_000),
    maxFileMB: clampRestore(store, 'restore.maxFileMB', 1, 2000),
    waitMs: clampRestore(store, 'restore.waitMs', 2000, 300_000),
    skip: readSetting(store, 'restore.skip'),
  };
}
/** Undefined when `key` is a core memory setting and `value` is allowed; else the words that refuse it. */
export function memoryRefusal(key: string, value: unknown): string | undefined {
  if (key === 'memory.on' || key === 'memory.storeRuns' || key === 'memory.curator' || key === 'memory.storeChats' || key === 'memory.askFolder' || key === 'memory.hardCap') return typeof value === 'boolean' ? undefined : `${key} takes true or false.`;
  if (key === 'memory.scope') return value === 'project' ? undefined : 'memory.scope takes only project.';
  if (!Object.hasOwn(MEMORY_RANGES, key)) return 'key must be a memory setting.';
  const [lo, hi] = MEMORY_RANGES[key as keyof typeof MEMORY_RANGES];
  return Number.isInteger(value) && (value as number) >= lo && (value as number) <= hi ? undefined : `${key} takes a whole number from ${lo} to ${hi}.`;
}

export const readJobSettings = (store: Store): JobSettings => ({
  ceiling: readSetting(store, 'jobs.ceiling'),
  cpuFree: readSetting(store, 'jobs.cpuFree'),
  ramFree: readSetting(store, 'jobs.ramFree'),
  limited: readSetting(store, 'jobs.limited'),
  limitApps: readSetting(store, 'jobs.limitApps'),
  groups: readSetting(store, 'jobs.groups'),
});
const type = (r: LogRow) => (r.data as { type?: string } | null)?.type;

/** The newest usage's tokens, unknown once any later engine row (other than usage) or a failed turn exists. A subagent's rows (they carry a `step`) are not the parent's. */
export function contextSize(all: LogRow[]): number | undefined {
  const rows = liveRows(all);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type === 'turn_failed') return undefined;
    if (r.type !== 'engine' || typeof (r.data as { step?: unknown } | null)?.step === 'string') continue;
    if (type(r) !== 'usage') return undefined;
    const used = (r.data as { used?: unknown }).used;
    return typeof used === 'number' ? used : undefined;
  }
  return undefined;
}

/** The live rows, and every `settings` row: a model switch made in a replaced part still counts. */
function liveAndSettings(rows: LogRow[]): LogRow[] {
  const cuts = cutsOf(rows);
  return cuts.length ? rows.filter((r) => r.type === 'settings' || !inCut(cuts, r.seq)) : rows;
}

/** The window of the newest usage row, whatever came after it; unknown once the model was changed after it. */
export function contextWindow(all: LogRow[]): number | undefined {
  const rows = liveAndSettings(all);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type === 'settings' && r.data && 'model' in (r.data as object)) return undefined;
    if (r.type !== 'engine' || type(r) !== 'usage') continue;
    const w = (r.data as { window?: unknown }).window;
    return typeof w === 'number' ? w : undefined;
  }
  return undefined;
}

/** The model of the newest usage row when that row has no window; undefined when it has one, there is none, or the model was changed after it. */
export function modelWithoutWindow(all: LogRow[]): string | undefined {
  const rows = liveAndSettings(all);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type === 'settings' && r.data && 'model' in (r.data as object)) return undefined;
    if (r.type !== 'engine' || type(r) !== 'usage' || typeof (r.data as { step?: unknown } | null)?.step === 'string') continue;
    const d = r.data as { window?: unknown; model?: unknown };
    return typeof d.window !== 'number' && typeof d.model === 'string' ? d.model : undefined;
  }
  return undefined;
}

/** A compaction happened and every usage row after the newest one is at or over `limit` (and one exists): compressing again would not help. */
export function stillOverAfterCompaction(all: LogRow[], limit: number): boolean {
  const rows = liveRows(all);
  let seen = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type !== 'engine') continue;
    if (type(r) === 'compacted') return seen;
    if (type(r) !== 'usage') continue;
    const used = (r.data as { used?: unknown }).used;
    if (typeof used !== 'number' || used < limit) return false;
    seen = true;
  }
  return false;
}

/** Run ids whose last row is run_detached (a server restart leaves a run waiting at a gate that way). */
export function detachedRuns(rows: LogRow[]): string[] {
  const last = new Map<string, string>();
  for (const r of rows) if (r.runId) last.set(r.runId, r.type);
  return [...last].filter(([, t]) => t === 'run_detached').map(([id]) => id);
}

/** The new model writes the whole context to its cache (F7), so the cache-write price comes first. */
export function switchEstimate(tokens: number | undefined, price?: { input: number; cacheWrite?: number }): number | undefined {
  if (tokens === undefined || !price) return undefined;
  return (tokens * (price.cacheWrite ?? price.input)) / 1e6;
}

export interface Price { input: number; cacheWrite: number; source: 'table' | 'catalog' }

/**
 * The price of the first reply on `model`: the provider's table, else the catalog's input price (a context tier at or under
 * `tokens` replaces it) times the provider's cacheWritePerInput. Hermes also keeps a labelled docs snapshot first.
 * ponytail: tiers are chosen by the tokens of the switch, not of a later turn, and only on the catalog path: the provider's own table is flat
 * (Haiku's catalog tier above 100k tokens, 5x the input price, is not in it; the estimate stays far under the USD limit).
 */
export function priceFor(provider: PriceTable, catalog: CatalogModel[], model: string, tokens: number): Price | undefined {
  const t = provider.prices[model];
  if (t) return { input: t.input, cacheWrite: t.cacheWrite ?? t.input, source: 'table' };
  const price = catalog.find((m) => m.id === model)?.price;
  if (price && provider.cacheWritePerInput !== undefined) {
    const tier = (price.tiers ?? []).filter((x) => x.size <= tokens).sort((a, b) => b.size - a.size)[0];
    const input = tier ? tier.input : price.input;
    if (input !== undefined) return { input, cacheWrite: input * provider.cacheWritePerInput, source: 'catalog' };
  }
  // Last, the provider's own default (a local server's 0/0): a cache write is billed as input, as the loop counts it (spec 6.1).
  if (provider.price) return { input: provider.price.input, cacheWrite: provider.price.input, source: 'table' };
  return undefined;
}

export type SwitchCheck = { refuse: string } | { ask: { prompt: string; detail: string } } | undefined;

// ponytail: the card carries words only; a workflow's model block (C) adds the data it needs.
export function switchCheck(o: {
  busy: boolean; detached: boolean; hasSession: boolean; used?: number | undefined; target: string; label?: string;
  estimate?: number | undefined; source?: Price['source']; limits: { tokens: number; usd: number };
}): SwitchCheck {
  if (o.busy) return { refuse: 'Switch the model when the session is idle.' };
  if (o.detached) return { refuse: 'A run is left paused in this session. Resume or stop it before switching the model.' };
  if (!o.hasSession) return undefined; // nothing to feed the new model yet
  const name = o.label ?? o.target;
  const n = (x: number) => x.toLocaleString('en-US');
  const basis = o.source === 'catalog' ? 'catalog prices, 1-hour cache write' : "the provider's price table";
  let reason: string | undefined;
  if (o.used === undefined) reason = '';
  else if (o.used >= o.limits.tokens) reason = `Asked because the context is at or over the ${n(o.limits.tokens)}-token switch limit.`;
  else if (o.estimate === undefined) reason = '';
  else if (o.estimate >= o.limits.usd) reason = `Asked because the estimate is at or over the $${o.limits.usd.toFixed(2)} switch limit.`;
  if (reason === undefined) return undefined;
  const line = o.used === undefined
    ? `The whole conversation goes to ${name} as input. Reins does not know its size, so the cost cannot be estimated.`
    : `The whole conversation, ${n(o.used)} tokens, goes to ${name} as input. ${o.estimate === undefined
      ? `No price is known for ${name}, so the cost cannot be estimated.`
      : `Estimate: about $${o.estimate.toFixed(2)} (an estimate from ${basis}).`}`;
  return { ask: { prompt: `Switch to ${name}?`, detail: reason ? `${line}\n${reason}` : line } };
}