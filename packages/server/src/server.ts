import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BEAT_MS, hasHiddenChars, parseWorkflow, printWorkflow, SHA_RULE, watchRow, type EngineProbe, type Media, type Workflow } from '@reins/core';
import { sameToken } from './token.js';
import { bootTime, releaseLock, runningLock, staleLock, takeLock } from './lock.js';
import { saveLast } from './park-address.js';
import { createPark, PARKED_WORDS, type Missed, type ParkAck } from './mods/park/park.js';
import { applyLogin, type LoginDeps } from './mods/park/login.js';
import type { Cut } from './park/cuts.js';
import { readJobs } from './mods/scheduler/jobs.js';
import type { Catalog, CatalogModel } from './catalog.js';
import { isWire } from './mod-kinds/provider.js';
import { CATALOG_DIR, checkEnvFrom, consentFrom, defaultProviderOf, hostSend, liveListSource, providerGeneration, providerOrigin, providerViews, readinessOf, shellEnvFrom, startMods, type ProviderView } from './engines.js';
import { migrateMods } from './mods/migrate.js';
import { addCustom, addHook, addMcp, customizeFile, customizeMod, deleteKey, editMod, exportBundle, exportMod, firstRunDone, isFirstRun, importApply, importPreview, installMods, listMods, warmModSkills, loginCheck, loginFinish, modIcon, loginStart, providerStatus, putKey, reinstallMod, removeMod, revokeConsent, setConsent, skillSourcesOf, testConnection, trustMod, type ConsentStore } from './mods/actions.js';
import { buildPalette, fillArg, resolveSlash, type Command, type Palette } from './palette.js';
import { findSkills, forgetSkills, warmSkills, type Skill } from './skills.js';
import { skillChange, undoSkill, type SkillRow } from './skill-undo.js';
import { findByCode, listChanges, matchCode, NO_CHANGE, undoChange } from './learn-log.js';
import { learnedList, unknownCode, TWO_CODES } from './learn-words.js';
import { readSecrets, type Redactor } from './secrets.js';
import { logLine } from './server-log.js';
import { hookListOf, type Hook } from './hooks.js';
import { createMcpPool, type McpServer } from './mcp/pool.js';
import { createLiveModels } from './live-models.js';
import { sharedFallback } from './fallback.js';
import { ID_SHAPE, listModels, parseModel, type PickerModel } from './models.js';
import { modelName } from './model-name.js';
import { roleFor, roleModel, rolesOf, type RoleModel } from './roles.js';
import { servedKinds } from './mods/kinds-view.js';
import { priceOf } from './loop/cost.js';
import type { LoadedMod, MemoryFactory, Mods, Protocol, ProtocolManifest, ProviderManifest, RegisteredRoute, RegisteredTool, RouteHost, RouteReply, RouteReq, Runner, SendWithKey } from './mods/types.js';
import { activeMemory, createMemory, memoryHost } from './memory.js';
import { activeChannels, type Channel, type ChannelAck, type ChannelChat, type ChannelHost, type ChannelProject } from './channel-host.js';
import type { Question } from './drive.js';
import { activeScheduler, type Scheduler, type SchedulerHost } from './scheduler-host.js';
import { pruneOutput } from './mods/scheduler/run.js';
import { runJobScript } from './job-script.js';
import { applyBatch, ensureExclude, moveLines, projectPath, readBlock, userPath } from './memory-files.js';
import { createDrafts } from './drafts.js';
import type { DraftFail, DraftPatch, MemoryCost } from './growth-types.js';
import type { ProviderStatus } from './run-checks.js';
import { createBackground, type BgItem } from './background.js';
import { closeBrowser } from './mods/browser/launch.js';
import { createHolds } from './holds.js';
import { capWords, checkBody, checkSpec, folderGone, norm, openResume, parallelSeam, runOfSession, spentOf, usdOf, type RunSpec } from './parallel.js';
import { lastEnd, rerunWords } from './parallel-fix.js';
import { activeStyle } from './agents.js';
import { chatMarkdown } from './chat-export.js';
import { parallelTimings, sessionTimings } from './timings.js';
import { createWave, isWave, settled, waitsOn, waveReport, type FixDeps } from './parallel-wave.js';
import { addWorktrees, cleanRun, dirtyOf, git, installAll, landRun, mergeRun, preflight, refreshTask, repoOf, RUN_BRANCH, saveWork, type GitDeps, type ParallelJobTask, type RunDeps } from './parallel-run.js';
import { filesOverlap } from './job-files.js';
import { createJobQueue } from './job-queue.js';
import { createSampler, realCpus } from './job-machine.js';
import { listRunning } from './job-apps.js';
import type { MachineSample } from './job-limits.js';
import { ENDED, recover } from './recover.js';
import { requestTrail, watchLoop } from './stall.js';
import { rollUp } from './running.js';import { loadWorkflow } from './run-cli.js';
import { kindVersions } from './drive.js';
import { projectRules } from './mods/job-rules/project.js';
import { branchOf, changesOf, diffOf, MAX, newFileOf } from './git-changes.js';
import { binary } from './edits.js';
import { HOME_UNKNOWN_WORDS, homeGuard, readBoundedSync } from './loop/fileio.js';
import { listFolders } from './folders.js';
import { confine, HOME_WORDS, isNetworkForm } from './loop/paths.js';
import { cutsOf, liveRows } from './live-rows.js';
import { runFileDiffers } from './skill-save.js';
import { AGENT_TOOL_SPECS, TEMPLATE_NAME, hasGate, playbookLookup, savedFiles, skillsIn, stepsIn, type Playbook } from './agent-tools.js';
import { BUSY_WORDS, openSession, projectFolderWords, rootFolderWords, under, type Ack, type DescribeEffort, type DescribeModel, type MakeEngine, type Session, type SessionDeps } from './session.js';
import { contextSize, detachedRuns, dropWebPins, priceFor, readJobSettings, readMemory, readRestore, readSetting, refusedWords, SETTINGS, switchEstimate } from './settings.js';
import { KEY_IN_IDENTITY, KeyInIdentity, type LogRow, type Store } from './store.js';
import { tagCatalogue, type Tag } from './tags.js';
import { deleteWorkflow, previewWorkflow, readWorkflow, writeWorkflow } from './workflow-files.js';
import { detectCheck, movedPins, pinsFor, runCheck } from './check.js';
import { createRestore } from './restore.js';
import { apply as applyRestore, preview as previewRestore } from './restore-flow.js';
import type { PointRow, ProjectCheck } from './safety-types.js';
import { checkModsOf, fillTemplate, guidanceOf, listTemplates, templateText } from './templates.js';
import { createAutoJobs } from './auto-jobs.js';
import { toolWords, type WordSources } from './tool-words.js';
import { branchConversation, removeConversation } from './loop/store.js';
import { findGitBash } from './loop/shell.js';
import { TOOLS, shellToolName } from './loop/tools.js';
import { withCatalog } from './model-fill.js';
import { startBackfill } from './usage-backfill.js';
import { createLiveCalls, unknownModel } from './usage-live.js';
import { BadUsageQuestion, report } from './usage-report.js';
import type { ChatCall, LiveCall, UsageReport } from './usage-types.js';
import { chatMedia } from './chat-media.js';
import { INLINE, put as putMedia, read as readMedia, refOf as mediaRef } from './media.js';
import { folderKey, type AutoLane, type LedgerBy } from './growth-types.js';

export interface ServerOptions {
  store: Store;
  makeEngine: MakeEngine;
  dir: string;
  /** Probes one installed provider, by id. */
  probe: (provider: string) => Promise<EngineProbe>;
  port?: number;
  /** The token to use. None: a new random one. */
  token?: string;
  /** Move to a free port when `port` is taken, and save the address (`serve.last`) once the lock is ours. None: no move, nothing saved. */
  fallback?: boolean;
  lockFile?: string;
  heartbeatMs?: number;
  appDir?: string;
  pickFolder?: (signal: AbortSignal) => Promise<string | null>;
  /** Start the folder window's helper ahead of the first click (once the server is up), and end it when the server stops. */
  warmPicker?: () => void;
  stopPicker?: () => void;
  catalog?: Catalog;
  /** The loaded mods. None: the bundled ones are loaded here (tests that build a server by hand). */
  mods?: Mods;
  /** Where the providers the settings can install from live (`<id>/mod.json`). None: the catalog that ships with Reins. */
  catalogDir?: string;
  /** The env workflow commands start from; the server removes the installed key names and REINS_* from it, whatever it is given. None: this process's. */
  env?: NodeJS.ProcessEnv;
  /** Hides secrets in what the API shows (the probe answers) and in streamed command output, and refuses workflow text that holds one. None: nothing is hidden. */
  redactor?: Redactor;
  /** The only way the live model lists and Test connection send (spec 7.8). None: the host's own `send`, which asks the store for consent. */
  send?: SendWithKey;
  /** The consent seam (`SessionDeps.consent`): undefined for a provider means its consent is recorded. None: the store decides (`consentFrom`). */
  consent?: SessionDeps['consent'];
  /** How long Test connection waits for the provider, in ms. None: 8 seconds. */
  testTimeoutMs?: number;
  /** The user's home folder, which no session folder may be or hold. None: this machine's (a test moves it). */
  userHome?: string;
  /** What the job queue reads of the machine (CPU, memory, running programs). None: the real one (a test passes a fake). */
  machine?: { read(): MachineSample };
  /** Memory. Absent: off (O3). 'mods': the memory mod in force. A function: a test's backend. */
  memory?: 'mods' | MemoryFactory;
  /** W6: the automatic memory lane (job notes). Absent: none (tests). Needs `memory`. */
  autoMemory?: boolean;
  /** W40 (tests only): how long a chat stays quiet before the learn pass reads it. None: 5 minutes. */
  learnIdleMs?: number;
  /** The scheduler's clock and timer. None: the real ones (a test passes its own). */
  schedulerClock?: { now(): number; every(ms: number, fn: () => void): () => void };
  /** W48: how the login item is written (a test passes fakes). None: the real machine, and only outside the desktop app, which owns its own item. */
  login?: Pick<LoginDeps, 'platform' | 'fs' | 'run'>;
  /** W48 (tests only): how often a park looks whether a chat has paused. None: 50 ms. */
  parkPollMs?: number;
}
/** What holds a server open: chats at work (`running`, or `waiting` on a question) and the streams the app or a client has open. */
export interface Active { busy: Array<{ id: string; title: string; status: 'running' | 'waiting' }>; watchers: number }
/** The run still open on `repo` (any phase but done, failed or interrupted), else undefined. */
export const openRunOn = <T extends { phase?: string; job?: { repo: string } }>(runs: T[], repo: string): T | undefined =>
  runs.find((r) => r.job && norm(r.job.repo) === norm(repo) && !['done', 'failed', 'interrupted'].includes(r.phase ?? ''));
/** `moved`: the wanted port was taken (`fallback`). `sudden`: the lock held by the last server was left by a process that is gone, so it did not shut down cleanly. */
/** `park`: W48, park and wait until each busy chat has paused (the auto park at shutdown). */
export interface Server { port: number; token: string; url: string; close(): Promise<void>; active(): Active; moved?: { from: number; to: number }; sudden: boolean; park(o?: { auto?: boolean }): Promise<void> }

/** A provider's models in the picker, with what it needs: `installed` (a key is set), `needs-key`, or `keyless`. `consent`: a yes is recorded for its current address (only for a provider Reins sends to). */
export interface ProviderGroup { id: string; label: string; status: 'installed' | 'needs-key' | 'keyless'; consent?: 'granted' | 'needed'; models: PickerModel[] }
/** What the picker needs of one session (spec 9.1, 9.3, 9.4): its provider's status, `provider:model`, and where it may switch. */
export interface SessionProviderState {
  provider: ProviderStatus;
  composite: string;
  /** Every installed provider: `allowed`, or why the session cannot move there. */
  switchTo: Array<{ provider: string; allowed: boolean; why?: string }>;
}

const MAX_BODY = 1024 * 1024;
/** The words of a parallel run the person stopped during its setup: not a failure. */
const STOPPED_BEFORE = 'Stopped before the tasks started.';
const NETWORK_WORDS = 'Reins does not open network folders typed here. Use Open a project folder.';
const POINT_ID = /^r_[0-9a-f]{8}$/;
const RESTORE_KEYS = ['restore.on', 'restore.keepDays', 'restore.maxFiles', 'restore.maxFileMB', 'restore.waitMs', 'restore.skip', 'loader.pinned', 'suggest.onMessage', 'shell.windows', 'start.atLogin', 'check.afterJob', 'check.timeoutMs', 'silence.stopSecs', 'chatCapUsd', 'desktop.tray', 'bg.wake', 'browser.show', 'browser.cdpUrl', 'computer.cursor', 'fallback.models', 'playbook.conditions', 'goal.judgeModel', 'goal.stall', 'goal.rounds', 'parallel.fixRounds', 'roles.map', 'media.order', 'media.rows', 'media.speed', 'discord.showReasoning', 'discord.statusReactions', 'learn.on', 'learn.dayMax', 'learn.dayPasses', 'learn.dayUsd', 'maxCallsPerTurn', 'bg.maxMinutes', 'cron.capUsd', 'cron.dayUsd', 'cron.maxMinutes', 'cron.maxRunning', 'jobs.fixTries', 'jobs.redirects'] as const;
const RESTORE_RANGES: Record<string, [number, number]> = { 'restore.keepDays': [1, 365], 'restore.maxFiles': [100, 200_000], 'restore.maxFileMB': [1, 2000], 'restore.waitMs': [2000, 300_000] };
const spanOf = (secs: number) => (secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`);
/**
 * The message a chat gets when background items end (spec D3). One item: its line, the last 2,000 characters of a shell item's output (a helpers item: what its set handed back,
 * kept in its log file), and the log path. Several: a batch line first, so the chat gives one answer. `tail` and `whole` read an item's output.
 */
export function wakeText(items: BgItem[], tail: (i: BgItem) => string, whole: (i: BgItem) => string): string {
  const one = (i: BgItem, batch: boolean) => {
    const secs = Math.round(((i.endedAt ?? i.startedAt) - i.startedAt) / 1000);
    const how = i.exit !== undefined ? `exit ${i.exit}` : i.why ?? 'ended';
    const head = i.kind === 'helpers' ? `[Reins: background helpers ${i.id} ${i.failed ? 'failed' : 'ended'} after ${spanOf(secs)}.${i.failed && i.why ? ` ${i.why}.` : ''}${batch ? '' : ` ${i.name}`}]` : `[Reins: background job ${i.id} ended: ${how} after ${spanOf(secs)}. ${i.command ?? i.name}]`;
    const body = i.kind === 'helpers' ? whole(i) : tail(i);
    return `${head}${body ? `\n${body}` : ''}${i.kind === 'helpers' ? '' : `\nFull output: ${i.log}${i.lost ? ' (not complete)' : ''}`}`;
  };
  if (items.length === 1) return one(items[0]!, false);
  return `[Reins: ${items.length} background jobs ended. Give one answer that covers ${items.length === 2 ? 'both' : 'all'}.]\n\n${items.map((i) => one(i, true)).join('\n\n')}`;
}
type Reply = { status: number; body: unknown; headers?: Record<string, string> };
interface Body {
  text?: unknown; tags?: unknown; skills?: unknown; media?: unknown; template?: unknown; task?: unknown; kind?: unknown; questionId?: unknown; answer?: unknown; autoApprove?: unknown; strict?: unknown;
  title?: unknown; path?: unknown; create?: unknown; stepId?: unknown; runId?: unknown; cwd?: unknown; engine?: unknown; model?: unknown; effort?: unknown;
  state?: unknown; workflow?: unknown; file?: unknown; spec?: unknown; files?: unknown; dir?: unknown; plain?: unknown; sameAsLast?: unknown; capUsd?: unknown; approve?: unknown; off?: unknown; hold?: unknown; wait?: unknown; send?: unknown; lang?: unknown; owner?: unknown; code?: unknown;
  replaces?: unknown; was?: unknown;
}
const MAX_EDITOR_STATE = 64 * 1024;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const editorKey = (cwd: unknown): string | undefined => {
  if (!str(cwd) || cwd.includes('\0') || !path.isAbsolute(cwd)) return undefined;
  const k = path.resolve(cwd);
  return process.platform === 'win32' ? k.toLowerCase() : k;
};

const ok = (body: unknown = {}): Reply => ({ status: 200, body });
const fail = (status: number, error: string): Reply => ({ status, body: { error } });
const fromAck = (a: Ack): Reply =>
  a.ok ? ok() : { status: a.code, body: { error: a.error, ...(a.text !== undefined ? { text: a.text } : {}), ...(a.diagnostics ? { diagnostics: a.diagnostics } : {}) } };
const str = (v: unknown): v is string => typeof v === 'string';
const isTags = (v: unknown): v is Tag[] =>
  Array.isArray(v) && v.every((t) => typeof t === 'object' && t !== null && str(t.tag) && (t.arg === undefined || str(t.arg)));

interface Ctx {
  store: Store; describe: DescribeModel; describeEffort: DescribeEffort; installed: (provider: string) => boolean; warm: (s: Session) => Ack;
  /** The / and # items of a folder, and the skill names a message may attach there. */
  palette: (cwd: string) => Palette;
  skillNames: (cwd: string) => Set<string>;
  templateText: (id: string) => ReturnType<typeof templateText>;
  /** The ref of a stored file a client named; undefined when there is no such file. */
  mediaRef: (sha: string, name: string) => Promise<Media | undefined>;
  /** Set for a channel's call only: the words for what the app alone may do, else undefined. */
  refuse?: (action: string, body: Record<string, unknown>) => Reply | undefined;
  /** Ends when the request closes before its answer, so a hung tool call stops with the page. */
  signal: AbortSignal;
  /** W40: the `/learned` command of this chat: no code lists, a code undoes. */
  learned: (s: Session, code: string) => Promise<void>;
  /** The command whose `message` call this is, so the chat log says the words are not the owner's own. */
  command?: string;
  /** W57: a pin changed, so every open window reads the chats again. */
  pinsChanged: () => void;
}
/** The app's own clicks (Read aloud, voice input): the media tool by name, no card, no turn. A words-only answer is a failure. */
async function mediaTool(s: Session, name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<{ r: Awaited<ReturnType<Session['runTool']>> } | { fail: Reply }> {
  try {
    return { r: await s.runTool(name, input, signal) };
  } catch (e) {
    const words = e instanceof Error ? e.message : 'The tool failed.';
    return { fail: fail(/^No \S+ tool is installed\.$/.test(words) ? 409 : 500, words) };
  }
}
/** The transcribe tool answers "Transcribed with <row>. <notes>", a blank line, then the text (the notes are one line: the runner collapses spaces). Voice input wants the text only; a plain answer is kept whole. */
const plainTranscript = (s: string): string => /^Transcribed with [^\r\n]*\r?\n\r?\n/.exec(s) ? s.replace(/^[^\r\n]*\r?\n\r?\n/, '') : s;
/** The log rows a branched chat takes along. */
const BRANCHED = new Set(['message', 'engine', 'card_queued', 'turn_ended', 'turn_failed']);

const actions: Record<string, (s: Session, b: Body, ctx: Ctx) => Reply | Promise<Reply>> = {
  // A `/` message is read here, once (W23 3.2): the app and the CLI post the text as typed.
  message: async (s, b, ctx) => {
    const tags = b.tags ?? [];
    const named = b.media ?? [];
    if (!Array.isArray(named) || !named.every((m) => isObject(m) && str(m.sha) && (m.name === undefined || str(m.name)))) return fail(400, 'media must be a list of { sha, name } with string values.');
    if (b.text !== undefined && !str(b.text)) return fail(400, 'text must be a string.');
    const text0 = b.text ?? '';
    if (!text0.trim() && !named.length) return fail(400, 'text must be a non-empty string.');
    if (!isTags(tags)) return fail(400, 'tags must be a list of { tag, arg? } with string values.');
    if (named.length && tags.length) return fail(400, 'Attachments cannot go with tags. Send them in a message of their own.');
    // The client names a sha and a name; the server rebuilds the rest from the stored file (a forged type or size is never read).
    const media: Media[] = [];
    for (const m of named) {
      const ref = await ctx.mediaRef(m.sha, m.name ?? 'file');
      if (!ref) return fail(400, 'An attachment is not a stored file. Attach it again.');
      media.push(ref);
    }
    const asked = b.skills ?? [];
    if (!Array.isArray(asked) || !asked.every(str)) return fail(400, 'skills must be a list of skill names.');
    const cwd = s.info().cwd;
    let text = text0;
    let skills: string[] = asked;
    const hit = text.startsWith('/') ? resolveSlash(text, ctx.palette(cwd).items) : undefined;
    const replaces = b.replaces;
    if (replaces !== undefined && !(typeof replaces === 'number' && Number.isInteger(replaces) && replaces > 0)) return fail(400, 'replaces must be the number of a message.');
    if (replaces !== undefined && hit) return fail(400, 'A command cannot replace a message. Cancel the edit and send it on its own.');
    if (hit && 'error' in hit) return fail(400, hit.error);
    if (hit && 'item' in hit && hit.item.call && media.length) return fail(400, `/${hit.item.name} takes no attachments.`);
    if (hit) {
      const { item, rest } = hit;
      if (item.call) {
        if (!item.arg && rest) return fail(400, `/${item.name} takes no text.`);
        if (item.argRequired && !rest) return fail(400, `/${item.name} needs a ${item.arg}.`);
        const call = fillArg(item.call, rest);
        const held = ctx.refuse?.(call.action, call.body ?? {});
        if (held) return held;
        return actions[call.action]!(s, (call.body ?? {}) as Body, call.action === 'message' || call.action === 'card' ? { ...ctx, command: item.name } : ctx);
      }
      if (item.chip !== 'skills') return fail(400, `/${item.name} opens a view in the app.`);
      if (!rest) return fail(400, `Say the task after /${item.name}.`);
      text = rest;
      skills = [item.name, ...asked.filter((n) => n !== item.name)];
    }
    if (skills.length) {
      if (tags.length) return fail(400, 'Skills and tags cannot go in one message.');
      const known = ctx.skillNames(cwd);
      const unknown = skills.find((n) => !known.has(n));
      if (unknown !== undefined) return fail(400, `There is no skill "${unknown.slice(0, 64)}".`);
    }
    return fromAck(s.message(text, tags, undefined, skills, media, ctx.command, replaces));
  },
  speak: async (s, b, { signal }) => {
    if (!str(b.text) || !b.text.trim()) return fail(400, 'text must be a non-empty string.');
    if (b.lang !== undefined && !str(b.lang)) return fail(400, 'lang must be a string.');
    const got = await mediaTool(s, 'speak', { text: b.text, ...(b.lang !== undefined ? { lang: b.lang } : {}) }, signal);
    if ('fail' in got) return got.fail;
    const media = typeof got.r === 'object' ? got.r.media[0] : undefined;
    return media ? ok({ media }) : fail(502, typeof got.r === 'string' ? got.r : 'The tool made no sound.');
  },
  transcribe: async (s, b, { signal }) => {
    if (!str(b.media) || !SHA_RULE.test(b.media)) return fail(400, 'media must be a media id.');
    const got = await mediaTool(s, 'transcribe', { media: b.media }, signal);
    if ('fail' in got) return got.fail;
    return ok({ text: plainTranscript(typeof got.r === 'string' ? got.r : got.r.text) });
  },
  template: (s, b, { templateText: textOf }) => {
    const { template, task } = b;
    if (!str(template)) return fail(400, 'template must be a template id.');
    if (!str(task) || !task.trim() || task.length > 4000) return fail(400, 'task must be 1 to 4,000 characters.');
    const t = textOf(template);
    if ('error' in t) return fail(/^There is no/.test(t.error) ? 404 : 400, t.error);
    return fromAck(s.template({ id: template, ...t }, task));
  },
  goal: (s, b) => (str(b.text) && (b.send === undefined || typeof b.send === 'boolean') ? fromAck(s.setGoal(b.text, b.send !== false)) : fail(400, 'text must be a string; send true or false.')),
  card: (s, b, { command }) => {
    if (b.kind === 'skip') return fromAck(s.skip());
    if (b.kind !== 'steer' && b.kind !== 'now' && b.kind !== 'stop') return fail(400, "kind must be 'steer', 'now', 'skip' or 'stop'.");
    if (!str(b.text) || (!b.text.trim() && b.kind !== 'stop')) return fail(400, 'text must be a non-empty string.');
    return fromAck(s.card(b.text, b.kind, command));
  },
  // `reins ask`: `off` skips the background review of this chat; `hold` keeps it from starting by itself; `wait` holds until it ends; else: is one running (started now when due)?
  review: async (s, b) => {
    if (b.off === true) { s.reviewOff(); return ok(); }
    if (b.hold === true) { s.reviewHold(); return ok(); }
    if (b.wait === true) { await s.reviewDone(); return ok(); }
    return ok({ running: s.reviewNow() });
  },
  answer: (s, b) => (str(b.questionId) && str(b.answer) ? fromAck(s.answer(b.questionId, b.answer)) : fail(400, 'questionId and answer must be strings.')),
  settings: (s, b, { store, describe, describeEffort, installed }) => {
    const { autoApprove, title, model, effort, capUsd, approve } = b;
    if (autoApprove !== undefined && typeof autoApprove !== 'boolean') return fail(400, 'autoApprove must be a boolean.');
    if (capUsd !== undefined && !(typeof capUsd === 'number' && Number.isFinite(capUsd) && capUsd > 0)) return fail(400, 'capUsd must be a dollar amount over 0.');
    if (approve !== undefined && approve !== 'fence') return fail(400, 'approve must be fence.');
    if (title !== undefined && !str(title)) return fail(400, 'title must be a string.');
    if (model !== undefined && !str(model)) return fail(400, 'model must be a string.');
    if (str(model) && (model.length > 400 || [...model].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))) return fail(400, 'model must be a short name with no control characters.');
    if (effort !== undefined && !str(effort)) return fail(400, 'effort must be a string.');
    const level = str(effort) ? describeEffort(s.info().engine, effort) : undefined;
    if (level && !level.listed) return fail(400, 'Unknown reasoning level.');
    let target: { estimate: number | undefined; label: string; source?: 'table' | 'catalog' } | undefined;
    let named: { provider: string; model: string } | undefined;
    if (model) {
      // `provider:model` (spec 9.2) or a bare model of the session's provider. '' is the default.
      const p = parseModel(model, s.info().engine, installed);
      if ('error' in p) return fail(400, p.error);
      named = p;
      const d = describe(p.provider, p.model, contextSize(store.readLog(s.id)));
      // The session's own current model stays selectable even when the list no longer has it. A model written with its provider is a typed id
      // (spec 9.1): it is accepted although no list has it, and shown as typed. A bare name that is in no list is still refused.
      const typed = p.model !== model.trim();
      if (!d.listed && !typed && !(p.provider === s.info().engine && p.model === s.info().model)) return fail(400, "Unknown model for this session's provider.");
      target = { estimate: d.estimate, label: d.label, ...(d.source ? { source: d.source } : {}) };
    } else if (model === '') {
      target = { estimate: undefined, label: 'the default model' };
    }
    return fromAck(s.settings({
      ...(autoApprove !== undefined ? { autoApprove } : {}), ...(title !== undefined ? { title } : {}),
      ...(capUsd !== undefined ? { capUsd } : {}), ...(approve !== undefined ? { approve } : {}),
      ...(model !== undefined ? { model: named ? named.model : model, ...(named ? { provider: named.provider } : {}), ...target } : {}),
      ...(str(effort) ? { effort, effortLabel: level!.label } : {}),
    }));
  },
  warm: (s, _b, c) => fromAck(c.warm(s)),
  compress: (s) => fromAck(s.compress()),
  btw: (s, b) => (str(b.text) && b.text.trim() ? fromAck(s.btw(b.text.trim())) : fail(400, 'text must be a non-empty string.')),
  run: (s, b) => (str(b.path) && b.path ? fromAck(s.runFile(b.path)) : fail(400, 'path must be a non-empty string.')),
  resume: (s, b) => (str(b.runId) && b.runId ? fromAck(s.resume(b.runId)) : fail(400, 'runId must be a non-empty string.')),
  // W42: Close archives. The engine stops as before; the chat is hidden under Archived until a message or Unarchive.
  close: async (s, _b, { store, pinsChanged }) => { await s.close(); store.setArchived(s.id, Date.now()); pinsChanged(); return ok(); },
  unarchive: (s, _b, { store, pinsChanged }) => { store.setArchived(s.id, null); pinsChanged(); return ok(); },
  // W57: a second Pin (another window was first) keeps the chat's place in the list.
  pin: (s, _b, { store, pinsChanged }) => { store.setPinned(s.id, store.getSession(s.id)?.pinnedAt ?? Date.now()); pinsChanged(); return ok(); },
  unpin: (s, _b, { store, pinsChanged }) => { store.setPinned(s.id, null); pinsChanged(); return ok(); },
  learned: async (s, b, ctx) => {
    if (b.code !== undefined && !str(b.code)) return fail(400, 'code must be a string.');
    await ctx.learned(s, (b.code ?? '').trim());
    return ok();
  },
};

function readBody(req: http.IncomingMessage): Promise<{ text: string } | { tooBig: true } | { aborted: true }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    // Over the cap the bytes are read and dropped, so the client gets its 413 instead of a reset.
    req.on('data', (c: Buffer) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on('end', () => resolve(size > MAX_BODY ? { tooBig: true } : { text: Buffer.concat(chunks).toString('utf8') }));
    // A cut-off request (a truncated POST) is never acted on; the first resolve wins, so a normal 'close' after 'end' changes nothing.
    req.on('close', () => resolve({ aborted: true }));
    req.on('error', () => resolve({ aborted: true }));
  });
}

async function parse(req: http.IncomingMessage): Promise<{ b: Body } | { fail: Reply }> {
  const r = await readBody(req);
  if ('tooBig' in r) return { fail: fail(413, 'The body is larger than 1 MB.') };
  if ('aborted' in r) return { fail: fail(400, 'The request was cut off.') };
  let v: unknown;
  try {
    v = r.text ? JSON.parse(r.text) : {};
  } catch {
    return { fail: fail(400, 'The body is not valid JSON.') };
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { fail: fail(400, 'The body must be a JSON object.') };
  return { b: v as Body };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
};

function serveStatic(appDir: string, pathname: string, res: http.ServerResponse) {
  try {
    const p = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    if (p.includes('\0')) return sendJson(res, fail(404, 'Not found.'));
    const file = path.resolve(appDir, '.' + p);
    if (!under(file, path.resolve(appDir)) || !fs.statSync(file).isFile()) return sendJson(res, fail(404, 'Not found.'));
    const body = fs.readFileSync(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    sendJson(res, fail(404, 'Not found.'));
  }
}

function sendJson(res: http.ServerResponse, r: Reply) {
  res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers });
  res.end(typeof r.body === 'string' && r.headers?.['content-type'] ? r.body : JSON.stringify(r.body));
}

export async function startServer(o: ServerOptions): Promise<Server> {
  // Before anything starts (W62): the desktop app stays open after this throw, and a timer left running would read a closed store.
  // Also before listen: with a fixed --port the second instance would die on EADDRINUSE instead of naming the first.
  // The old lock is read first: `takeLock` below replaces a stale one, and a stale one means the last server did not shut down cleanly.
  const sudden = o.lockFile ? staleLock(o.lockFile) : false;
  const already = o.lockFile ? runningLock(o.lockFile) : undefined;
  if (already) throw Object.assign(new Error(`Reins is already serving on port ${already.port}.`), { running: already });
  const ownMods = o.mods ? undefined : await startMods({ dir: o.dir, env: {} });
  const mods = (o.mods ?? ownMods)!;
  dropWebPins(o.store);
  // Read again after every change in Settings > Providers (`afterModChange`); everything below reads the variable when it runs.
  let providers = providerViews(mods);
  const catalog = o.catalog;
  const catalogModels = catalog ? (key: string) => catalog.models(key) : undefined;
  const NO_SECRETS: ReturnType<typeof readSecrets> = new Map();
  const NO_CATALOG: CatalogModel[] = [];
  const catalogOf = (p: ProviderView): CatalogModel[] => (p.catalog ? catalog?.models(p.catalog) ?? NO_CATALOG : NO_CATALOG);
  // The live lists (spec 7.2) go through the host's `send` only, and a keyed provider's only once its consent is recorded.
  // Consent is the store's: (provider id, origin of its base address), kept like folder trust. A test may inject a seam instead.
  const consentStore: ConsentStore = { has: (id, origin) => o.store.hasConsent(id, origin), grant: (id, origin) => o.store.grantConsent(id, origin), revoke: (id) => o.store.revokeConsent(id) };
  const sender = hostSend(mods, { env: o.env ?? process.env, home: o.dir }, consentStore.has, o.redactor);
  const asks = o.consent ?? consentFrom(mods, o.store);
  const live = createLiveModels({
    ...liveListSource(mods, { env: o.env ?? process.env, home: o.dir, send: o.send ?? sender.send!, ...(sender.redact ? { redact: sender.redact } : {}) }),
    consented: (provider) => asks(provider) === undefined,
    holdsSecret: (t) => !!sender.holdsSecret?.(t) || !!o.redactor?.has(t),
  });
  // A list that came back with other models tells the open windows (`models` on the stream), or their pickers would stay as they were at the start.
  const modelSubs = new Set<() => void>();
  const refreshModels = async (id: string): Promise<void> => {
    const before = live.ids(id).join('\n');
    await live.refresh(id);
    if (live.ids(id).join('\n') !== before) for (const f of modelSubs) f();
  };
  // The model list of a provider, kept until one of what it is made of changes: the provider as installed (a new view after a mod change), the catalog, the live ids or the limit.
  const listed = new WeakMap<ProviderView, { cat: CatalogModel[]; ids: string; limit: unknown; out: PickerModel[] }>();
  const list = (p: ProviderView): PickerModel[] => {
    const cat = catalogOf(p), limit = readSetting(o.store, 'pickerLimit'), ids = live.ids(p.id).join('\n');
    const had = listed.get(p);
    if (had && had.cat === cat && had.ids === ids && had.limit === limit) return had.out;
    const out = listModels(p, cat, limit, live.ids(p.id));
    listed.set(p, { cat, ids, limit, out });
    return out;
  };
  const token = o.token ?? randomBytes(32).toString('hex');
  const sessions = new Map<string, Session>();
  // One warm process: the chat warmed last. Warming another chat drops this one's engine if no turn has used it.
  let warmed: string | undefined;
  const warmOne = (s: Session): Ack => {
    if (warmed !== undefined && warmed !== s.id) void sessions.get(warmed)?.coolIfUnused();
    warmed = s.id;
    return s.warm();
  };
  const subs = new Set<(row: LogRow) => void>();
  // The streams open now (the app, a CLI): `subs` always holds the server's own wave-lane subscriber, so it cannot be the count.
  let watchers = 0;
  // One copy of the rule: the header's switch and a run's model step both read the list and the estimate here.
  const describeModel: DescribeModel = (engine, model, used) => {
    const provider = providers.find((p) => p.id === engine);
    const found = provider && list(provider).find((m) => m.id === model);
    const price = provider && used !== undefined ? priceFor(provider, catalogOf(provider), model, used) : undefined;
    // A live id the picker leaves out (a dated copy) is still a listed model.
    return { listed: !!found || (!!provider && live.ids(provider.id).includes(model)), label: found?.label ?? modelName(model, provider?.models), estimate: switchEstimate(used, price), ...(price ? { source: price.source } : {}) };
  };
  const describeEffort: DescribeEffort = (engine, id) => {
    const found = providers.find((p) => p.id === engine)?.efforts.find((e) => e.id === id);
    return { listed: !!found, label: found?.label ?? id };
  };
  // The settings are read when a turn starts, so a change in Settings counts from the next reply.
  const settings = { get maxCallsPerTurn() { return readSetting(o.store, 'maxCallsPerTurn'); }, get clearResultsAt() { return readSetting(o.store, 'clearResultsAt'); }, get shellWriteGuard() { return readSetting(o.store, 'shellWriteGuard'); }, get windowsShell() { return readSetting(o.store, 'shell.windows'); }, get silenceShowSecs() { return readSetting(o.store, 'silence.showSecs') as number; }, get silenceStopSecs() { return readSetting(o.store, 'silence.stopSecs') as number; } };
  /** W58: why each chat channel did not start, for its Mods row. */
  const channelFailed = new Map<string, string>();
  // What Settings > Providers acts on. `send` is the one function that attaches a key; Test connection uses nothing else.
  const modEnv = () => ({
    home: o.dir, catalogDir: o.catalogDir ?? CATALOG_DIR, mods, consent: consentStore, send: o.send ?? sender.send!, env: o.env ?? process.env, redact: sender.redact!,
    holdsSecret: (t: string) => !!sender.holdsSecret?.(t) || !!o.redactor?.has(t), status: modStatus,
    ...(o.testTimeoutMs !== undefined ? { testTimeoutMs: o.testTimeoutMs } : {}),
  });
  // The one env of workflow commands and helpers, worked out at each start: it reads the providers and keys as they are THEN.
  const children = shellEnvFrom(mods, o.env ?? process.env, (t) => !!sender.holdsSecret?.(t) || !!o.redactor?.has(t));
  const openCwds = () => [...sessions.values()].filter((s) => s.status() !== 'closed').map((s) => s.info().cwd);
  // A chat with no project (`plain`) works in one ordinary folder that Reins makes when it is first needed.
  const plainFolder = path.join(o.userHome ?? os.homedir(), 'Reins', 'Chats');
  const memory = o.memory === undefined ? undefined : createMemory({
    store: o.store, found: typeof o.memory === 'function' ? { id: 'test', factory: o.memory } : activeMemory(mods), host: memoryHost({ home: o.dir, helperEnv: children, plainFolder }),
    ...(o.redactor ? { redactor: o.redactor } : {}), openCwds,
  });
  const drafts = createDrafts({ store: o.store, home: o.dir, ...(o.redactor ? { redactor: o.redactor } : {}), ...(memory ? { memory } : {}), openCwds, roleView: (role) => {
    const r = roleRun(role);
    if (!r || !('model' in r)) return undefined;
    const p = providers.find((x) => x.id === r.provider);
    const inputPrice = p ? list(p).find((m) => m.id === r.model)?.price?.input : undefined;
    return { model: `${r.provider}:${r.model}`, label: r.label, ...(inputPrice !== undefined ? { inputPrice } : {}) };
  } });
  drafts.boot();
  const redact = (s: string) => (o.redactor ? o.redactor.redact(s) : s);
  const INTERNAL = 'Internal error. The reason is in server.log in the Reins home folder.';
  /** W58: why a request failed, kept where a person can read it. */
  const lost = (what: string, e: unknown) => logLine(o.dir, redact(`${what} failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`));
  // W24 MCP servers: one pool for the process, kept in step with the mods that are on and trusted (the registry holds only those) at every reload. Its keys are
  // the saved ones, `<mod id>:<VARIABLE>`; its children get `children` (no key, no REINS_* var) plus what the mod names.
  const mcpPool = createMcpPool({ env: children, key: (id, name) => readSecrets(o.dir).get(`${id}:${name}`), redact, putMedia: (buf, name) => putMedia(o.dir, Readable.from([buf]), name, redact), cacheDir: path.join(o.dir, 'mcp-cache'),
    // W58: the open chats of that folder that called one of its tools hear that it stopped.
    onDied: (cwd, id, words, last) => {
      for (const s of sessions.values()) {
        if (s.status() === 'closed' || norm(s.info().cwd) !== norm(cwd)) continue;
        const used = o.store.readLog(s.id).some((r) => { const d = r.type === 'engine' ? r.data as { type?: unknown } | null : null; return d?.type === 'tool_call' && JSON.stringify(d).includes(`mcp__${id}__`); });
        const label = mcpServers().find((x) => x.id === id)?.label ?? id;
        if (used) chatRow(s.id, 'watch', watchRow('died', `mcp:${id}`, `MCP server ${label}`, redact(words), last ? { last } : {}) as unknown as Record<string, unknown>);
      }
    },
  });
  const labelOf = (m: LoadedMod, raw: Record<string, unknown>) => (typeof raw.label === 'string' ? raw.label : m.id);
  /** The `triggers` of a data mod's manifest (`validate` keeps them to 1 to 20 short lines); none when absent. */
  const triggersOf = (raw: Record<string, unknown>) => (Array.isArray(raw.triggers) ? { triggers: raw.triggers.filter((w): w is string => typeof w === 'string') } : {});
  const mcpServers = (): McpServer[] => mods.registry.ids('mcp-server').flatMap((id) => {
    const m = mods.registry.get<LoadedMod>('mcp-server', id);
    const raw = isObject(m?.manifest) ? m.manifest : undefined;
    if (!m || !raw || raw.paths !== undefined || (typeof raw.command !== 'string' && typeof raw.url !== 'string')) return [];   // a finder never runs
    return [{
      id, label: labelOf(m, raw),
      ...(typeof raw.command === 'string' ? { command: raw.command } : {}),
      // The address, transport and headers as written, holes kept: the pool fills them when a connection opens.
      ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
      ...(raw.transport === 'http' || raw.transport === 'sse' ? { transport: raw.transport } : {}),
      ...(isObject(raw.headers) ? { headers: raw.headers as Record<string, string> } : {}),
      ...(isObject(raw.env) ? { env: raw.env as Record<string, string> } : {}),
      ...(Array.isArray(raw.keys) ? { keys: raw.keys.flatMap((k) => (isObject(k) && typeof k.env === 'string' ? [k.env] : [])) } : {}),
      ...(typeof raw.timeout === 'number' ? { timeout: raw.timeout } : {}),
      ...(Array.isArray(raw.tools) ? { tools: raw.tools.filter((t): t is string => typeof t === 'string') } : {}),
      ...triggersOf(raw),
    }];
  });
  // The state words of a row (`ModEnv.status`): a server from the pool, a hook by its count. Any other mod has none.
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function modStatus(m: LoadedMod): { text: string; tone: string; tools?: string[] } | undefined {
    const noStart = channelFailed.get(m.id);
    if (noStart !== undefined) return { text: `The chat channel did not start: ${noStart}.`, tone: 'warn' };
    if (m.kind === 'channel') {
      const live = channels.get(m.id);
      try {
        const s = live?.running ? live.channel?.status?.() : undefined;
        return s && { text: redact(s.text), tone: s.tone };
      } catch { return undefined; }
    }
    if (m.kind === 'hook') { const h = isObject(m.manifest) ? m.manifest.hooks : undefined; return Array.isArray(h) ? { text: plural(h.length, 'hook'), tone: 'ok' } : undefined; }
    if (m.kind !== 'mcp-server' || (isObject(m.manifest) && m.manifest.paths !== undefined)) return undefined; // a finder (`paths`) is never started
    // A refused manifest (a bad id, no trust yet) never reaches the pool: its row must not say it will start (bench: `davinci_resolve` said "Starts with a chat" and never ran).
    if (m.problems.length) return { text: 'Will not start: see the problem', tone: 'warn' };
    const s = mcpPool.status(m.id);
    if (s.state === 'running') return { text: `Running · ${plural(s.tools, 'tool')}`, tone: 'ok', tools: s.names };
    if (s.state === 'failed') return { text: `${s.ran ? 'Stopped' : 'Failed to start'}: ${s.words}`, tone: 'warn' };
    if (s.state === 'needs-key') return { text: 'Needs a key', tone: 'warn' };
    return { text: 'Starts when needed', tone: 'ok' };
  }
  const syncMcp = () => mcpPool.sync(mcpServers());
  void syncMcp();
  // A reload (an Add, a Remove, a switch, a trust) can change the set: stop what is gone or changed. The old method comes back at close.
  const reloadMods = mods.reload;
  if (reloadMods) mods.reload = async () => { const problems = await reloadMods.call(mods); await syncMcp(); await dropChannels(); channelsChanged(); return problems; };
  // The folders a chat opened a server in: released when no open chat is left in one (as memory stops what no open chat uses).
  const mcpFolders = new Set<string>();
  const mcp: NonNullable<SessionDeps['mcp']> = {
    open: (cwd) => { mcpFolders.add(cwd); mcpPool.open(cwd); },
    tools: (cwd) => { mcpFolders.add(cwd); return mcpPool.tools(cwd); },
    one: (cwd, serverId, signal) => { mcpFolders.add(cwd); return mcpPool.one(cwd, serverId, signal); },
    starting: (cwd) => mcpPool.starting(cwd),
    call: (cwd, name, input, signal) => mcpPool.call(cwd, name, input, signal),
    release: async () => {
      const open = new Set(openCwds().map(norm));
      await Promise.all([...mcpFolders].filter((f) => !open.has(norm(f))).map((f) => { mcpFolders.delete(f); return mcpPool.release(f); }));
    },
  };
  // W24 hooks, W47: every hook of the mods that are on and trusted (hooks.ts: in-process first, then command hooks), read at each use so a reload counts.
  const hookList = (): Hook[] => hookListOf(mods, o.dir, routeHost);
  const restore = createRestore({ home: o.dir, env: children, settings: () => readRestore(o.store) });
  // The project's confirmed check lives in a setting keyed by the folder (a hash, as the memory folder answer is).
  const checkKey = (cwd: string) => `check.${createHash('sha256').update(folderKey(cwd)).digest('hex').slice(0, 12)}`;
  const checkMods = () => checkModsOf(mods);
  const savedCheck = (cwd: string): ProjectCheck | undefined => {
    const v = o.store.getSetting(checkKey(cwd));
    return isObject(v) && typeof v.at === 'number' ? v as unknown as ProjectCheck : undefined;
  };
  const safety: NonNullable<SessionDeps['safety']> = {
    restore,
    check: savedCheck,
    pinsMoved: (cwd) => { const c = savedCheck(cwd); return c?.pins ? movedPins(cwd, c.pins) : undefined; },
    repin: (cwd) => { const c = savedCheck(cwd); if (c?.command) o.store.putSetting(checkKey(cwd), { ...c, at: Date.now(), pins: pinsFor(cwd, checkMods(), c.command) }); },
    runCheck: (command, x) => runCheck(command, { cwd: x.cwd, env: children, timeoutMs: readSetting(o.store, 'check.timeoutMs'), signal: x.signal, redact }),
    afterJob: () => readSetting(o.store, 'check.afterJob'),
    on: () => readSetting(o.store, 'restore.on'),
  };
  const loopTools: Array<{ name: string; description: string; words?: string | undefined }> = [...TOOLS, ...AGENT_TOOL_SPECS];
  const wordSources: WordSources = {
    protocolWords: (provider) => {
      const m = mods.registry.get<LoadedMod>('provider', provider)?.manifest as ProviderManifest | undefined;
      return (m && mods.registry.get<Protocol>('protocol-impl', m.protocol))?.toolWords;
    },
    // a built-in tool, then a mod's own words for its tool, then the memory's
    loopText: (tool) => loopTools.find((x) => x.name === tool)?.description ?? mcpPool.describe(tool) ?? memory?.toolText('', tool),
    loopWords: (tool) => loopTools.find((x) => x.name === tool)?.words ?? mods.registry.get<RegisteredTool>('tool-impl', tool)?.spec.words,
  };
  const flowDeps = { restore, store: o.store, keepDays: () => readRestore(o.store).keepDays };
  /** A throw inside the restore flow is a plain 500, never a hung request. */
  const flow = async (act: () => Promise<Reply>): Promise<Reply> => {
    try { return await act(); } catch { return fail(500, 'Reins could not finish that. Look at the folder, then try again.'); }
  };  const machine = o.machine ?? createSampler({
    clock: Date.now, cpus: realCpus, freeBytes: os.freemem, totalBytes: os.totalmem,
    listApps: () => listRunning(children), wantApps: () => readSetting(o.store, 'jobs.limitApps').length > 0, caseless: process.platform === 'win32',
  });
  // A runner's group caps fill `jobs.groups`; the owner's setting wins.
  const suggested = (): Record<string, number> => Object.assign({}, ...mods.registry.ids('runner-impl').map((id) => mods.registry.get<Runner>('runner-impl', id)?.suggests));
  const queue = createJobQueue({ limits: () => { const s = readJobSettings(o.store); return { ...s, groups: { ...suggested(), ...s.groups } }; }, sample: () => machine.read() });
  // One job per repo (start, merge, clean). The key is claimed in the same tick as the busy check, so nothing awaits between the two.
  const jobs = new Map<string, Promise<void>>();
  const stopJobs = new AbortController();
  // A fence run, or auto-approve on, answers Start / Wait itself: its installs and gates do not ask (a lane job has no single owner session).
  const runDeps = (id: string): RunDeps => ({
    env: children, signal: stopJobs.signal, save: (p) => { o.store.patchParallel(id, p); if (p.phase === 'done' || p.phase === 'failed') parallelEnded(id); },
    job: (j) => queue.add({ ...j, signal: stopJobs.signal, auto: () => { const r = o.store.listParallel().find((x) => x.id === id); return r?.approve === 'fence' || readSetting(o.store, 'autoApprove'); } }),
    runner: (rid) => mods.registry.get<Runner>('runner-impl', rid),
  });
  /**
   * W58: the chat that started a run hears how it ended. A failure is a red row and, once the chat is idle, a message to the agent; a run that is done
   * is a row only. Every end goes through `save` (`startJob` too); `interrupted` stays with the Resume card.
   */
  const parallelEnded = (id: string) => {
    const run = o.store.listParallel().find((x) => x.id === id);
    const job = run?.job;
    const owner = job?.owner;
    if (!run || !job || !owner || closingNow || !sessions.has(owner)) return;
    const name = `The parallel run "${run.title}"`;
    if (run.phase === 'done') {
      const not = job.notMerged.map((x) => x.name);
      chatRow(owner, 'note', { text: redact(`${name} is done: ${job.merged.length} merged.${not.length ? ` Not merged: ${not.join(', ')}.` : ''}`) });
      return;
    }
    const unstartedEnd = job.words === STOPPED_BEFORE;   // the person stopped it: nothing to tell the agent
    const first = (job.words ?? '').split('\n')[0]!;
    const words = redact(unstartedEnd ? `${name} was stopped before the tasks started.` : `${name} failed.${first ? ` ${first}` : ''}`);
    chatRow(owner, 'watch', watchRow('died', `run:${id}`, name, words) as unknown as Record<string, unknown>);
    if (unstartedEnd) return;
    pendingCaps.set(owner, [...(pendingCaps.get(owner) ?? []), words]);
    flushCaps(owner);
  };
  /** Claims the repo in this tick, or undefined when it is taken. The returned function releases it; `close()` waits for the promise. */
  const claim = (repo: string) => {
    const k = norm(repo);
    if (jobs.has(k)) return undefined;
    let release!: () => void;
    jobs.set(k, new Promise<void>((done) => { release = () => { jobs.delete(k); done(); }; }));
    return release;
  };
  /** Runs a job in the background. An error ends the run as `failed` with its words; a server stop leaves the phase as it was. */
  function startJob(id: string, release: () => void, work: () => Promise<void>) {
    void work().catch((e) => {
      if (stopJobs.signal.aborted) return;
      runDeps(id).save({ phase: 'failed', job: { words: e instanceof Error ? e.message : String(e) } });
    }).finally(release);
  }
  // `taskEnded` and `unstarted` are declared below; the wave first calls them after boot. The lane takes only a task with an end row: an idle task with none never started, and Resume all brings it back (Merge calls it never ran).
  const endOf = (sessionId: string) => lastEnd(o.store.readLog(sessionId));
  const unstartedOf = (run: Run) => run.tasks.flatMap((t) => (unstarted(run, t) ? [t.name] : []));
  const fix: FixDeps = {
    limits: () => ({ fixTries: readSetting(o.store, 'jobs.fixTries'), redirects: readSetting(o.store, 'jobs.redirects') }),
    stall: () => readSetting(o.store, 'jobs.stall'),
    rounds: () => readSetting(o.store, 'parallel.fixRounds'),
    gaveUp: (run, _task, note) => {
      const owner = run.job?.owner;
      if (!owner || closingNow || !sessions.has(owner)) return;
      pendingCaps.set(owner, [...(pendingCaps.get(owner) ?? []), note]);
      flushCaps(owner);
    },
    auto: (run) => run.approve === 'fence' || readSetting(o.store, 'autoApprove'),
    capWords: (sessionId) => capWords(o.store, sessionId),
    redact: (s) => (o.redactor ? o.redactor.redact(s) : s),
    send: (sessionId, text) => {
      const s = sessions.get(sessionId);
      if (!s) return 'The task session is gone.';
      const a = s.message(text, [], 'reins');
      return a.ok ? undefined : a.error;
    },
    plan: (run, t, text, planner) => planOf(run, t, text, planner),
    reply: (sessionId) => {
      const rows = o.store.readLog(sessionId);
      const from = rows.map((r) => r.type).lastIndexOf('message');
      const after = rows.slice(from + 1);
      if (!after.some((r) => r.type === 'run_finished')) return '';
      return String((after.filter((r) => r.type === 'turn_ended').at(-1)?.data as { text?: unknown } | undefined)?.text ?? '');
    },
    over: (sessionId) => { const s = sessions.get(sessionId); return !s || s.status() === 'idle' || s.status() === 'closed'; },
    ask: (sessionId, q) => sessions.get(sessionId)?.question({ kind: 'gate', ...q }) ?? Promise.resolve(null),
  };
  const wave = createWave({ store: o.store, deps: runDeps, endOf, fix, ended: (sessionId) => taskEnded(sessionId) && endOf(sessionId) !== undefined, unstarted: unstartedOf, claim, spawn: startJob, poke: () => queue.poke() });
  // W40 spec 2.9: the one Undo path of what Reins changed about itself, and `/learned`.
  const undoLearned = (id: string) => undoChange(o.dir, id, { applyBatch: (cwd, ops) => deps.memoryFiles!.apply(cwd, ops), markChat: (session, seq, words) => chatRow(session, 'note', { text: words, undid: seq }) });
  const learnedCommand = async (s: Session, code: string): Promise<void> => {
    const say = (text: string) => chatRow(s.id, 'note', { text: redact(text) });
    if (!code) {
      say(learnedList(listChanges(o.dir).map((c) => ({ code: c.code, at: c.at, what: c.what, by: c.by, kind: c.kind, signal: c.why?.signal, quote: c.why?.quote, undone: c.undone !== undefined })), Date.now()));
      return;
    }
    const hit = findByCode(o.dir, code);
    if (!hit) { say(matchCode(o.dir, code).length > 1 ? TWO_CODES : unknownCode(code)); return; }
    const r = await undoLearned(hit.id);
    if ('refused' in r) say(r.refused);
    else if (hit.chat.session !== s.id) say(r.undone); // the chat it came from has the line already
  };
  const holds = createHolds();
  // W55: every model call goes in the usage table; the ones the open turn will pay for are the live figure too.
  const calls = createLiveCalls((t) => (o.redactor ? o.redactor.redact(t) : t));
  // W66: the reply each chat is writing now, whole, so a page that connects in the middle gets its start too. Its row takes its place.
  const said = new Map<string, string>();
  const saidSubs = new Set<(chat: string, text?: string) => void>();
  const saying = (chat: string, piece?: string) => {
    if (piece !== undefined) said.set(chat, (said.get(chat) ?? '') + piece);
    else if (!said.delete(chat)) return;
    for (const f of saidSubs) f(chat, piece);
  };
  const counted = (c: ChatCall) => {
    const { used: _u, window: _w, joins: _j, ...row } = c;
    o.store.addCalls([{ ...row, sure: true }]);
    // A side call of an idle chat (a tool the owner clicked) has no turn that would take its cost off again.
    if (c.chat !== undefined && sessions.get(c.chat)?.status() !== 'idle') calls.call(c);
    const man = mods.registry.get<LoadedMod>('provider', c.provider)?.manifest as ProviderManifest | undefined;
    // The catalog's own file age holds this to once an hour.
    if (catalog && man?.catalog && unknownModel(man, c.model, catalog.models(man.catalog))) void catalog.refresh(3_600_000);
  };
  let backfill: ReturnType<typeof startBackfill> | undefined = undefined;   // set once the server listens; `close` may run before
  /** W58: a row the store dropped (a full disk) is said once per server run, in the chat that lost it. */
  let diskSaid = false;
  const diskFull = (id: string) => {
    if (diskSaid || !o.store.droppedLogs()) return;
    diskSaid = true;
    deps.onRow?.(o.store.appendLog(id, { type: 'watch', data: watchRow('died', 'history', 'Chat history', "This chat's history cannot be saved. The work goes on, but these rows will be gone after a restart.") }));
  };
  // W33 D3: the background registry. Its rows go in the chat like a note; an item that ends wakes its chat (below).
  const chatRow = (id: string, type: string, data: Record<string, unknown>) => { if (sessions.has(id)) deps.onRow?.(o.store.appendLog(id, { type, data })); };
  /** W34 D8: the role's words once per chat (the chat's own role and the job's can say the same thing). */
  const noteOnce = (id: string, text: string) => { if (!o.store.readLog(id).some((r) => r.type === 'note' && (r.data as { text?: unknown } | null)?.text === text)) chatRow(id, 'note', { text }); };
  const pendingWakes = new Map<string, BgItem[]>();
  let closingNow = false;
  /** Sends what ended in this chat, as one message the chat answers. Only when the chat is idle with no open question, never as a steer; else it waits for `onIdle`. */
  const flushWakes = (id: string) => {
    const list = pendingWakes.get(id);
    // Parked: the wake waits for Unpark. A chat with an open park item waits for that item's Resume or Dismiss (final review B1).
    if (!list?.length || closingNow || park.parked() || park.cut(id)) return;
    const s = sessions.get(id);
    if (!s || s.status() === 'closed') { pendingWakes.delete(id); if (s) chatRow(id, 'note', { text: `Background ${list.map((i) => i.id).join(', ')} ended. This chat is closed, so it was not woken.` }); return; }
    if (s.status() !== 'idle' || s.open().length) return;
    pendingWakes.delete(id);
    const ack = s.message(wakeWords(list), [], 'reins');
    if (!ack.ok) chatRow(id, 'note', { text: `Background ${list.map((i) => i.id).join(', ')} ended, but the chat could not take the message: ${ack.error}` });
  };
  const wakeWords = (list: BgItem[]) => redact(wakeText(list, (i) => background.tail(i.id, 2000), (i) => { try { return fs.readFileSync(i.log, 'utf8'); } catch { return ''; } }));
  /** W56: what ended while this chat is in a turn, taken off the wake queue and handed to that turn after its tool round. */
  const wrapAsks = new Set<string>();   // W66: the chats whose agent is still to be told that Reins is parking
  const tells = new Map<string, string[]>();   // W67: what park has to tell a chat's agent
  const endedWork = (id: string): string[] => {
    const told = tells.get(id);
    if (told) { tells.delete(id); return told; }
    if (wrapAsks.delete(id) && (park.parked() || park.cut(id))) return ['[Reins] The user pressed Park. Background work was stopped. Start nothing new: end your turn now with a short message that says what is done, what is half done, and the exact next step. You go on from it when the user presses Resume. The turn is cut if you take longer than a minute.'];
    const list = pendingWakes.get(id);
    if (!list?.length || closingNow || park.parked() || park.cut(id)) return [];
    pendingWakes.delete(id);
    chatRow(id, 'note', { text: `Background ${list.map((i) => i.id).join(', ')} ended. ${list.length === 1 ? 'Its result' : 'Their results'} went to the agent in this turn.` });
    return [wakeWords(list)];
  };
  /** The notes of copies the fix loop gave up on, per owner chat. Sent as one message when the chat is idle, like a background wake. */
  const pendingCaps = new Map<string, string[]>();
  const flushCaps = (id: string) => {
    const list = pendingCaps.get(id);
    if (!list?.length || closingNow || park.parked() || park.cut(id)) return;
    const s = sessions.get(id);
    if (!s || s.status() === 'closed') { pendingCaps.delete(id); return; }
    if (s.status() !== 'idle' || s.open().length) return;
    pendingCaps.delete(id);
    const ack = s.message(redact(list.join('\n\n')), [], 'reins');
    if (!ack.ok) chatRow(id, 'note', { text: `A parallel copy needs a decision, but the chat could not take the message: ${ack.error}` });
  };
  const background = createBackground({
    log: chatRow,
    onEnd: (item) => {
      if (closingNow || item.stoppedBy === 'close' || !sessions.has(item.sessionId)) return;
      if (item.stoppedBy) { chatRow(item.sessionId, 'note', { text: `Background ${item.id} was stopped.` }); return; }
      if (readSetting(o.store, 'bg.wake') === false) { chatRow(item.sessionId, 'note', { text: `Background ${item.id} ended. Waking the chat is off (bg.wake), so nothing was sent.` }); return; }
      pendingWakes.set(item.sessionId, [...(pendingWakes.get(item.sessionId) ?? []), item]);
      flushWakes(item.sessionId);
    },
    maxMinutes: () => readSetting(o.store, 'bg.maxMinutes') as number,
  });
  /** W57: an edit replaced the message that started these items, so a result still waiting to wake the chat is not sent. */
  const dropWakes = (id: string, items: string[]) => {
    const left = (pendingWakes.get(id) ?? []).filter((i) => !items.includes(i.id));
    if (left.length) pendingWakes.set(id, left);
    else pendingWakes.delete(id);
  };
  const deps: SessionDeps = { dropWakes, holds, background, endedWork, onIdle: (id) => { wrapAsks.delete(id); flushWakes(id); flushCaps(id); }, parkChat: (id) => park.parkChat(id), wrote: (id) => park.wrote(id), toResume: (id) => park.parked() || park.cut(id), parked: () => (park.parked() ? PARKED_WORDS : undefined), kinds: () => kindVersions(mods), store: o.store, makeEngine: (a) => o.makeEngine({ ...a, settings }), dir: o.dir, env: children, ...(o.redactor ? { redactor: o.redactor } : {}), describeModel, describeEffort, providers: checkEnvFrom(mods, { env: o.env ?? process.env, home: o.dir }, catalogModels), consent: asks, origin: (provider) => providerOrigin(mods, provider), generation: (provider) => providerGeneration(mods, provider), agents: { style: () => activeStyle(mods.registry), defaultModel: (provider) => providers.find((pr) => pr.id === provider)?.defaultModel, peers: (sid) => runOfSession(o.store, sid)?.tasks.map((t) => t.sessionId) ?? [sid] }, onRow: (row) => { if (row.type === 'message' && (row.data as { role?: string; by?: string }).role === 'user' && (row.data as { by?: string }).by !== 'reins') park.wentOn(row.sessionId); if (row.type === 'answer' && !(row.data as { by?: string }).by && !park.parked()) park.answered(row.sessionId); for (const f of subs) f(row); calls.row(row); diskFull(row.sessionId); }, onCall: (c) => counted(c), onText: saying, parallel: parallelSeam(o.store, queue, wave) };
  if (memory) deps.memory = memory;

  // W48: park and resume. Parked lives in memory only (review B4); park.json holds the items.
  const parkSubs = new Set<() => void>();
  const pinSubs = new Set<() => void>();   // W57: the open streams, for the `chats` event
  const ackOf = (a: Ack | undefined): ParkAck => (!a ? { ok: false, status: 404, error: 'The chat is gone.' } : a.ok ? { ok: true } : { ok: false, status: a.code, error: a.error });
  // A jobs file that cannot be read right now is empty here, never a throw; nothing is written from this.
  const jobsNow = () => { try { return readJobs(o.dir).jobs; } catch { return []; } };
  const OPEN_PHASES = (ph: string | undefined) => ph !== 'done' && ph !== 'failed' && ph !== 'interrupted';   // as recover reads them
  const park = createPark({
    dir: o.dir,
    now: Date.now,
    ...(o.parkPollMs ? { pollMs: o.parkPollMs } : {}),
    sessions: () => [...sessions.values()].map((s) => ({ id: s.id, title: s.info().title ?? '', cwd: s.info().cwd, status: s.status(), asks: s.open().map((q) => q.kind) })),
    rows: (id) => o.store.readLog(id),
    row: chatRow,
    stopCard: (id) => { sessions.get(id)?.parkStop(park.stopText); },
    stopBackground: (why, only) => background.stopAll(why, only),
    tell: (id, text) => { tells.set(id, [...(tells.get(id) ?? []), redact(text)]); },
    askWrapUp: (id) => { wrapAsks.add(id); },
    dropWrapUp: (id) => wrapAsks.delete(id),
    // A scheduled run still going (the chat of an old run that the owner talks in now is a plain chat).
    scheduled: (id) => jobsNow().some((j) => j.runs.some((r) => r.sessionId === id && (r.status === 'running' || r.status === 'needs-you'))),
    parallelOf: (id) => o.store.listParallel().find((r) => OPEN_PHASES(r.phase) && r.tasks.some((t) => t.sessionId === id))?.id,
    scheduler: {
      stop: () => scheduler?.stop(),
      // Unpark: the scheduler goes on, and the wakes that waited are sent.
      start: () => { scheduler?.start(); for (const id of new Set([...pendingWakes.keys(), ...pendingCaps.keys()])) { flushWakes(id); flushCaps(id); } },
    },
    message: (id, text) => ackOf(sessions.get(id)?.message(text, [], 'reins')),
    resumeRun: (id, rid) => {
      const s = sessions.get(id);
      if (!s) return ackOf(undefined);
      const q = s.status() === 'waiting' ? openResume(o.store.readLog(id)) : undefined;
      return ackOf(q ? s.answer(q, 'resume') : resumeAnswered(s, rid));
    },
    resumeParallel: (pid) => {
      const run = o.store.listParallel().find((r) => r.id === pid);
      if (!run) return { ok: false, status: 404, error: 'That parallel run is gone.' };
      // A task's run detached by a restart asks again at its park pause: the click already said resume (final review B5).
      const r = resumeParallel(run, resumeAnswered);
      if (r.status !== 200) return { ok: false, status: r.status, error: (r.body as { error?: string }).error ?? 'The run could not resume.' };
      // Final review B4: a Resume that resumed no task did nothing, so the item stays open.
      const results = (r.body as { results: Array<{ result: string }> }).results;
      return results.some((x) => x.result === 'resumed') ? { ok: true } : { ok: false, status: 409, error: 'Nothing in this parallel run could resume. Open it to merge or check it again.' };
    },
    // Review B12: the runs since this boot that fired late (past their grace) or were missed.
    missed: (since) => jobsNow().flatMap((j) => j.runs.filter((r) => r.at >= since && (r.caughtUp || r.status === 'missed')).map((r): Missed => ({ job: j.id, name: j.name, at: r.at, done: r.caughtUp ? 'ran once now' : 'skipped' }))),
    redact,
    changed: () => { for (const f of parkSubs) f(); },
    settled: (id) => { flushWakes(id); flushCaps(id); },
  });
  // The plain server's login item; the desktop app keeps its own (it calls login-plain to take this one away).
  const inDesktop = !o.login && !!process.versions.electron;
  const loginDeps = (): LoginDeps => ({
    node: process.execPath, cli: fileURLToPath(new URL('./cli.js', import.meta.url)), dir: o.dir, home: path.dirname(o.dir),
    ...(o.login ?? {
      platform: process.platform,
      fs: { mkdir: (d: string) => fs.mkdirSync(d, { recursive: true }), write: (f: string, t: string) => fs.writeFileSync(f, t), rm: (f: string) => fs.rmSync(f, { force: true }) },
      run: (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { windowsHide: true, encoding: 'utf8' }); return { status: r.status, ...(r.error ? { error: r.error.message } : r.status ? { error: (r.stderr || '').trim().slice(0, 200) } : {}) }; },
    }),
  });

  /** `/api/park`: the state, park, one item's Resume or Dismiss, Dismiss all, and the plain login item. */
  async function parkApi(req: http.IncomingMessage, sub: string): Promise<Reply> {
    if (req.method === 'GET' && sub === '') return ok(hide(park.view()));
    if (req.method !== 'POST') return fail(404, 'Not found.');
    const r = await parse(req);
    if ('fail' in r) return r.fail;
    const b = r.b as Record<string, unknown>;
    if (sub === '') {
      if (b.open !== undefined && !(Array.isArray(b.open) && (b.open as unknown[]).every(str))) return fail(400, 'open must be a list of chat ids.');
      if (b.only !== undefined && !(str(b.only) && sessions.has(b.only))) return fail(404, 'The chat is gone.');
      return ok(hide(park.park({ ...(b.only !== undefined ? { only: b.only as string } : {}), auto: b.auto === true, ...(b.open ? { open: b.open as string[] } : {}) }).state));
    }
    if (sub === 'unpark') return ok(hide(park.unpark()));
    if (sub === 'dismiss-all') return ok(hide(park.dismissAll()));
    if (sub === 'login-plain') {
      if (typeof b.on !== 'boolean') return fail(400, 'on must be true or false.');
      const done = applyLogin(b.on, loginDeps());
      return ok(done.ok ? { ok: true } : { ok: false, note: done.note });
    }
    const item = /^items\/(.+)$/.exec(sub);
    if (item) {
      if (b.act !== 'resume' && b.act !== 'dismiss') return fail(400, "act must be 'resume' or 'dismiss'.");
      let key: string;
      try { key = decodeURIComponent(item[1]!); } catch { return fail(400, 'Bad item key.'); }
      const a = park.act(key, b.act);
      return a.ok ? ok(hide(a.state)) : fail(a.status ?? 409, a.error ?? 'The item could not be done.');
    }
    return fail(404, 'Not found.');
  }
  // A cold memory start takes longer than a reply waits: start it now for the folders used last (often a Discord or app message comes first).
  if (memory) {
    const recent = [...new Set(o.store.listSessions().sort((a, b) => b.updatedAt - a.updatedAt).map((r) => r.cwd))].slice(0, 2);
    for (const cwd of recent) if (fs.existsSync(cwd)) memory.warm(cwd);
  }
  deps.mcp = mcp;
  deps.hooks = hookList;
  if (o.learnIdleMs !== undefined) deps.learnIdleMs = o.learnIdleMs;
  // The memory files (W14): the block read at an engine open, the tool's batch, and the one-time move of old preferences into the project file.
  const fileBudgets = () => { const c = readMemory(o.store); return { user: c.userTokens, project: c.projectTokens }; };
  const fileGit = (cwd: string, args: string[]) => git(cwd, args, noSave);
  deps.memoryFiles = {
    block: (cwd) => readBlock({ dir: o.dir, cwd, redact, budgets: fileBudgets() }),
    apply: (cwd, ops) => applyBatch({ dir: o.dir, cwd, ops, has: (s) => !!o.redactor?.has(s), budgets: fileBudgets(), hardCap: readMemory(o.store).hardCap, git: fileGit }),
    move: async (cwd) => {
      if (!memory) return undefined;
      const file = projectPath(cwd);
      try { fs.lstatSync(file); return undefined; } catch { /* no file yet: look at the old preferences */ }
      const key = await memory.storeOf(cwd);
      const done = `memory.moved.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
      if (o.store.getSetting(done) === true) return undefined;
      const prefs = o.store.listPrefs(key, false);
      if (prefs.length === 0) return undefined;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (!under(norm(canon(path.dirname(file))), norm(canon(cwd)))) return undefined;   // a link that leads out of the folder
        fs.writeFileSync(file, moveLines(prefs.map((p) => redact(p.text)), new Date().toISOString().slice(0, 10)), { flag: 'wx' });
      } catch { return undefined; }
      await ensureExclude(cwd, fileGit);
      o.store.putSetting(done, true);
      return `Moved ${prefs.length} preferences of this project into .reins/MEMORY.md; edit .reins/MEMORY.md to clean them.`;
    },
  };
  deps.safety = safety;
  // The chat limit reaches Reins' own loop only for a model with a price (the loop refuses a limit it cannot hold).
  deps.priced = (provider, named) => {
    const man = mods.registry.get<LoadedMod>('provider', provider)?.manifest as ProviderManifest | undefined;
    const name = named ?? man?.defaultModel;
    return !!man && name !== undefined && !!priceOf(man.catalog && catalogModels ? withCatalog(man, name, catalogModels(man.catalog)) : man, name);
  };
  // W40: the learn pass picks a cheap model from the same catalog the picker reads; no new fetch.
  deps.learnPrices = (provider, named) => {
    const man = mods.registry.get<LoadedMod>('provider', provider)?.manifest as ProviderManifest | undefined;
    const view = providers.find((p) => p.id === provider);
    const list = view ? catalogOf(view) : [];
    const name = named ?? man?.defaultModel;
    const chat = name === undefined ? undefined : (man && priceOf(man, name)) || list.find((m) => m.id === name)?.price;
    return { catalog: list.filter((m) => !hasHiddenChars(m.id)), ...(chat ? { chat: { input: chat.input, output: chat.output } } : {}) };
  };
  // The lane (job notes): built only when asked for and a memory service exists. Each pass is nobody's reply to wait for (`SessionDeps.auto`).
  let lanes: AutoLane[] = [];
  if (o.autoMemory && memory) {
    const jobs = createAutoJobs({ store: o.store, memory, core: () => readMemory(o.store), red: redact });
    lanes = [jobs];
    deps.auto = { idle: (i) => { for (const l of lanes) l.idle(i); } };
  }
  deps.toolWords = (provider, tool, input) => toolWords(wordSources, provider, tool, input, { redact });
  // The agent's tools (W13): what a chat needs of the server, as closures. Not given to a parallel task's session (the session checks `fenced`).
  /** What a playbook does, in one line of at most 160 characters: its `task`, else its first prompt line. */
  const purposeIn = (text: string): string | undefined => {
    const line = parseWorkflow(text).workflow?.task ?? /^> (.*)$/m.exec(text)?.[1];
    return line?.replace(/\s+/g, ' ').trim().slice(0, 160) || undefined;
  };
  const usdIn = (text: string) => { const m = /budget:\s*\{[^}]*\busd:\s*([0-9.]+)/.exec(text); return m ? Number(m[1]) : undefined; };
  const runById = (rid: string) => o.store.listParallel().find((r) => r.id === rid);
  deps.workRules = (provider) => {
    const man = mods.registry.get<LoadedMod>('provider', provider)?.manifest as ProviderManifest | undefined;
    return man ? guidanceOf(mods, man.protocol, 'work') : undefined;
  };
  // ponytail: the rule format is the job-rules mod's (as drive.ts:281); a second format would make this a mod hook.
  deps.projectRules = (cwd, worker) => { const r = projectRules(cwd, worker); return { ...r, text: redact(r.text) }; };
  const skillAsk = (cwd: string) => ({ home: o.dir, cwd, sources: skillSourcesOf(mods), env: o.env ?? process.env });
  deps.agentTools = {
    repoOf: async (cwd) => { const r = await repoFor(cwd); return 'repo' in r ? r.repo : undefined; },
    preview: (cwd, spec) => previewRun({ cwd, spec }),
    start: (cwd, spec, owner) => startRun({ cwd, spec, ...(owner ? { owner } : {}) }),
    stopRun: (rid) => { const r = runById(rid); if (r) stopRun(r); },
    openRunOn: (repo) => openRunOn(o.store.listParallel(), repo)?.id,
    phase: (rid) => runById(rid)?.phase,
    guidance: (provider) => {
      const man = mods.registry.get<LoadedMod>('provider', provider)?.manifest as ProviderManifest | undefined;
      return man ? guidanceOf(mods, man.protocol) : undefined;
    },
    mcpLabels: () => mcpServers().map((s) => s.label),
    // W32: the tools of the tool mods, read from the registry on each call (a reload swaps it in place).
    tools: () => mods.registry.list<RegisteredTool>('tool-impl'),
    loaded: (kind) => mods.registry.list<LoadedMod>(kind),
    // What the chat's model takes in a tool result: the model's own list, else the provider's, else the protocol's (as the loop engine reads it).
    resultAccepts: (provider, model) => {
      const man = mods.registry.get<LoadedMod>('provider', provider)?.manifest as ProviderManifest | undefined;
      if (!man || isWire(man)) return [];
      const proto = mods.registry.get<LoadedMod>('provider', man.protocol)?.manifest as ProtocolManifest | undefined;
      const info = man.models.find((m) => m.id === (model ?? man.defaultModel));
      return (info?.accepts ?? man.accepts ?? proto?.accepts ?? {}).result ?? [];
    },
    // The enabled block mods (data, so a custom block mod appears); the loader's block items and the counts line read them. Condition mods are not listed.
    blocks: () => mods.registry.list<LoadedMod>('step').filter((m) => (m.manifest as { provides?: { steps?: string[] } } | undefined)?.provides?.steps !== undefined).map((m) => { const mf = m.manifest as { label?: string; description?: string; view?: { kind?: string } }; return { id: mf.view?.kind ?? m.id, label: mf.label ?? m.id, description: mf.description ?? '' }; }),
    templates: () => listTemplates(mods).map((t): Playbook => {
      const text = templateText(mods, t.id);
      const usd = 'text' in text ? usdIn(text.text) : undefined;
      const purpose = t.description.replace(/\s+/g, ' ').trim().slice(0, 160);
      const raw = mods.registry.get<LoadedMod>('template', t.id)?.manifest;
      const skills = 'text' in text ? skillsIn(text.text) : [];
      return { id: t.id, label: t.label, ...(purpose ? { purpose } : {}), get steps() { return 'text' in text ? stepsIn(text.text) : undefined; }, ...(skills.length ? { skills } : {}), ...(t.broken ? { broken: t.broken } : {}), ...(t.needs ? { needs: t.needs } : {}), ...(usd !== undefined ? { usd } : {}), ...(isObject(raw) ? triggersOf(raw) : {}) };
    }),
    templateText: (tid) => templateText(mods, tid),
    skills: (cwd) => findSkills({ ...skillAsk(cwd), ttl: 1000 }),
    ready: (cwd) => Promise.race([warmSkills(skillAsk(cwd)), new Promise<void>((r) => setTimeout(r, 1500).unref())]),
    workflows: (cwd) => {
      const list = plainWorkflows(cwd);
      const mine = list.map((w) => {
        let usd: number | undefined;
        let purpose: string | undefined;
        let text = '';
        let skills: string[] = [];
        try { text = fs.readFileSync(w.path, 'utf8'); usd = usdIn(text); purpose = purposeIn(text); skills = skillsIn(text); } catch { /* unreadable: no budget known */ }
        const bad = w.diagnostics.find((d) => d.severity === 'error')?.message;
        const files = savedFiles(w.path);
        return { id: w.name, path: w.path, ...(purpose ? { purpose } : {}), get steps() { return stepsIn(text); }, ...(hasGate(text) ? { gated: true as const } : {}), ...(skills.length ? { skills } : {}), ...(files.length ? { files } : {}), ...(bad ? { broken: bad } : {}), ...(usd !== undefined ? { usd } : {}) };
      });
      // A skill folder's playbook is one item for the agent: its id is the skill name, its know-how is read through `readSkill` (the `skill` mark). `disable-model-invocation` keeps it from the agent.
      const skilled = skillPlaybooks(cwd, list).filter((s) => !s.userOnly).map((s) => {
        let usd: number | undefined;
        let skills: string[] = [];
        let gated = false;
        try { const text = fs.readFileSync(s.playbook!, 'utf8'); usd = usdIn(text); skills = skillsIn(text); gated = hasGate(text); } catch { /* unreadable: no budget known */ }
        const differs = runFileDiffers(path.dirname(s.playbook!), s.name);
        const bad = loadWorkflow(s.playbook!).diagnostics.find((d) => d.severity === 'error')?.message;
        const files = savedFiles(s.playbook!);
        return { id: s.name, path: s.playbook!, skill: true as const, ...(gated ? { gated } : {}), ...(differs ? { differs } : {}), ...(s.description ? { purpose: s.description } : {}), ...(s.triggers ? { triggers: s.triggers } : {}), ...(skills.length ? { skills } : {}), ...(files.length ? { files } : {}), ...(bad ? { broken: bad } : {}), ...(usd !== undefined ? { usd } : {}) };
      });
      return [...mine, ...skilled];
    },
    writeWorkflow: (cwd, file, text) => writeWorkflow(cwd, o.dir, file, text, true, o.redactor?.has),
  };
  // The skill index of the home folder and the other apps' folders is built now, in the background with async fs; a chat's own project folders are built when it opens (`ready`).
  void warmSkills(skillAsk(o.dir));
  // The lane runs when a task goes idle (the end row is logged before the idle row, so `endOf` already answers).
  subs.add((row) => {
    if (row.type !== 'status' || (row.data as { status?: string }).status !== 'idle') return;
    const r = runOfSession(o.store, row.sessionId);
    if (r?.job?.runBranch) wave.kick(r.id);
  });
  // A message the person sent brings an archived chat back, whatever way it came in (the app, a channel, the CLI). A refused send writes no row.
  subs.add((row) => {
    const d = row.data as { role?: unknown; by?: unknown } | null | undefined;
    if (row.type === 'message' && d?.role === 'user' && !d.by && o.store.getSession(row.sessionId)?.archivedAt !== undefined) o.store.setArchived(row.sessionId, null);
  });
  const busyWords = BUSY_WORDS;
  const CHECK_WORDS = 'A merge check is still running.';
  let engines: Array<{ id: string } & EngineProbe> = [];
  let host = '';
  let origin = '';

  // One probe per installed provider; a probe that throws is that provider's problem line, not the server's failure.
  // Everything a probe says (version, problems, ...) is provider text and may carry a key.
  const hide = <T>(v: T): T => (o.redactor ? o.redactor.redactJson(v) : v);
  const probeNow = (): Promise<Array<{ id: string } & EngineProbe>> => Promise.all(providers.map(async (p) => {
    try {
      return hide({ id: p.id, ...(await o.probe(p.id)) });
    } catch (e) {
      return hide({ id: p.id, installed: false, loggedIn: false, capabilities: { midTurnSteer: 'none' as const, preToolDeny: false, resume: false }, problems: [e instanceof Error ? e.message : String(e)] });
    }
  }));

  const defaultProvider = () => defaultProviderOf(providers, readSetting(o.store, 'defaultProvider'));

  const view = (s: Session) => {
    const r = s.info();
    return {
      id: r.id, cwd: r.cwd, engine: r.engine, model: r.model, effort: r.effort, title: r.title,
      createdAt: r.createdAt, updatedAt: r.updatedAt, status: s.status(), open: s.open(),
      ...(o.store.getSession(r.id)?.archivedAt !== undefined ? { archived: true as const } : {}),
      ...(o.store.getSession(r.id)?.pinnedAt !== undefined ? { pinned: o.store.getSession(r.id)!.pinnedAt } : {}),
    };
  };
  // The picker's view of one session (spec 9.1, 9.3, 9.4): its provider's status, `provider:model`, and where it may switch.
  const providerState = (s: Session): SessionProviderState => {
    const r = s.info();
    const own = providers.find((p) => p.id === r.engine);
    return {
      provider: s.providerStatus(),
      composite: `${r.engine}:${r.model ?? own?.defaultModel ?? ''}`,
      switchTo: providers.filter((p) => deps.providers!.installed(p.id)).map((p) => {
        const why = s.providerRefusal(p.id);
        return { provider: p.id, allowed: why === undefined, ...(why ? { why } : {}) };
      }),
    };
  };
  const statusOf = (id: string): ProviderGroup['status'] => {
    const key = deps.providers!.facts(id)?.key;
    return key === 'missing' ? 'needs-key' : key === 'none' ? 'keyless' : 'installed';
  };
  const groups = (): ProviderGroup[] => providers.filter((p) => deps.providers!.installed(p.id)).map((p) => {
    const consent = providerStatus(modEnv(), p.id, NO_SECRETS)?.consent; // only the consent is used here, not the key
    return { id: p.id, label: p.label, status: statusOf(p.id), ...(consent ? { consent } : {}), models: list(p) };
  });

  /** W34 D8: what a role (or, with `use`, the default role of a use) runs on. Undefined = no map or not mapped: callers do what they did before. `{ words }` = use the chat's model. */
  const roleRun = (role: string | undefined, use?: string): RoleModel | undefined => {
    const id = role ?? (use === undefined ? undefined : roleFor(rolesOf(mods.registry), use));
    if (id === undefined) return undefined;
    return roleModel(id, {
      map: readSetting(o.store, 'roles.map'), chat: defaultProvider()?.id ?? '', installed: deps.providers!.installed,
      usable: (p) => (statusOf(p) === 'needs-key' ? 'it has no login' : undefined), cooling: sharedFallback.cooling,
    }, rolesOf(mods.registry).find((r) => r.id === id)?.label ?? id);
  };

  function create(b: Body): Reply {
    park.wrote('');   // a new chat is the person going on: a park by hand ends
    if (park.parked()) return fail(409, PARKED_WORDS);
    if (b.plain === true) b.cwd = plainFolder;
    if (b.cwd === plainFolder) {
      try { fs.mkdirSync(plainFolder, { recursive: true }); } catch (e) { return fail(500, `Reins could not make the folder for chats without a project: ${(e as Error).message}`); }
    }
    if (!str(b.cwd) || !path.isAbsolute(b.cwd)) return fail(400, 'cwd must be an absolute path.');
    // A root (a drive, a share, `/`) is refused as text, before the filesystem is asked anything about it (a `stat` of a share root can hang).
    const root = rootFolderWords(b.cwd);
    if (root) return fail(400, root);
    // A path on a share below its root, typed here: text only, before any stat (a share can hang).
    if (isNetworkForm(b.cwd)) return fail(400, NETWORK_WORDS);
    if (b.cwd.includes('\0') || !fs.statSync(b.cwd, { throwIfNoEntry: false })?.isDirectory()) return fail(400, 'cwd is not a folder.');
    if (b.engine !== undefined && !str(b.engine)) return fail(400, 'engine must be a string.');
    // W34 D8: no engine and no model = nothing pinned, so the orchestrator role (when mapped and usable) picks provider, model and effort. A model or an engine in the body is a pin.
    const chosen = b.engine === undefined && b.model === undefined ? roleRun(undefined, 'chat') : undefined;
    const onRole = chosen && 'model' in chosen ? chosen : undefined;
    const provider = b.engine === undefined ? (onRole ? providers.find((p) => p.id === onRole.provider) ?? defaultProvider() : defaultProvider()) : providers.find((p) => p.id === b.engine);
    // What the caller typed is quoted only when it has the shape of an id; any other text is never repeated.
    if (!provider) return fail(400, b.engine === undefined ? 'No provider is installed. Add one in Settings > Mods.' : ID_SHAPE.test(b.engine as string) ? `No provider \`${b.engine}\` is installed.` : 'That provider is not installed.');
    const tooWide = projectFolderWords(b.cwd, o.dir, o.userHome);
    if (tooWide) return fail(400, tooWide);
    for (const k of ['model', 'effort', 'title'] as const) if (b[k] !== undefined && !str(b[k])) return fail(400, `${k} must be a string.`);
    if (b.autoApprove !== undefined && typeof b.autoApprove !== 'boolean') return fail(400, 'autoApprove must be a boolean.');
    // The settings route's two checks, only when the caller asks (`strict`, from `reins ask --model`): the app and old chats may start from a name no list has.
    if (b.strict === true && str(b.model) && b.model !== '' && !describeModel(provider.id, b.model.trim(), undefined).listed) return fail(400, "Unknown model for this session's provider.");
    if (b.strict === true && str(b.effort) && b.effort !== '' && !describeEffort(provider.id, b.effort).listed) return fail(400, 'Unknown reasoning level.');
    if (onRole && provider.id === onRole.provider) {
      b.model = onRole.model;
      if (b.effort === undefined && onRole.effort) b.effort = onRole.effort;
    }
    if (b.sameAsLast === true && b.model === undefined) {
      const here = folderKey(b.cwd);
      const last = o.store.listSessions().filter((x) => x.engine === provider.id && folderKey(x.cwd) === here).sort((x, y) => y.updatedAt - x.updatedAt)[0];
      if (last?.model && describeModel(provider.id, last.model, undefined).listed) b.model = last.model;
      if (last?.effort && b.effort === undefined && describeEffort(provider.id, last.effort).listed) b.effort = last.effort;
    }
    const row = o.store.createSession({
      id: randomBytes(6).toString('hex'), cwd: b.cwd, engine: provider.id,
      model: str(b.model) ? b.model : provider.defaultModel,
      effort: str(b.effort) ? b.effort : provider.defaultEffort, ...(str(b.title) ? { title: b.title } : {}),
    });
    const s = openSession(deps, o.store.getSession(row.id)!, true);
    void warmSkills(skillAsk(row.cwd));   // the chat's skill index is built while the person types, so the first reply rarely waits for it
    if (b.autoApprove === true) s.settings({ autoApprove: true }); // writes the setting and logs the row the app listens for
    sessions.set(row.id, s);
    if (chosen && 'words' in chosen) noteOnce(row.id, chosen.words);
    memory?.warm(row.cwd);
    mcp.open(row.cwd);
    void drafts.tidy(row.cwd, { auto: true }).catch(() => undefined);
    return ok(view(s));
  }

  /** The part of `subs` that is an open page (or the CLI). */
  const pages = new Set<(row: LogRow) => void>();
  /** A new chat that starts as this one was: before the message `seq`, or, when `seq` is a reply, after its whole turn. The old chat stays as it is. */
  function branch(from: Session, seq: unknown): Reply {
    park.wrote('');
    if (park.parked()) return fail(409, PARKED_WORDS);
    const info = o.store.getSession(from.id)!;
    const all = o.store.readLog(from.id);
    const rows = liveRows(all);
    const at = rows.find((r) => r.seq === seq);
    if (!at) return fail(400, 'seq must be a row of this chat.');
    const before = at.type === 'message' ? at.seq : rows.find((r) => r.type === 'message' && r.seq > at.seq)?.seq;
    if (before === undefined && (from.status() === 'running' || from.status() === 'waiting')) return fail(409, 'The agent is still on this turn. Branch when it is done.');
    const conv = randomUUID();
    const copied = info.engineSessionId ? branchConversation(o.dir, info.engineSessionId, conv, cutsOf(all), before) : 'empty';
    if (copied === 'old') return fail(409, 'This part of the chat is from an older Reins that did not save where each message starts. Branch from a newer message.');
    // an untitled chat goes by its first message in the list, so its branch does too
    const title = from.info().title || String((rows.find((r) => r.type === 'message')?.data as { text?: unknown } | undefined)?.text ?? '').trim().slice(0, 60).trimEnd();
    const row = o.store.createSession({ id: randomBytes(6).toString('hex'), cwd: info.cwd, engine: info.engine, ...(info.model ? { model: info.model } : {}), ...(info.effort ? { effort: info.effort } : {}), title: `${title || 'Chat'} (branch)` });
    // What was said and done, with no cost (the old chat paid) and none of what belongs to the old chat: runs, restore points, open questions, reviews.
    const kept = rows.filter((r) => r.seq > 1 && (before === undefined || r.seq < before) && !r.runId && BRANCHED.has(r.type) && !(r.type === 'turn_ended' && (r.data as { by?: unknown }).by !== undefined))
      .map((r) => { if (r.type !== 'turn_ended') return r; const { unknown: _, ...d } = r.data as Record<string, unknown>; return { ...r, data: { ...d, cost: 0 } }; });
    if (info.shell || info.engineSessionId) o.store.setShell(row.id, info.shell ?? 'powershell');   // the branch holds the same calls, so it keeps the shell
    o.store.copyLog(row.id, [{ sessionId: row.id, seq: 1, ts: Date.now(), type: 'session_created', data: row }, ...kept]);
    if (copied === 'ok') {
      o.store.updateSession(row.id, { engineSessionId: conv });
      o.store.putEngineTotal(conv, 0, {});
    }
    const s = openSession(deps, o.store.getSession(row.id)!);
    sessions.set(row.id, s);
    for (const r of o.store.readLog(row.id)) for (const f of pages) f(r);   // to the open pages only: nothing of it happened now, so not `onRow`, and no channel (Discord) hears it
    memory?.warm(row.cwd);
    mcp.open(row.cwd);
    return ok(view(s));
  }

  /** The folder rules of `create`, for one parallel task's dir: the refusal words, or undefined. */
  function folderWords(dir: string): string | undefined {
    const root = rootFolderWords(dir);
    if (root) return root;
    if (dir.includes('\0') || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return 'dir is not a folder.';
    return projectFolderWords(dir, o.dir, o.userHome);
  }

  function createParallelRun(b: unknown): Reply {
    const checked = checkBody(b);
    if ('error' in checked) return fail(400, checked.error);
    const { title, capUsd, approve, tasks } = checked.value;
    // Every task is checked before anything is made: one refusal and nothing exists.
    if ([title, ...tasks.flatMap((t) => [t.name, t.dir])].some((t) => o.redactor?.has(t))) return fail(400, KEY_IN_IDENTITY);
    for (const t of tasks) {
      const words = folderWords(t.dir);
      if (words) return fail(400, `task ${t.name}: ${words}`);
    }
    const refused = refuseModels(tasks);
    if ('reply' in refused) return refused.reply;
    let made: Array<{ name: string; sessionId: string }>;
    try {
      made = makeSessions(tasks, refused.picked);
    } catch (e) {
      const r = (e as { reply?: Reply }).reply;
      if (r) return r;
      throw e;
    }
    const id = randomBytes(6).toString('hex');
    o.store.createParallel({ id, title, ...(capUsd !== undefined ? { capUsd } : {}), ...(approve ? { approve } : {}), tasks: made });
    return ok({ id, tasks: made });
  }

  /** The model and effort of every task, checked before anything is made: the refusal, or the models picked by task name. */
  function refuseModels(tasks: Array<{ name: string; model?: string; effort?: string }>): { reply: Reply } | { picked: Map<string, { provider: string; model: string }> } {
    const def = defaultProvider();
    const picked = new Map<string, { provider: string; model: string }>();
    for (const t of def ? tasks : []) {
      let p: { provider: string; model: string } | undefined;
      if (t.model) {
        const parsed = parseModel(t.model, def!.id, deps.providers!.installed);
        if ('error' in parsed) return { reply: fail(400, `task ${t.name}: ${parsed.error}`) };
        p = parsed;
        if (p.model === t.model.trim() && !describeModel(p.provider, p.model, undefined).listed) return { reply: fail(400, `task ${t.name}: Unknown model for this session's provider.`) };
        picked.set(t.name, p);
      }
      if (t.effort && !describeEffort(p?.provider ?? def!.id, t.effort).listed) return { reply: fail(400, `task ${t.name}: Unknown reasoning level.`) };
    }
    return { picked };
  }

  /** One session per task. A refused `create` throws with its reply on the error. */
  function makeSessions(tasks: Array<{ name: string; dir: string; effort?: string }>, picked: Map<string, { provider: string; model: string }>): Array<{ name: string; sessionId: string }> {
    const made: Array<{ name: string; sessionId: string }> = [];
    for (const t of tasks) {
      const p = picked.get(t.name);
      // A task with no model is not "unpinned": the orchestrator role is for the main chat, so the copy gets today's default provider.
      const r = create({ cwd: fs.realpathSync.native(t.dir), title: `parallel: ${t.name}`, ...(p ? { engine: p.provider, model: p.model } : defaultProvider() ? { engine: defaultProvider()!.id } : {}), ...(t.effort ? { effort: t.effort } : {}) });
      if (r.status !== 200) throw Object.assign(new Error((r.body as { error?: string }).error ?? 'Cannot make the session.'), { reply: r });
      made.push({ name: t.name, sessionId: (r.body as { id: string }).id });
    }
    return made;
  }

  /** The run's planner for one task: made on the first call, a read-only turn on every call. A refusal comes back as words. */
  function planOf(run: ReturnType<Store['listParallel']>[number], t: { name: string; dir: string; model?: string; effort?: string }, text: string, planner: string | undefined): { sessionId: string } | { error: string } {
    const fresh = o.store.listParallel().find((x) => x.id === run.id) ?? run;
    let sessionId = planner;
    if (!sessionId) {
      const taken = (n: string) => fresh.tasks.some((x) => x.name === n) || !!fresh.job?.tasks.some((x) => x.name === n);
      let name = `${t.name} planner`;
      for (let n = 2; taken(name); n++) name = `${t.name} planner ${n}`;
      // W34 D8: the planner's model > the `planner` default role > the task's model.
      const byRole = fresh.job?.plannerModel ? undefined : roleRun(undefined, 'planner');
      const planRole = byRole && 'model' in byRole ? byRole : undefined;
      const model = fresh.job?.plannerModel ?? (planRole ? `${planRole.provider}:${planRole.model}` : t.model);
      const effort = fresh.job?.plannerEffort ?? (planRole ? planRole.effort ?? t.effort : t.effort);
      const refused = refuseModels([{ name, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }]);
      if ('reply' in refused) return { error: String((refused.reply.body as { error?: string }).error ?? 'The planner cannot start.') };
      try {
        const made = makeSessions([{ name, dir: t.dir, ...(effort ? { effort } : {}) }], refused.picked);
        o.store.patchParallel(run.id, { tasks: [...fresh.tasks, made[0]!] });
        sessionId = made[0]!.sessionId;
        if (byRole && 'words' in byRole) noteOnce(sessionId, byRole.words);
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    }
    const s = sessions.get(sessionId);
    const a = s?.message(text, [{ tag: 'read-only' }], 'reins');
    return a?.ok ? { sessionId } : { error: a?.error ?? 'The planner session is gone.' };
  }

  /** Resumes a run detached by a restart. It comes back at its park pause and asks again: that question is answered resume, as the click already said. */
  function resumeAnswered(s: Session, rid: string): Ack {
    const take = (row: LogRow) => {
      if (row.sessionId !== s.id) return;
      if (row.type === 'run_finished' || row.type === 'run_stopped' || row.type === 'run_failed') { subs.delete(take); return; }
      if (row.type !== 'question' || (row.data as { kind?: string }).kind !== 'resume') return;
      subs.delete(take);
      const qid = (row.data as { id: string }).id;
      setImmediate(() => { void s.answer(qid, 'resume'); });
    };
    subs.add(take);
    const a = s.resume(rid);
    if (!a.ok) subs.delete(take);
    return a;
  }

  /** `resume`: how a task's detached run comes back (park's Resume answers its re-ask). */
  function resumeParallel(run: ReturnType<Store['listParallel']>[number], resume: (s: Session, rid: string) => Ack = (s, rid) => s.resume(rid)): Reply {
    if (!run.tasks.length) return ok({ results: [] });
    const words = capWords(o.store, run.tasks[0]!.sessionId);
    if (words) return fail(409, words);
    const results = run.tasks.map((t): { name: string; result: string; words?: string } => {
      const s = sessions.get(t.sessionId);
      if (!s) return { name: t.name, result: 'nothing' };
      const cwd = s.info().cwd;
      if (folderGone(cwd)) return { name: t.name, result: 'gone', words: `The worktree ${cwd} is gone.` };
      if (s.status() === 'waiting') {
        // a stopped run (or a failed track) waits on a resume question: answering it is Resume; any other question needs its owner
        const q = openResume(o.store.readLog(t.sessionId));
        if (!q) return { name: t.name, result: 'waiting' };
        const a = s.answer(q, 'resume');
        return a.ok ? { name: t.name, result: 'resumed' } : { name: t.name, result: 'refused', words: a.error };
      }
      const rid = s.status() === 'idle' ? detachedRuns(o.store.readLog(t.sessionId)).at(-1) : undefined;
      const p = rid ? undefined : unstarted(run, t);
      if (!rid && !p) return { name: t.name, result: 'nothing' };
      const a = rid ? resume(s, rid) : p!.prompt !== undefined ? s.runPrompt(p!.prompt) : s.runFile(p!.playbook);
      return a.ok ? { name: t.name, result: 'resumed' } : { name: t.name, result: 'refused', words: a.error };
    });
    if (run.job?.runBranch) { o.store.patchParallel(run.id, { job: { halted: false } }); wave.kick(run.id); }
    return ok({ results });
  }

  type Run = ReturnType<Store['listParallel']>[number];
  const canon = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const inReins = (p: string) => norm(canon(p)) === norm(canon(o.dir)) || under(norm(canon(p)), norm(canon(o.dir)));
  const noSave: GitDeps = { env: children, signal: stopJobs.signal };

  /** The repo `cwd` is in, for preview and start: the refusal, or the repo folder. */
  async function repoFor(cwd: unknown, softNotRepo = false): Promise<{ reply: Reply } | { repo: string }> {
    if (!str(cwd) || !path.isAbsolute(cwd)) return { reply: fail(400, 'cwd must be an absolute path.') };
    let repo: string;
    try { repo = await repoOf(cwd, noSave); } catch { return { reply: softNotRepo ? ok({ notRepo: true }) : fail(400, 'This folder is not in a git repository.') }; }
    if (inReins(repo)) return { reply: fail(400, 'A repo under the Reins folder cannot start a run.') };
    return { repo };
  }

  /** Stops every running or waiting task of a run. A run with a job is marked halted first: a check still running, or a setup still going, ends after the stop. */
  function stopRun(run: Run): { stopped: string[]; idle: string[] } {
    const stopped: string[] = [];
    const idle: string[] = [];
    if (run.job) o.store.patchParallel(run.id, { job: { halted: true } });
    for (const t of run.tasks) {
      const s = sessions.get(t.sessionId);
      if (s?.status() === 'running' || s?.status() === 'waiting') { s.card('', 'stop'); stopped.push(t.sessionId); } else idle.push(t.sessionId);
    }
    return { stopped, idle };
  }

  async function previewRun(b: Body): Promise<Reply> {
    if ((b.file === undefined) === (b.spec === undefined)) return fail(400, 'Give a tasks file or a spec, not both.');
    const r = await repoFor(b.cwd, b.spec !== undefined);
    if ('reply' in r) return r.reply;
    if (b.spec !== undefined) {
      const checked = checkSpec(b.spec);
      if ('error' in checked) return fail(400, checked.error);
      if (o.redactor?.has(JSON.stringify(checked.value))) return fail(400, KEY_IN_IDENTITY);
      // ponytail: one lockfile rule; add yarn, pnpm and others when asked.
      // The check the run will use: the folder's saved one (a saved "no check" is none), else the one found. One rule for the app and the CLI; no open chat is needed.
      const saved = savedCheck(b.cwd as string);
      const check = saved ? saved.command : detectCheck(b.cwd as string, checkMods())?.command;
      const noCommit = await git(r.repo, ['rev-parse', '--verify', 'HEAD'], noSave).then(() => false, () => true);
      return ok({ repo: r.repo, spec: checked.value, ...(noCommit ? { noCommit } : {}), dirty: (await dirtyOf(r.repo, noSave)).paths, ...(check !== undefined ? { check } : {}), ...(fs.existsSync(path.join(r.repo, 'package-lock.json')) ? { install: 'npm ci' } : {}) });
    }
    let text: string;
    try {
      if (!str(b.file) || !b.file || b.file.includes('\0')) return fail(400, 'Cannot read the tasks file.');
      const file = fs.realpathSync.native(path.resolve(r.repo, b.file));
      if (!under(file, fs.realpathSync.native(r.repo))) return fail(400, 'The tasks file must be inside the repo.');
      text = fs.readFileSync(file, 'utf8');
    } catch { return fail(400, 'Cannot read the tasks file.'); }
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return fail(400, 'The tasks file is not valid JSON.'); }
    const checked = checkSpec(parsed);
    if ('error' in checked) return fail(400, checked.error);
    if (o.redactor?.has(JSON.stringify(checked.value))) return fail(400, KEY_IN_IDENTITY);
    return ok({ repo: r.repo, spec: checked.value });
  }

  /** Saves the folder's changes as one commit, for a run to start from. The list is what the user was shown; the repo is claimed so no run merges at the same time. */
  async function saveRun(b: Body): Promise<Reply> {
    const r = await repoFor(b.cwd);
    if ('reply' in r) return r.reply;
    const wide = folderWords(r.repo);
    if (wide) return fail(400, wide);
    if (!Array.isArray(b.files) || !b.files.every(str)) return fail(400, 'files must be a list of paths.');
    const release = claim(r.repo);
    if (!release) return fail(409, busyWords);
    try {
      const refused = await saveWork(r.repo, b.files as string[], noSave);
      return refused ? fail(409, refused) : ok({ ok: true });
    } finally { release(); }
  }

  const DIR_WORDS = 'dir must be an absolute folder outside the repo and the Reins folder.';
  async function startRun(b: Body): Promise<Reply> {
    const r = await repoFor(b.cwd);
    if ('reply' in r) return r.reply;
    const { repo } = r;
    const wide = folderWords(repo);
    if (wide) return fail(400, wide);
    let dir = path.resolve(repo, '..', '.reins-par');
    if (b.dir !== undefined) {
      if (!str(b.dir) || !path.isAbsolute(b.dir) || b.dir.includes('\0') || rootFolderWords(b.dir)) return fail(400, DIR_WORDS);
      dir = path.resolve(b.dir);
      if (norm(canon(dir)) === norm(canon(repo)) || under(norm(canon(dir)), norm(canon(repo))) || inReins(dir)) return fail(400, DIR_WORDS);
    }
    const checked = checkSpec(b.spec);
    if ('error' in checked) return fail(400, checked.error);
    const spec = checked.value;
    if (!defaultProvider()) return fail(400, 'No provider is installed. Add one in Settings > Mods.');
    if (spec.runner && !mods.registry.get('runner-impl', spec.runner)) return fail(400, `No runner "${spec.runner}" is installed.`);
    const refused = refuseModels([...spec.tasks, ...(spec.plannerModel || spec.plannerEffort ? [{ name: 'planner', model: spec.plannerModel, effort: spec.plannerEffort }] : [])]);
    if ('reply' in refused) return refused.reply;
    if (o.redactor?.has(JSON.stringify(spec))) return fail(400, KEY_IN_IDENTITY);
    const release = claim(repo);
    if (!release) return fail(409, busyWords);
    let head: { branch: string; head: string };
    try {
      head = await preflight(repo, noSave);
    } catch (e) {
      release();
      return fail(409, e instanceof Error ? e.message : String(e));
    }
    const id = randomBytes(6).toString('hex');
    const folder = path.join(dir, id);
    try {
      o.store.createParallel({
        id, title: spec.title, ...(spec.capUsd !== undefined ? { capUsd: spec.capUsd } : {}), ...(spec.approve ? { approve: spec.approve } : {}), tasks: [], phase: 'setup',
        job: {
          repo, branch: head.branch, head: head.head, folder, ...(str(b.owner) && sessions.has(b.owner) ? { owner: b.owner } : {}),
          ...(spec.install ? { install: spec.install } : {}), ...(spec.gate ? { gate: spec.gate } : {}), ...(spec.gateRetry ? { gateRetry: spec.gateRetry } : {}), ...(spec.gateWeight ? { gateWeight: spec.gateWeight } : {}), ...(spec.reports ? { reports: spec.reports } : {}),
          ...(spec.plannerModel ? { plannerModel: spec.plannerModel } : {}), ...(spec.plannerEffort ? { plannerEffort: spec.plannerEffort } : {}), ...(spec.runner ? { runner: spec.runner } : {}), ...(spec.expectFail ? { expectFail: spec.expectFail } : {}),
          tasks: [], words: '', merged: [], notMerged: [], gateResult: 'not run',
        },
      });
    } catch (e) {
      release();
      throw e;
    }
    startJob(id, release, () => setupRun(id, repo, folder, spec, refused.picked));
    return ok({ id });
  }

  /** The setup job: worktrees, install, one session per task, every playbook started. */
  async function setupRun(id: string, repo: string, folder: string, spec: RunSpec, picked: Map<string, { provider: string; model: string }>) {
    const d = runDeps(id);
    const isRun = isWave(spec);
    const made0 = await addWorktrees(repo, folder, id, isRun ? [...spec.tasks, RUN_BRANCH] : spec.tasks, spec.copy, d);
    const tasks = isRun ? made0.slice(0, -1) : made0;
    if (isRun) d.save({ job: { tasks, runBranch: made0.at(-1)! } });
    // In a wave the run branch and the tasks that wait for nobody and share no files install now; the others install at catch-up, unless their folder is installed at its tip.
    const early = isRun ? tasks.filter((t) => !t.needs?.length && !tasks.some((s) => s !== t && t.files && s.files && filesOverlap(t.files, s.files))) : tasks;
    // A stop lands on the saved row, so the row is read again after each await (the `job` read before them misses it).
    const halted = () => !!o.store.listParallel().find((x) => x.id === id)?.job?.halted;
    const stopped = () => { d.save({ phase: 'failed', job: { words: STOPPED_BEFORE } }); };
    if (halted()) return stopped();
    const job = o.store.listParallel().find((x) => x.id === id)!.job!;
    await installAll({ ...job, tasks: isRun ? [...early, made0.at(-1)!] : tasks }, d);
    if (d.signal.aborted) return;
    if (halted()) return stopped();
    if (isRun && job.install) {
      const at = await Promise.all(early.map(async (t) => [t.name, await git(t.dir, ['rev-parse', 'HEAD'], d, { noSignal: true })] as const));
      d.save({ job: { installed: Object.fromEntries(at) } });
    }
    // The sessions are saved before any playbook starts, so the fence and the cap see the run from the first tool call.
    const made = makeSessions(tasks, picked);
    d.save({ tasks: made });
    for (const t of tasks) {
      const s = sessions.get(made.find((m) => m.name === t.name)!.sessionId)!;
      const a = t.prompt !== undefined ? s.runPrompt(t.prompt) : s.runFile(t.playbook);
      if (!a.ok) throw new Error(`task ${t.name}: ${a.error}`);
    }
    d.save({ phase: 'running' });
  }

  /** A task has ended when its session is closed, or idle with no detached run. A session missing from the map counts as ended. */
  const taskEnded = (sessionId: string) => {
    const s = sessions.get(sessionId);
    return !s || s.status() === 'closed' || (s.status() === 'idle' && detachedRuns(o.store.readLog(sessionId)).length === 0);
  };

  /** The task that never started (a queued task that was stopped or killed leaves no resume question and no detached run), else undefined. */
  const unstarted = (run: Run, t: Run['tasks'][number]): ParallelJobTask | undefined => {
    if (!run.job || !['running', 'failed', 'interrupted'].includes(run.phase ?? '')) return undefined;
    if (sessions.get(t.sessionId)?.status() !== 'idle') return undefined;
    const rows = o.store.readLog(t.sessionId);
    if (detachedRuns(rows).length || rows.some((r) => ENDED.has(r.type))) return undefined;
    return run.job.tasks.find((x) => x.name === t.name);
  };

  /** Out of the map means out of the rail, the replay and the API: a closed or idle session whose folder is gone and that no run lists. It can do nothing there. Its rows stay in the store. */
  const dropGone = (ids: string[] = [...sessions.keys()]) => {
    const listed = new Set(o.store.listParallel().flatMap((r) => r.tasks.map((t) => t.sessionId)));
    for (const id of ids) {
      const s = sessions.get(id);
      if (!s || listed.has(id) || (s.status() !== 'closed' && s.status() !== 'idle')) continue;
      try { if (folderGone(s.info().cwd)) sessions.delete(id); } catch { /* denied or unreachable is not gone */ }
    }
  };

  function mergeRoute(run: Run): Reply {
    const job = run.job;
    if (!job) return fail(409, 'This run was not started by Reins, so it has no merge or clean.');
    if (jobs.has(norm(job.repo))) return fail(409, busyWords);
    if (run.phase === 'done') return fail(409, 'This run is already merged.');
    if (!run.tasks.length) return fail(409, 'Setup did not finish. Clean it and start again.');
    const ends: Record<string, string | undefined> = {};
    for (const t of run.tasks) {
      // A planner is no task: it blocks only while its turn runs or waits (a detached one reads as paused).
      const st = sessions.get(t.sessionId)?.status();
      if (job.tasks.some((x) => x.name === t.name) ? !taskEnded(t.sessionId) : st === 'running' || st === 'waiting') return fail(409, `Task ${t.name} has not ended.`);
      ends[t.name] = endOf(t.sessionId);
    }
    if (job.runBranch) {
      if (jobs.has(norm(job.folder))) return fail(409, CHECK_WORDS);
      if (job.tasks.some((t) => ends[t.name] === 'run_finished' && !settled(job, t.name))) {
        wave.kick(run.id);
        return fail(409, 'A finished task has not landed yet. Press Merge again in a moment.');
      }
    }
    const release = claim(job.repo)!; // nothing awaited since the busy check
    startJob(run.id, release, () => (job.runBranch ? landRun({ ...job, words: waveReport(job, unstartedOf(run)) }, ends, runDeps(run.id)) : mergeRun(job, ends, runDeps(run.id))));
    return ok({ phase: 'merging' });
  }

  /** Run one task again on a wave run (spec D1d). Its copy keeps its work and takes the run branch tip in; it gets its prompt again with the first line. */
  async function rerunRoute(run: Run, body: unknown): Promise<Reply> {
    const job = run.job;
    if (!job?.runBranch) return fail(409, 'Only runs started with Run tasks at once can re-run one task.');
    const key = (body as { task?: unknown } | undefined)?.task;
    const hint = (body as { hint?: unknown } | undefined)?.hint;
    if (hint !== undefined && (typeof hint !== 'string' || hint.length > 4000)) return fail(400, 'hint must be text of at most 4000 characters.');
    if (typeof hint === 'string' && o.redactor?.has(hint)) return fail(400, KEY_IN_IDENTITY);
    const t = typeof key === 'number' || (typeof key === 'string' && /^\d+$/.test(key)) ? job.tasks[Number(key) - 1] : job.tasks.find((x) => x.name === key);
    if (!t) return fail(404, 'No such task.');
    if (!['running', 'failed', 'done', 'interrupted'].includes(run.phase ?? '')) return fail(409, 'This run is not at a point where a task can run again.');
    const out = job.notMerged.find((x) => x.name === t.name);
    if (job.merged.includes(t.name)) return fail(409, `Task ${t.name} is already merged.`);
    if (out?.why === 'no changes') return fail(409, `Task ${t.name} changed nothing, so there is nothing to run again.`);
    const sid = run.tasks.find((x) => x.name === t.name)?.sessionId;
    const s = sid ? sessions.get(sid) : undefined;
    if (!s) return fail(409, 'The task session is gone.');
    if (!taskEnded(sid!)) return fail(409, `Task ${t.name} is still running.`);
    if (folderGone(t.dir)) return fail(409, `The worktree ${t.dir} is gone.`);
    const release = claim(job.folder);
    if (!release) return fail(409, CHECK_WORDS);
    try {
      const fix = { ...job.fix }, failures = { ...job.failures }, capped = { ...job.capped };
      delete fix[t.name]; delete failures[t.name]; delete capped[t.name];
      // A done run was landed: the main branch moved on purpose, so it is the new start the tips are checked against.
      const head = run.phase === 'done' ? await git(job.repo, ['rev-parse', 'HEAD'], runDeps(run.id)) : job.head;
      o.store.patchParallel(run.id, { phase: 'running', job: { head, halted: false, words: '', conflict: undefined, gateResult: 'not run', notMerged: job.notMerged.filter((x) => x.name !== t.name), fix, failures, capped } });
    } catch (e) { release(); return fail(500, e instanceof Error ? e.message : String(e)); }
    startJob(run.id, () => { release(); wave.kick(run.id); }, async () => {
      const read = () => o.store.listParallel().find((x) => x.id === run.id)!.job!;
      await refreshTask(read, t, stopJobs.signal, runDeps(run.id));
      let text = t.prompt;
      if (text === undefined) try { text = fs.readFileSync(path.join(t.dir, t.playbook), 'utf8'); } catch { text = `Do the task in ${t.playbook}.`; }
      const a = s.runPrompt(`${rerunWords(out?.why ?? 'it did not finish', hint || undefined)}\n\n${text}`);
      if (!a.ok) throw new Error(`task ${t.name}: ${a.error}`);
    });
    return ok({ phase: 'running' });
  }

  async function cleanRoute(run: Run): Promise<Reply> {
    const job = run.job;
    if (!job) return fail(409, 'This run was not started by Reins, so it has no merge or clean.');
    if (job.runBranch && jobs.has(norm(job.folder))) return fail(409, CHECK_WORDS);
    const release = claim(job.repo);
    if (!release) return fail(409, busyWords);
    // Not through startJob: a throw here must not set `failed` on a `done` run.
    try {
      if (run.phase !== 'done' && run.phase !== 'failed' && run.phase !== 'interrupted') return fail(409, 'Clean needs a finished run. Merge first, or stop the tasks and merge.');
      for (const t of run.tasks) await sessions.get(t.sessionId)?.close();
      const { removed, kept, unfinished } = await cleanRun(job, runDeps(run.id));
      if (!unfinished) { o.store.deleteParallel(run.id); dropGone(run.tasks.map((t) => t.sessionId)); }
      return ok({ removed, kept, forgotten: !unfinished });
    } finally {
      release();
    }
  }

  /** The saved `*.reins.md` files of both folders (no skill folders). */
  const plainWorkflows = (cwd: string) => {
    const list = (folder: string, scope: 'project' | 'user') =>
      !fs.existsSync(folder) ? [] : fs.readdirSync(folder).filter((f) => f.endsWith('.reins.md')).sort().map((f) => {
        const file = path.join(folder, f);
        return { path: file, name: f.slice(0, -'.reins.md'.length), scope, diagnostics: loadWorkflow(file).diagnostics };
      });
    return [...list(path.join(cwd, '.reins', 'workflows'), 'project'), ...list(path.join(o.dir, 'workflows'), 'user')];
  };

  /** The skills the agent reads in this folder, as the chat's counts line and `reins_find` see them (a Browse one and a shadowed one are not). */
  const skillsFor = (cwd: string) => findSkills({ ...skillAsk(cwd), ttl: 1000 }).filter((s) => s.read && !s.shadowedBy && !s.problem);
  const skillNames = (cwd: string) => new Set(skillsFor(cwd).map((s) => s.name));
  /**
   * The skills whose folder holds a `playbook.reins.md`, as playbooks. A name a workflow of either folder or a template already has is left out (the chat merges both lists, and a
   * duplicate id breaks `resolve`); that skill stays a plain skill. The workflows and template ids are the names a new skill or playbook may not take.
   */
  const skillPlaybooks = (cwd: string, plain: Array<{ name: string }> = plainWorkflows(cwd)): Skill[] => {
    const taken = new Set([...plain.map((w) => w.name), ...listTemplates(mods).map((t) => t.id)]);
    return skillsFor(cwd).filter((s) => s.playbook !== undefined && !taken.has(s.name));
  };

  function workflows(cwd: string | null): Reply {
    if (!cwd || !path.isAbsolute(cwd)) return fail(400, 'cwd must be an absolute path.');
    const plain = plainWorkflows(cwd);
    const skilled = skillPlaybooks(cwd, plain).map((s) => ({
      path: s.playbook!, name: s.name, scope: s.source === 'home' ? 'user' : 'project', skill: true, diagnostics: loadWorkflow(s.playbook!).diagnostics,
    }));
    return ok({ workflows: [...plain, ...skilled] });
  }
  /** The command mods' commands, by `order`, each with its mod's id. */
  function commandList(): Array<Command & { mod: string }> {
    const order = (m: LoadedMod) => { const n = (m.manifest as { order?: unknown }).order; return typeof n === 'number' ? n : 100; };
    return mods.mods.filter((m) => m.kind === 'command' && m.enabled).sort((a, b) => order(a) - order(b)).flatMap((m) => {
      const list = (m.manifest as { commands?: unknown }).commands;
      return Array.isArray(list) ? list.filter(isObject).map((c) => ({ ...c, mod: m.id }) as unknown as Command & { mod: string }) : [];
    });
  }
  /** The / and # items of a folder (W23 3.2): command mods, its saved playbooks, the templates, its skills, the tags. */
  function palette(cwd: string): Palette {
    const wf = (workflows(cwd).body as { workflows?: Array<{ path: string; name: string }> }).workflows ?? [];
    const asPlaybook = new Set(skillPlaybooks(cwd).map((s) => s.name));
    return buildPalette({
      commands: commandList(),
      playbooks: wf.map((w) => ({ name: w.name, path: w.path })),
      templates: listTemplates(mods).filter((t) => !t.broken).map((t) => { const line = t.description.replace(/\s+/g, ' ').trim().slice(0, 120); return { id: t.id, ...(line ? { line } : {}) }; }),
      skills: skillsFor(cwd).filter((s) => !asPlaybook.has(s.name)).map((s) => ({ name: s.name, description: s.description })),
      tags: tagCatalogue(),
      actions: Object.keys(actions),
    });
  }

  let picking: AbortController | undefined;
  async function pick(res: http.ServerResponse): Promise<Reply> {
    if (!o.pickFolder) return fail(501, 'This machine has no folder picker.');
    // A new click replaces a dialog that is stuck or lost behind a window, instead of locking the picker out.
    picking?.abort();
    const ac = (picking = new AbortController());
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    try {
      const p = await o.pickFolder(ac.signal);
      return p && path.isAbsolute(p) && fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ? ok({ path: p }) : ok({ cancelled: true });
    } catch (e) {
      return fail(501, e instanceof Error ? e.message : 'No folder picker is available.');
    } finally {
      if (picking === ac) picking = undefined;
    }
  }

  // Settings > Providers (spec 7.3 to 7.5). The loader has already swapped its registry inside `mods`; what the server copied from it is read again here.
  const afterModChange = () => {
    providers = providerViews(mods);
    o.redactor?.refresh();
  };
  /** The skill folders were just read without blocking (`warmModSkills`): the list uses that and does not look at each folder again. */
  const WARM_MS = 10_000;
  async function modsApi(req: http.IncomingMessage, sub: string | undefined, action: string | undefined): Promise<Reply> {
    const env = modEnv();
    const given = async <T>(use: (b: Record<string, unknown>) => Promise<T> | T): Promise<T | Reply> => {
      const r = await parse(req);
      return 'fail' in r ? r.fail : use(r.b as Record<string, unknown>);
    };
    let id: string | undefined;
    try { id = sub === undefined ? undefined : decodeURIComponent(sub); } catch { return fail(400, 'That is not a valid mod id.'); }
    // A key in the address would sit in logs and history; the route refuses before it reads the body, and never repeats the address.
    if (action === 'key' && (req.url ?? '').includes('?')) return fail(400, 'A key goes in the request body, never in the address.');
    const cwd = new URL(req.url ?? '/', 'http://x').searchParams.get('cwd'); // the project of the skill rows (W23 2.7)
    if (req.method === 'GET' && id === undefined) { await warmModSkills(env, cwd); return listMods(env, cwd, WARM_MS); }
    if (req.method === 'GET' && id === 'first-run' && !action) return ok({ firstRun: isFirstRun(env) });   // asked at every open of the app: no list, no skill folder
    if (req.method === 'GET' && id !== undefined && action === 'icon') return modIcon(env, id); // reads a file, changes nothing

    let reply: Reply | undefined;
    if (req.method === 'POST' && id === 'first-run' && action === 'done') reply = await firstRunDone(env);
    else
    if (req.method === 'POST' && id === 'install' && !action) reply = (await given((b) => installMods(env, b.ids))) as Reply;
    else if (req.method === 'POST' && id === 'migrate' && !action) reply = await migrateMods(env);
    else if (req.method === 'POST' && id === 'custom' && !action) reply = (await given((b) => addCustom(env, b))) as Reply;
    else if (req.method === 'POST' && id === 'mcp' && !action) reply = (await given((b) => addMcp(env, b))) as Reply;
    else if (req.method === 'POST' && id === 'hook' && !action) reply = (await given((b) => addHook(env, b))) as Reply;
    else if (req.method === 'POST' && id === 'import' && action === 'preview') reply = (await given((b) => importPreview(env, b.file))) as Reply;
    else if (req.method === 'POST' && id === 'import' && !action) reply = (await given((b) => importApply(env, b))) as Reply;
    else if (req.method === 'POST' && id === 'bundle' && !action) reply = (await given((b) => exportBundle(env, b))) as Reply;
    else if (req.method === 'GET' && id !== undefined && action === 'export') reply = exportMod(env, id);
    else if (req.method === 'GET' && id !== undefined && action === 'customize') reply = customizeFile(env, id);
    else if (req.method === 'POST' && id !== undefined && action === 'customize') reply = (await given((b) => customizeMod(env, id, b))) as Reply;
    else if (req.method === 'PUT' && id !== undefined && !action) reply = (await given((b) => editMod(env, id, b))) as Reply;
    else if (req.method === 'DELETE' && id !== undefined && !action) reply = await removeMod(env, id, cwd);
    else if (req.method === 'POST' && id !== undefined && action === 'trust') reply = (await given((b) => trustMod(env, id, b))) as Reply;
    else if (req.method === 'POST' && id !== undefined && action === 'reinstall') reply = await reinstallMod(env, id);
    else if (req.method === 'PUT' && id !== undefined && action === 'key') reply = (await given((b) => putKey(env, id, b))) as Reply;
    else if (req.method === 'DELETE' && id !== undefined && action === 'key') {
      reply = await deleteKey(env, id);
      if (reply.status === 200) await stopChannel(id); // a channel without its key stops at once; a new key applies at the next start
    }
    else if (req.method === 'POST' && id !== undefined && action === 'login') reply = (await given((b) => (b.check === true ? loginCheck(env, id) : b.code === undefined ? loginStart(env, id) : loginFinish(env, id, b)))) as Reply;
    else if (req.method === 'POST' && id !== undefined && action === 'consent') reply = (await given((b) => setConsent(env, id, b))) as Reply;
    else if (req.method === 'DELETE' && id !== undefined && action === 'consent') reply = await revokeConsent(env, id);
    else if (req.method === 'POST' && id !== undefined && action === 'test') reply = await testConnection(env, id);
    if (!reply) return fail(404, 'Not found.');
    if (reply.status === 200) afterModChange(); // a refused change touched nothing
    return reply;
  }

  const MEMORY_OFF = 'Memory is off for this server.';
  const NOT_OPEN = 'cwd must be the folder of an open session.';
  const LEDGER_BY: LedgerBy[] = ['user', 'reins', 'draft', 'curator', 'auto'];
  const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;
  const ACTION_ID = /^[a-z][a-z0-9-]{0,39}$/;
  const DRAFT_ID = /^d_[0-9a-f]{8}$/;
  const folded = (d: string): string => {
    let r = d;
    try { r = fs.realpathSync.native(d); } catch { /* a folder that is gone is compared as written */ }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  const isOpenFolder = (c: unknown): c is string => str(c) && openCwds().some((x) => folded(x) === folded(c));

  /** The tokens the notes cost the open sessions (spec 9). `usd` counts the input price of the sessions whose model has a price. */
  function memoryCost(): MemoryCost {
    let tokens = 0, count = 0, unpriced = 0, usd = 0, priced = false;
    for (const [id, s] of sessions) {
      if (s.status() === 'closed') continue;
      const t = o.store.readLog(id).reduce((n, r) => n + (r.type === 'memory' ? Number((r.data as { tokens?: unknown }).tokens) || 0 : 0), 0);
      if (t <= 0) continue;
      tokens += t;
      count++;
      const row = o.store.getSession(id);
      const provider = providers.find((x) => x.id === row?.engine);
      const m = row?.model ?? provider?.defaultModel;
      const price = provider && m ? priceFor(provider, catalogOf(provider), m, t) : undefined;
      if (provider && m && price && (provider.prices[m] || price.source === 'catalog')) { usd += (t * price.input) / 1e6; priced = true; } else unpriced++;
    }
    return { tokens, ...(priced ? { usd } : {}), sessions: count, unpriced };
  }

  /** W55: the Usage page's one body. A read that fails is said, never an empty report. */
  function usageApi(url: URL): Reply {
    try {
      // Model names as the picker says them: the catalog's, and the mod's own where it has one.
      const labels = new Map(providers.flatMap((p) => [...catalogOf(p), ...((mods.registry.get<LoadedMod>('provider', p.id)?.manifest as ProviderManifest | undefined)?.models ?? [])])
        .map((m) => [m.id, m.label && !hasHiddenChars(m.label) ? m.label : m.id]));
      const body = report(o.store, { days: Number(url.searchParams.get('days') ?? 30), now: Date.now(), labelOf: (m) => labels.get(m) ?? m });
      const p = backfill?.progress();
      const catalogAt = catalog?.writtenAt();
      return ok({ ...body, ...(p && p.done < p.total ? { filling: { done: p.done, total: p.total } } : {}), unread: p?.unread ?? 0, ...(catalogAt !== undefined ? { catalogAt } : {}) } satisfies UsageReport);
    } catch (e) {
      return e instanceof BadUsageQuestion ? fail(400, e.message) : fail(500, 'Reins could not read your usage.');
    }
  }

  /** The memory routes (spec 4.3). Everything a route says is redacted once, in `send`. */
  async function memoryApi(req: http.IncomingMessage, url: URL, p: string): Promise<Reply> {
    if (req.method === 'GET' && p === '/api/memory/on') return ok({ on: !!memory?.on() });
    if (req.method === 'GET' && p === '/api/memory/cost') return ok(memory ? memoryCost() : { tokens: 0, sessions: 0, unpriced: 0 });
    // The memory files' sizes: the profile always, the project's for an open folder. They need no backend.
    if (req.method === 'GET' && p === '/api/memory/files') {
      const cwd = url.searchParams.get('cwd');
      if (cwd !== null && !isOpenFolder(cwd)) return fail(400, NOT_OPEN);
      const b = readBlock({ dir: o.dir, cwd: cwd ?? o.dir, redact, budgets: fileBudgets() });
      return ok({
        user: { path: userPath(o.dir), ...b.sizes.user },
        ...(cwd !== null ? { project: { path: projectPath(cwd), ...b.sizes.project } } : {}),
        hardCap: readMemory(o.store).hardCap,
      });
    }

    if (!memory && req.method === 'GET' && p === '/api/memory/folder') return ok({});   // no memory, no question: the start panel asks on every chat
    if (!memory) return req.method === 'GET' && p === '/api/memory' ? ok({ on: false, backend: null, words: MEMORY_OFF, core: readMemory(o.store), settings: [], actions: [], lines: [] }) : fail(404, MEMORY_OFF);
    const reply = (words: string | undefined): Reply => (words ? fail(400, words) : ok());
    const asked = url.searchParams.get('cwd');
    if (req.method === 'GET' && p === '/api/memory') {
      if (asked !== null && !isOpenFolder(asked)) return fail(400, NOT_OPEN);
      return ok(await memory.view(asked ?? undefined, { lines: url.searchParams.get('lines') !== '0' }));
    }
    if (p === '/api/memory/folder' && req.method === 'GET') return isOpenFolder(asked) ? ok(await memory.folder(asked)) : fail(400, NOT_OPEN);
    if (p === '/api/memory/folder' && req.method === 'PUT') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { cwd, answer } = r.b as { cwd?: unknown; answer?: unknown };
      if (!isOpenFolder(cwd)) return fail(400, NOT_OPEN);
      if (answer !== 'yes' && answer !== 'no') return fail(400, "answer must be 'yes' or 'no'.");
      await memory.setFolder(cwd, answer);
      return ok();
    }
    if (req.method === 'POST' && p === '/api/memory/tidy') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      if (!str(r.b.cwd)) return fail(400, NOT_OPEN);
      const t = await drafts.tidy(r.b.cwd, { auto: false });
      return !t ? fail(409, 'A tidy pass is already running.') : 'error' in t ? fail(t.code, t.error) : ok(t);
    }
    if (req.method === 'GET' && p === '/api/memory/ledger') {
      if (!str(asked)) return fail(400, NOT_OPEN);
      const who = url.searchParams.get('by');
      if (who !== null && !LEDGER_BY.includes(who as LedgerBy)) return fail(400, `by must be one of: ${LEDGER_BY.join(', ')}.`);
      const r = await memory.ledger(asked, 50, (who ?? undefined) as LedgerBy | undefined);
      return 'error' in r ? fail(400, r.error) : ok({ changes: r });
    }
    const undone = /^\/api\/memory\/ledger\/(\d{1,15})\/undo$/.exec(p);
    if (req.method === 'POST' && undone) {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      if (!str(r.b.cwd)) return fail(400, NOT_OPEN);
      return reply(await memory.undo(r.b.cwd, Number(undone[1])));
    }
    if (req.method === 'PUT' && p === '/api/memory/settings') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { key, value } = r.b as { key?: unknown; value?: unknown };
      if (!str(key)) return fail(400, 'key must be a string.');
      if (o.redactor?.has(JSON.stringify(value) ?? '')) return fail(400, KEY_IN_IDENTITY);
      return reply(await memory.putSetting(key, value));
    }
    if (req.method === 'GET' && p === '/api/memory/items') {
      if (!str(asked)) return fail(400, NOT_OPEN);
      const text = url.searchParams.get('q');
      const kind = url.searchParams.get('kind');
      const n = Number(url.searchParams.get('limit') ?? 25);
      const r = await memory.items(asked, {
        ...(text ? { text } : {}), ...(kind ? { kind } : {}), ...(url.searchParams.get('hidden') === '1' ? { hidden: true } : {}), ...(url.searchParams.get('by') === 'reins' ? { byReins: true } : {}),

        limit: Number.isFinite(n) ? Math.min(25, Math.max(1, Math.floor(n))) : 25,
      });
      return 'error' in r ? fail(400, r.error) : ok(r);
    }
    const im = /^\/api\/memory\/items\/([^/]+)(?:\/(hide|feedback))?$/.exec(p);
    if (im) {
      const id = im[1]!;
      if (!NOTE_ID.test(id)) return fail(400, 'id is not the id of a note.');
      if (req.method === 'GET' && !im[2]) {
        if (!str(asked)) return fail(400, NOT_OPEN);
        const r = await memory.item(asked, id);
        if (!r) return fail(404, 'No such note.');
        return 'error' in r ? fail(400, r.error) : ok(r);
      }
      if (req.method === 'PUT' && !im[2]) {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { cwd, title, text, kind } = r.b;
        if (!str(cwd)) return fail(400, NOT_OPEN);
        const patch: { title?: string; text?: string; kind?: string } = {};
        for (const [k, v] of [['title', title], ['text', text], ['kind', kind]] as const) {
          if (v === undefined) continue;
          if (!str(v)) return fail(400, `${k} must be a string.`);
          if (k === 'text' && v.length > 20_000) return fail(400, 'text must be at most 20,000 characters.');
          if (o.redactor?.has(v)) return fail(400, KEY_IN_IDENTITY);
          patch[k] = v;
        }
        return reply(await memory.edit(cwd, id, patch));
      }
      if (req.method === 'POST' && im[2] === 'hide') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { cwd } = r.b;
        const { hidden } = r.b as { hidden?: unknown };
        if (!str(cwd)) return fail(400, NOT_OPEN);
        if (typeof hidden !== 'boolean') return fail(400, 'hidden must be true or false.');
        return reply(await memory.hide(cwd, id, hidden));
      }
      if (req.method === 'POST' && im[2] === 'feedback') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { cwd } = r.b;
        const { useful, sessionId } = r.b as { useful?: unknown; sessionId?: unknown };
        if (!str(cwd)) return fail(400, NOT_OPEN);
        if (typeof useful !== 'boolean') return fail(400, 'useful must be true or false.');
        if (!str(sessionId) || !sessions.has(sessionId)) return fail(404, 'No such session.');
        const home = o.store.getSession(sessionId)?.cwd;
        if (home === undefined || folded(home) !== folded(cwd)) return fail(400, 'That session is not in this folder.');
        const f = await memory.feedback(cwd, id, useful);
        if ('error' in f) return fail(400, f.error);
        const row = o.store.appendLog(sessionId, { type: 'memory', data: { op: 'feedback', by: 'reins', backend: f.backend, useful, items: [{ id, kind: '', title: f.title ?? '' }] } });
        deps.onRow?.(row);
        return ok();
      }
    }
    const am = /^\/api\/memory\/actions\/([^/]+)$/.exec(p);
    if (req.method === 'POST' && am) {
      if (!ACTION_ID.test(am[1]!)) return fail(400, 'action is not the name of an action.');
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      if (!(r.b.cwd === undefined || str(r.b.cwd))) return fail(400, 'cwd must be a string.');
      const a = await memory.act(am[1]!, r.b.cwd as string | undefined);
      return 'error' in a ? fail(400, a.error) : ok(a);
    }
    return fail(404, 'Not found.');
  }

  /** The draft routes (spec 12). Outside `memoryApi`: they work with no memory service, under the folder key. The refusals and their codes are the draft module's. */
  async function draftsApi(req: http.IncomingMessage, url: URL, p: string): Promise<Reply> {
    const fromDraft = (r: DraftFail | object): Reply => ('error' in r ? fail((r as DraftFail).code, (r as DraftFail).error) : ok(r));
    const asked = url.searchParams.get('cwd');
    if (p === '/api/drafts') {
      if (req.method === 'GET') return str(asked) ? fromDraft(await drafts.list(asked)) : fail(400, NOT_OPEN);
      if (req.method === 'POST') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { cwd, sessionId, runId, upTo } = r.b as { cwd?: unknown; sessionId?: unknown; runId?: unknown; upTo?: unknown };
        if (!str(cwd)) return fail(400, NOT_OPEN);
        if (upTo !== undefined) {
          if (!str(sessionId)) return fail(400, 'sessionId must be a string.');
          if (typeof upTo !== 'number' || !Number.isInteger(upTo) || upTo < 0) return fail(400, 'upTo must be a row number.');
          if ([cwd, sessionId].some((v) => o.redactor?.has(v))) return fail(400, KEY_IN_IDENTITY);
          const chat = await drafts.fromChat({ cwd, sessionId, upTo });
          return chat ? fromDraft(chat) : fail(404, 'No such chat in this folder.');
        }
        if (!str(sessionId) || !str(runId)) return fail(400, 'sessionId and runId must be strings.');
        if ([cwd, sessionId, runId].some((v) => o.redactor?.has(v))) return fail(400, KEY_IN_IDENTITY);
        const made = await drafts.fromRun({ sessionId, cwd, runId });
        return made ? fromDraft(made) : fail(404, 'No such run in this session.');
      }
    }
    const dm = /^\/api\/drafts\/([^/]+)(?:\/(decide))?$/.exec(p);
    if (!dm) return fail(404, 'Not found.');
    if (!DRAFT_ID.test(dm[1]!)) return fail(400, 'id is not the id of a draft.');
    const id = dm[1]!;
    if (req.method === 'GET' && !dm[2]) return str(asked) ? fromDraft(await drafts.get(id, asked)) : fail(400, NOT_OPEN);
    if (req.method !== 'PUT' && req.method !== 'POST') return fail(404, 'Not found.');
    const r = await parse(req);
    if ('fail' in r) return r.fail;
    const b = r.b as Record<string, unknown>;
    if (!str(b.cwd)) return fail(400, NOT_OPEN);
    if (req.method === 'POST' && dm[2] === 'decide') {
      if (b.to !== 'approved' && b.to !== 'discarded') return fail(400, "to must be 'approved' or 'discarded'.");
      return fromDraft(await drafts.decide(id, b.cwd, b.to));
    }
    if (req.method === 'PUT' && !dm[2]) {
      // The text and the task get the draft module's own key words; every other field is refused here.
      if (o.redactor?.has(JSON.stringify([b.name, b.keep]))) return fail(400, KEY_IN_IDENTITY);
      const patch: DraftPatch = {};
      for (const k of ['name', 'task', 'text'] as const) {
        if (b[k] === undefined) continue;
        if (!str(b[k])) return fail(400, `${k} must be a string.`);
        patch[k] = b[k];
      }
      if (b.scope !== undefined) {
        if (b.scope !== 'project' && b.scope !== 'user') return fail(400, 'scope must be project or user.');
        patch.scope = b.scope;
      }
      if (b.keep !== undefined) {
        if (!Array.isArray(b.keep) || !(b.keep as unknown[]).every(str)) return fail(400, 'keep must be a list of strings.');
        patch.keep = b.keep as string[];
      }
      return fromDraft(await drafts.change(id, b.cwd, patch));
    }
    return fail(404, 'Not found.');
  }

  async function dispatch(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<Reply> {
    const p = url.pathname;
    const modsRoute = /^\/api\/mods(?:\/([^/]+)(?:\/([a-z]+))?)?$/.exec(p);
    if (modsRoute) {
      const r = await modsApi(req, modsRoute[1], modsRoute[2]);
      return { status: r.status, body: hide(r.body), ...(r.headers ? { headers: r.headers } : {}) };
    }
    const parkRoute = /^\/api\/park(?:\/(.*))?$/.exec(p);
    if (parkRoute) return parkApi(req, parkRoute[1] ?? '');
    const cronRoute = /^\/api\/cron(?:\/(.*))?$/.exec(p);
    if (cronRoute) {
      const handler = scheduler?.api as ((r: { method: string; sub: string; body: Record<string, unknown> }) => Promise<Reply> | Reply) | undefined;
      if (!handler) return fail(404, 'Not found.');
      let body: Record<string, unknown> = {};
      if (req.method !== 'GET' && req.method !== 'DELETE') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        body = r.b as Record<string, unknown>;
      }
      const r = await handler({ method: req.method ?? 'GET', sub: cronRoute[1] ?? '', body });
      return { status: r.status, body: hide(r.body) };
    }
    if (req.method === 'GET' && p === '/api/state') {
      void catalog?.refresh(); // never rejects; a no-op inside 4 hours
      // The live lists are asked for here (a keyed provider only with consent); the answer shows in the next state. Never rejects.
      // A provider that works by a login (a file another app may also own) is asked only when it is the default, a role names it or a session uses it: the list call sends, and may refresh, that token.
      const used = new Set([defaultProvider()?.id, ...Object.values(readSetting(o.store, 'roles.map')).map((r) => r.provider), ...[...sessions.values()].map((s) => s.info().engine)]);
      for (const pr of providers) if (deps.providers!.installed(pr.id) && (!deps.providers!.facts(pr.id)?.login || used.has(pr.id))) void refreshModels(pr.id);
      // Provider and model names come from manifests and the catalog: text a mod or a provider wrote.
      return ok(hide({ autoApprove: readSetting(o.store, 'autoApprove'), plainFolder, sessions: [...sessions.values()].map((s) => ({ ...view(s), ...providerState(s) })), engines: engines.filter((e) => providers.some((pr) => pr.id === e.id)), groups: groups(), defaultProvider: defaultProvider()?.id ?? '', providers: providers.map((pr) => ({ id: pr.id, label: pr.label, defaultModel: pr.defaultModel, defaultEffort: pr.defaultEffort, efforts: pr.efforts, models: list(pr), ...readinessOf(engines.find((e) => e.id === pr.id), deps.providers!.facts(pr.id)), ...(deps.providers!.facts(pr.id)?.login ? { login: true } : {}) })) }));
    }
    if (req.method === 'POST' && p === '/api/state/probe') { engines = await probeNow(); return ok({ engines }); }
    if (req.method === 'GET' && p === '/api/kinds') return ok(hide(servedKinds(mods, readSetting(o.store, 'vibe.pack')))); // the faces of the blocks: core's and the mods' manifests, never code
    if (req.method === 'GET' && p === '/api/workflows') return workflows(url.searchParams.get('cwd'));
    if (req.method === 'GET' && p === '/api/palette') {
      const cwd = url.searchParams.get('cwd');
      return cwd && path.isAbsolute(cwd) ? ok(hide(palette(cwd))) : fail(400, 'cwd must be an absolute path.');
    }
    if (req.method === 'GET' && p === '/api/editor-state') {
      const key = editorKey(url.searchParams.get('cwd'));
      if (!key) return fail(400, 'cwd must be an absolute path.');
      const raw = o.store.getEditorState(key);
      let state: unknown = null;
      try { if (raw !== undefined) state = JSON.parse(raw); } catch { /* a corrupt row reads as no state */ }
      return ok({ state: isObject(state) ? state : null });
    }
    if (req.method === 'PUT' && p === '/api/editor-state') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const key = editorKey(r.b.cwd);
      if (!key) return fail(400, 'cwd must be an absolute path.');
      if (!isObject(r.b.state)) return fail(400, 'state must be a JSON object.');
      const json = JSON.stringify(r.b.state);
      if (Buffer.byteLength(json) > MAX_EDITOR_STATE) return fail(413, 'The editor state is larger than 64 KB.');
      o.store.putEditorState(key, json);
      return ok();
    }
    if (req.method === 'POST' && p === '/api/pick-folder') return pick(res);
    if (req.method === 'GET' && p === '/api/folders') {
      try { return ok({ folders: await listFolders(url.searchParams.get('path') ?? '') }); } catch (e) { return fail(400, (e as Error).message); }
    }
    if (req.method === 'GET' && p === '/api/learned') {
      const n = Math.floor(Number(url.searchParams.get('limit') ?? 50));
      return ok(hide({ changes: listChanges(o.dir).slice(0, n >= 1 ? n : 50) }));
    }
    const learnedUndo = /^\/api\/learned\/(l_[0-9a-f]{8})\/undo$/.exec(p);
    if (req.method === 'POST' && learnedUndo) {
      const r = await undoLearned(learnedUndo[1]!);
      return 'refused' in r ? fail(409, r.refused) : ok(r);
    }
    if (req.method === 'POST' && p === '/api/sessions') {
      const r = await parse(req);
      return 'fail' in r ? r.fail : create(r.b);
    }
    // One segment after /api/parallel: above `pm`, which wants a 12-digit id and an action.
    if (req.method === 'POST' && (p === '/api/parallel/preview' || p === '/api/parallel/start' || p === '/api/parallel/save')) {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      return p.endsWith('preview') ? previewRun(r.b) : p.endsWith('save') ? saveRun(r.b) : startRun(r.b);
    }
    // W33 D3, D7: the background items, the chip's and tray's count, and the holds (`computer`) a person may stop.
    if (req.method === 'GET' && p === '/api/background') {
      const sid = url.searchParams.get('session') ?? undefined;
      const s = sid === undefined ? undefined : sessions.get(sid);
      const items = background.list(sid).map((i) => ({ id: i.id, sessionId: i.sessionId, kind: i.kind, name: i.name, ...(i.command !== undefined ? { command: i.command } : {}), state: i.endedAt === undefined ? 'running' : 'ended', startedAt: i.startedAt, ...(i.endedAt !== undefined ? { endedAt: i.endedAt } : {}), ...(i.exit !== undefined ? { exit: i.exit } : {}), ...(i.why ? { why: i.why } : {}), lastLine: i.lastLine, log: i.log }));
      // `waking`: a wake is waiting to be sent, or the chat is busy (a wake turn may be running). `reins ask` ends when nothing is live and this is false.
      return ok(hide({ items, waking: sid !== undefined && ((pendingWakes.get(sid)?.length ?? 0) > 0 || (!!s && s.status() !== 'idle' && s.status() !== 'closed')) }));
    }
    if (req.method === 'GET' && p === '/api/background/count') return ok(hide({ bg: background.count(), holds: holds.list().map((h) => ({ name: h.name, sessionId: h.sessionId, words: h.words })) }));
    // W44: the Running page's one body, and the tail of one background item's own log (the path comes from the item, never the request).
    if (req.method === 'GET' && p === '/api/running') {
      const ended = [...background.list().filter((i) => i.endedAt !== undefined), ...background.past()].sort((a, b) => a.endedAt! - b.endedAt!).slice(-50);
      const cron = scheduler?.api ? ((await (scheduler.api as (r: { method: string; sub: string; body: Record<string, unknown> }) => Promise<Reply> | Reply)({ method: 'GET', sub: '', body: {} })).body as { jobs?: Array<{ id: string; name: string; runs: Array<{ at: number; status: string; sessionId?: string }> }> }).jobs ?? [] : [];
      const live = [...sessions.values()].filter((s) => s.status() === 'running' || s.status() === 'waiting');
      return ok(hide(rollUp({
        chats: live.map((s) => { const v = view(s); return { id: v.id, title: v.title ?? '', cwd: v.cwd, status: v.status, rows: o.store.readLog(v.id) }; }),
        parallel: o.store.listParallel().filter((r) => r.phase === undefined || ['setup', 'running', 'merging', 'gating'].includes(r.phase)),
        queue: queue.state(),
        background: [...background.list().filter((i) => i.endedAt === undefined), ...ended],
        holds: holds.list().map((h) => ({ name: h.name, sessionId: h.sessionId, title: h.title, words: h.words, since: h.since })),
        scheduled: cron.map((j) => ({ id: j.id, name: j.name, runs: j.runs })),
      }, Date.now())));
    }
    const bgLog = req.method === 'GET' ? /^\/api\/background\/(b\d+)\/log$/.exec(p) : null;
    if (bgLog) {
      const item = background.list().find((i) => i.id === bgLog[1]) ?? background.past().filter((i) => i.id === bgLog[1]).at(-1); // ponytail: an id reused across restarts shows the newest one's log
      if (!item) return fail(404, 'No such background job.');
      try {
        const fd = fs.openSync(item.log, 'r');
        try {
          const size = fs.fstatSync(fd).size;
          const n = Math.min(size, 64 * 1024);
          const buf = Buffer.alloc(n);
          fs.readSync(fd, buf, 0, n, size - n);
          return ok(hide({ text: buf.toString('utf8'), ...(size > n ? { cut: true } : {}) }));
        } finally { fs.closeSync(fd); }
      } catch { return fail(404, 'The log is gone.'); }
    }
    const bgStop = req.method === 'POST' ?/^\/api\/background\/(b\d+)\/stop$/.exec(p) : null;
    if (bgStop) return background.stop(bgStop[1]!, 'person') ? ok() : fail(404, 'No such background job running.');
    const holdStop = req.method === 'POST' ? /^\/api\/holds\/([a-z]+)\/stop$/.exec(p) : null;
    if (holdStop) return holds.stop(holdStop[1]!) ? ok() : fail(404, 'Nothing holds that now.');
    if (req.method === 'GET' && p === '/api/jobs') return ok(queue.state());
    if (req.method === 'POST' && p === '/api/jobs/answer') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { id, answer } = r.b as { id?: unknown; answer?: unknown };
      if (answer !== 'start' && answer !== 'wait') return fail(400, 'answer must be start or wait.');
      return str(id) && queue.answer(id, answer) ? ok() : fail(404, 'No such question.');
    }
    if (req.method === 'PUT' && p === '/api/jobs/settings') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { key, value } = r.b as { key?: unknown; value?: unknown };
      if (!str(key) || !key.startsWith('jobs.') || !Object.hasOwn(SETTINGS, key)) return fail(400, 'key must be a jobs setting.');
      if (!SETTINGS[key as keyof typeof SETTINGS].valid(value)) return fail(400, `${key} does not take that value.`);
      o.store.putSetting(key, value);
      return ok();
    }
    if (req.method === 'GET' && p === '/api/check') {
      const asked = url.searchParams.get('cwd');
      if (!isOpenFolder(asked)) return fail(400, NOT_OPEN);
      const saved = savedCheck(asked);
      const found = detectCheck(asked, checkMods());
      return ok({ ...(saved ? { saved } : {}), ...(found ? { found } : {}) });
    }
    if (req.method === 'PUT' && p === '/api/check') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { cwd, command } = r.b as { cwd?: unknown; command?: unknown };
      if (!isOpenFolder(cwd)) return fail(400, NOT_OPEN);
      if (command !== undefined && (!str(command) || command.length < 1 || command.length > 400 || [...command].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))) return fail(400, 'command must be one line of 1 to 400 characters.');
      if (str(command) && o.redactor?.has(command)) return fail(400, KEY_IN_IDENTITY);
      const saved: ProjectCheck = str(command) ? { command, at: Date.now(), pins: pinsFor(cwd, checkMods(), command) } : { at: Date.now() };
      o.store.putSetting(checkKey(cwd), saved);
      return ok({ saved });
    }
    if (req.method === 'GET' && p === '/api/templates') return ok({ templates: listTemplates(mods) });
    const tm = /^\/api\/templates\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && tm) {
      let id: string;
      try { id = decodeURIComponent(tm[1]!); } catch { return fail(400, 'That is not a valid template id.'); }
      const name = url.searchParams.get('name');
      if (name !== null && !TEMPLATE_NAME.test(name)) return fail(400, 'name must be lowercase letters, digits and dashes, at most 64.');
      const t = templateText(mods, id);
      if ('error' in t) return fail(/^There is no/.test(t.error) ? 404 : 400, t.error);
      return ok({ text: name === null ? t.text : fillTemplate(t.text, { name }) });
    }
    if (p === '/api/restore/settings' && req.method === 'GET') {
      const rs = readRestore(o.store);
      // The same list the PUT takes, so a page that saves one key on top of this answer never drops another.
      const all = Object.fromEntries(RESTORE_KEYS.map((k) => [k, readSetting(o.store, k)]));
      return ok({ ...all, 'restore.keepDays': rs.keepDays, 'restore.maxFiles': rs.maxFiles, 'restore.maxFileMB': rs.maxFileMB, 'restore.waitMs': rs.waitMs, 'restore.skip': rs.skip, ...(process.platform === 'win32' ? { gitBash: findGitBash() !== undefined } : {}) });
    }
    if (p === '/api/restore/settings' && req.method === 'PUT') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { key, value } = r.b as { key?: unknown; value?: unknown };
      if (!str(key) || !(RESTORE_KEYS as readonly string[]).includes(key)) return fail(400, 'key must be a known setting.');
      const range = RESTORE_RANGES[key];
      const inRange = !range || (typeof value === 'number' && Number.isInteger(value) && value >= range[0] && value <= range[1]);
      if (o.redactor?.has(JSON.stringify(value) ?? '')) return fail(400, KEY_IN_IDENTITY);   // first: the next words repeat a bad line
      if (!inRange || !SETTINGS[key as keyof typeof SETTINGS].valid(value)) return fail(400, refusedWords(key as keyof typeof SETTINGS, value));
      // W48 (review B10): the plain server's login item follows the setting; the desktop app sets its own. Refused by the system: nothing is stored.
      if (key === 'start.atLogin' && !inDesktop) {
        const done = applyLogin(value === true, loginDeps());
        if (!done.ok) return fail(409, done.note);
      }
      o.store.putSetting(key, value);
      if (key === 'restore.on' && value === false) void restore.stop();   // a copy still running in the background
      return ok();
    }
    if (req.method === 'PUT' && p === '/api/providers/default') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      const { id } = r.b as { id?: unknown };
      if (!str(id) || !providers.some((x) => x.id === id) || !deps.providers!.installed(id)) return fail(400, 'id must be an installed provider.');
      o.store.putSetting('defaultProvider', id);
      return ok();
    }
    if (p === '/api/drafts' || p.startsWith('/api/drafts/')) return draftsApi(req, url, p);
    if (p === '/api/memory' || p.startsWith('/api/memory/')) return memoryApi(req, url, p);
    if (req.method === 'GET' && p === '/api/usage') return usageApi(url);
    const pm = /^\/api\/parallel(?:\/([0-9a-f]+)\/([a-z]+))?$/.exec(p);
    if (pm) {
      if (!pm[1]) {
        if (req.method === 'GET') return ok({ runs: o.store.listParallel().map((r) => ({ ...r, ended: r.tasks.every((t) => taskEnded(t.sessionId)) && !(r.job?.runBranch && jobs.has(norm(r.job.folder))), unstarted: unstartedOf(r), waits: Object.fromEntries((r.job?.runBranch ? r.job.tasks : []).flatMap((t) => { const w = waitsOn(r, t.name, endOf); return w.length ? [[t.name, w]] : []; })) })) });
        if (req.method === 'POST') {
          const r = await parse(req);
          return 'fail' in r ? r.fail : createParallelRun(r.b);
        }
      } else if (req.method === 'GET' && pm[2] === 'timings') {
        const run = o.store.listParallel().find((x) => x.id === pm[1]);
        if (!run) return fail(404, 'No such parallel run.');
        const at = Date.now();
        return ok(parallelTimings(run.tasks.map((t) => sessionTimings(o.store.readLog(t.sessionId), at)), at));
      } else if (req.method === 'POST') {
        const run = o.store.listParallel().find((x) => x.id === pm[1]);
        if (!run) return fail(404, 'No such parallel run.');
        if (pm[2] === 'stop') return ok(stopRun(run));
        if (pm[2] === 'merge') return mergeRoute(run);
        if (pm[2] === 'clean') return cleanRoute(run);
        if (pm[2] === 'resume') return park.parked() ? fail(409, PARKED_WORDS) : resumeParallel(run);   // final review non-blocking 4
        if (pm[2] === 'rerun') { const r = await parse(req); return 'fail' in r ? r.fail : rerunRoute(run, r.b); }
        if (pm[2] === 'forget') { o.store.deleteParallel(run.id); return ok(); }
        if (pm[2] === 'cap') {
          const r = await parse(req);
          if ('fail' in r) return r.fail;
          const usd = usdOf((r.b as { usd?: unknown }).usd);
          if (typeof usd === 'string') return fail(400, usd);
          o.store.setParallelCap(run.id, usd);
          return ok();
        }
      }
    }
    const del = req.method === 'DELETE' ? /^\/api\/sessions\/([^/]+)$/.exec(p) : null;
    if (del) {
      const s = sessions.get(del[1]!);
      if (!s) return fail(404, 'No such chat.');
      // Calls of an old file that the usage table does not have yet: read in first, so the totals stay when the file goes. Before the checks below, which nothing may come between.
      for (const c of o.store.conversationsOf(s.id)) await backfill?.count(c);
      if (sessions.get(s.id) !== s) return fail(404, 'No such chat.');   // a second Delete got here first
      if (s.status() === 'running' || s.status() === 'waiting') return fail(409, 'Stop the chat first.');
      if (o.store.listParallel().some((r) => r.tasks.some((t) => t.sessionId === s.id))) return fail(409, 'This chat is part of a parallel run. Use Forget run on the Agents board.');
      await s.close();
      const convs = o.store.conversationsOf(s.id);
      o.store.deleteSession(s.id); // the database first: if it throws, the chat is still in the app
      sessions.delete(s.id);
      calls.drop(s.id);
      for (const f of pinSubs) f();   // W59: the other windows drop it too
      const left: string[] = [];
      for (const c of convs) await removeConversation(o.dir, c).catch(() => left.push(path.join(o.dir, 'conversations', `${c}.jsonl`)));
      return ok({ ok: true, ...(left.length ? { left } : {}) });
    }
    const m = /^\/api\/sessions\/([^/]+)\/([a-z]+)$/.exec(p);
    if (m) {
      const s = sessions.get(m[1]!);
      if (!s) return fail(404, 'No such session.');
      if (req.method === 'GET' && m[2] === 'log') {
        const after = url.searchParams.get('after') ?? '0';
        if (!/^\d+$/.test(after)) return fail(400, 'after must be a sequence number.');
        return ok({ rows: o.store.readLog(s.id,Number(after)) });
      }
      if (req.method === 'GET' && m[2] === 'export') {
        const info = s.info();
        const title = info.title ?? '';
        const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'chat';
        const body = chatMarkdown({ title: title || 'Chat', cwd: info.cwd, ...(info.model ? { aiName: info.model } : {}), rows: o.store.readLog(s.id) });
        return { status: 200, body, headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${slug}.md"` } };
      }
      if (req.method === 'GET' && m[2] === 'timings') return ok(sessionTimings(o.store.readLog(s.id), Date.now()));
      const cwd = s.info().cwd;
      if (req.method === 'GET' && m[2] === 'branch') return ok({ branch: await branchOf(cwd, children()) });
      if (req.method === 'GET' && m[2] === 'changes') {
        const base = o.store.listParallel().find((x) => x.tasks.some((t) => t.sessionId === s.id))?.job?.head ?? 'HEAD';
        const list = await changesOf(cwd, base, children());
        const file = url.searchParams.get('file');
        if (file === null) return ok(list);
        const f = list.files.find((x) => x.path === file);
        if (!f) return fail(400, 'file must be a path of the changed files.');
        if (url.searchParams.get('text') === '1') {
          const c = confine(file, { cwd, home: o.dir });
          if (!c.ok || !c.inside) return fail(400, c.ok ? 'file must be inside the folder.' : c.reason);
          try {
            const got = readBoundedSync(c.abs, MAX);
            if (got === 'notfile' || got === 'stopped') return ok({ gone: true });
            const home = homeGuard(o.dir)(got.st);
            if (home !== 'ok') return fail(400, home === 'home' ? HOME_WORDS : HOME_UNKNOWN_WORDS);
            if (got.over) return ok({ over: true, size: Number(got.st.size) });
            return ok(binary(got.buf) ? { binary: true } : { text: got.buf.toString('utf8') });
          } catch (e) {
            if ((e as { code?: string }).code === 'ENOENT') return ok({ gone: true });
            throw e;
          }
        }
        return ok(f.untracked ? await newFileOf(cwd, children(), file) : await diffOf(cwd, list.base, children(), file));
      }
      // The "Saved skill" line of the chat: GET the file now and before (`seq` of its note row), POST `{ seq }` to undo that save.
      if (m[2] === 'skill' && (req.method === 'GET' || req.method === 'POST')) {
        const r = req.method === 'POST' ? await parse(req) : undefined;
        if (r && 'fail' in r) return r.fail;
        const seq = Number(r ? (r.b as { seq?: unknown }).seq : url.searchParams.get('seq'));
        const log = o.store.readLog(s.id);
        const row = log.find((x) => x.seq === seq && x.type === 'note');
        const d = row?.data as Partial<SkillRow> | null | undefined;
        if (!row || !d || typeof d.skill !== 'string' || typeof d.file !== 'string') return fail(404, 'No such saved skill line in this chat.');
        const learn = (d as { learn?: unknown }).learn;
        if (r && typeof learn === 'string') { // a line in the change log: the one Undo path writes it there too
          const u = await undoLearned(learn);
          if (!('refused' in u)) return ok(u);
          if (u.refused !== NO_CHANGE) return fail(409, u.refused);   // not in the log: the old path below
        }
        const pointer: SkillRow = { skill: d.skill, action: String(d.action), file: d.file, ...(typeof d.backup === 'string' ? { backup: d.backup } : {}), ...(typeof d.sha === 'string' ? { sha: d.sha } : {}) };
        if (req.method === 'GET') {
          const c = skillChange(o.dir, pointer);
          return 'refused' in c ? fail(409, c.refused) : ok(c);
        }
        if (log.some((x) => x.type === 'note' && (x.data as { undid?: unknown } | null)?.undid === seq)) return fail(409, 'This save is undone already.');
        // a newer save of the same skill that was not undone: undoing this one would take that along or clash with it
        const newer = log.some((x) => x.seq > seq && x.type === 'note' && (x.data as { skill?: unknown } | null)?.skill === d.skill && !log.some((y) => y.type === 'note' && (y.data as { undid?: unknown } | null)?.undid === x.seq));
        if (newer) return fail(409, 'The skill was saved again after this. Undo the newest save first.');
        const u = undoSkill(o.dir, pointer);
        forgetSkills();
        if ('refused' in u) return fail(409, u.refused);
        const made = o.store.appendLog(s.id, { type: 'note', data: { text: u.undone, undid: seq } });
        deps.onRow?.(made);
        return ok({ undone: u.undone });
      }
      if (req.method === 'GET' && m[2] === 'workflow') {
        const p = url.searchParams.get('path');
        return p ? readWorkflow(cwd, o.dir, p, skillPlaybooks(cwd).map((s) => s.playbook!)) : fail(400, 'path must be a non-empty string.');
      }
      if (req.method === 'DELETE' && m[2] === 'workflow') {
        const p = url.searchParams.get('path');
        return p ? deleteWorkflow(cwd, o.dir, p, skillPlaybooks(cwd).map((s) => s.playbook!)) : fail(400, 'path must be a non-empty string.');
      }
      if (req.method === 'PUT' && m[2] === 'workflow') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { path: p, text, create, was } = r.b;
        if (!str(p) || !p || !str(text)) return fail(400, 'path and text must be strings.');
        if (create !== undefined && typeof create !== 'boolean') return fail(400, 'create must be a boolean.');
        if (was !== undefined && !str(was)) return fail(400, 'was must be a string.');
        return writeWorkflow(cwd, o.dir, p, text, create === true, o.redactor?.has, skillPlaybooks(cwd).map((s) => s.playbook!), was);
      }
      if (req.method === 'POST' && m[2] === 'preview') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { path: p, text, stepId, workflow } = r.b;
        if (stepId !== undefined && !str(stepId)) return fail(400, 'stepId must be a string.');
        if (workflow === undefined) {
          if (!str(p) || !p || !str(text)) return fail(400, 'path and text must be strings.');
          return previewWorkflow(cwd, o.dir, p, text, stepId, skillPlaybooks(cwd).map((s) => s.playbook!));
        }
        if (!str(p) || !p || text !== undefined) return fail(400, 'Send a path and either text or workflow.');
        if (!isObject(workflow) || !Array.isArray(workflow.steps) || !Array.isArray(workflow.autos) || !Array.isArray(workflow.always) || !isObject(workflow.budget)) return fail(400, 'The playbook model is malformed.');
        let printed: string;
        try { printed = printWorkflow(workflow as unknown as Workflow); } catch { return fail(400, 'The playbook model is malformed.'); }
        const out = previewWorkflow(cwd, o.dir, p, printed, stepId, skillPlaybooks(cwd).map((s) => s.playbook!));
        return out.status === 200 ? { ...out, body: { ...(out.body as object), text: printed } } : out;
      }
      if (m[2] === 'restore' && req.method === 'GET') {
        const q = (k: string) => url.searchParams.get(k) ?? undefined;
        return flow(() => previewRestore(flowDeps, s, { point: q('point'), to: q('to'), file: q('file') }));
      }
      if (m[2] === 'restore' && req.method === 'POST') {
        const r = await parse(req);
        return 'fail' in r ? r.fail : flow(() => applyRestore(flowDeps, s, r.b as Record<string, unknown>));
      }
      if (req.method === 'GET' && m[2] === 'points') {
        const pid = url.searchParams.get('point');
        const file = url.searchParams.get('file');
        if (pid === null || !POINT_ID.test(pid)) return fail(400, 'point must be a restore point id.');
        const row = o.store.readLog(s.id).find((x) => x.type === 'point' && (x.data as PointRow | null)?.id === pid);
        if (!row) return fail(404, 'No such restore point in this chat.');
        const pt = row.data as PointRow;
        if (!pt.before || !pt.after) return fail(404, 'This job has no restore point.');
        if (file === null || !pt.files.some((f) => f.path === file)) return fail(400, 'file must be a path of the changed files.');
        if ((await restore.timeOf(cwd, pt.before)) === undefined) return fail(410, `This restore point was removed after ${readRestore(o.store).keepDays} days.`);
        const got = await restore.filePatch(cwd, pt.before, pt.after, file);
        return 'why' in got ? fail(500, got.why) : ok(got);
      }
      if (req.method === 'POST' && m[2] === 'choose') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { point, to } = r.b as { point?: unknown; to?: unknown };
        if (!str(point) || !POINT_ID.test(point)) return fail(400, 'point must be a restore point id.');
        if (to !== 'kept' && to !== 'revised' && to !== 'restored') return fail(400, "to must be 'kept' or 'revised'.");
        return fromAck(s.choose({ id: point, to, at: Date.now() }));
      }
      if (req.method === 'POST' && m[2] === 'check') {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const { point } = r.b as { point?: unknown };
        return str(point) && POINT_ID.test(point) ? fromAck(s.checkNow(point)) : fail(400, 'point must be a restore point id.');
      }
      if (req.method === 'POST' && m[2] === 'branch') {
        const r = await parse(req);
        return 'fail' in r ? r.fail : branch(s, (r.b as { seq?: unknown }).seq);
      }
      if (req.method === 'POST' && m[2] === 'message') beforeMessage(cwd);
      if (req.method === 'POST' && Object.hasOwn(actions, m[2]!)) {
        const r = await parse(req);
        if ('fail' in r) return r.fail;
        const closed = new AbortController();
        res.on('close', () => { if (!res.writableEnded) closed.abort(); });
        takeOver(s, m[2]!);
        return actions[m[2]!]!(s, r.b, ctxFor(closed.signal));
      }
    }
    return modRoute(req, url);
  }

  /** What a route mod gets (W46). */
  const routeHost: RouteHost = {
    dir: o.dir,
    chat: (id) => { const i = sessions.get(id)?.info(); return i ? { cwd: i.cwd, title: i.title ?? '' } : undefined; },
    findText: (q, limit) => o.store.findText(q, limit),
    redact,
    has: (s) => !!o.redactor?.has(s),
    shellTool: () => shellToolName(process.platform, readSetting(o.store, 'shell.windows') === 'bash'),
  };
  const routeHandlers = new WeakMap<RegisteredRoute, (r: RouteReq) => Promise<RouteReply> | RouteReply>();
  /** The last answer of `dispatch`: a route a tool mod added, only where core has none. The checks of `handle` have run already. */
  async function modRoute(req: http.IncomingMessage, url: URL): Promise<Reply> {
    const m = /^\/api\/([a-z][a-z0-9-]{0,39})(?:\/(.*))?$/.exec(url.pathname);
    const held = m ? mods.registry.get<RegisteredRoute>('route-impl', m[1]!) : undefined;
    if (!m || !held) return fail(404, 'Not found.');
    let body: Record<string, unknown> = {};
    if (req.method !== 'GET' && req.method !== 'DELETE') {
      const r = await parse(req);
      if ('fail' in r) return r.fail;
      body = r.b as Record<string, unknown>;
    }
    let handler = routeHandlers.get(held);
    if (!handler) routeHandlers.set(held, (handler = held.factory(routeHost)));
    const r = await handler({ method: req.method ?? 'GET', sub: m[2] ?? '', query: url.searchParams, body });
    return { status: r.status, body: hide(r.body) };
  }

  /** A person (the app or a channel) acting in a chat ends the scheduler's rule for it (W44): only the scheduler's own first message runs under a job's `autoApprove`. */
  function takeOver(s: Session, action: string) {
    if (['message', 'answer', 'card', 'run', 'resume', 'template', 'goal'].includes(action)) s.settings({ chatAuto: null });
  }

  /** What a message warms before it is read. */
  function beforeMessage(cwd: string) {
    memory?.warm(cwd);
    void drafts.tidy(cwd, { auto: true }).catch(() => undefined);
  }
  /** What a session action is given: the route's and a channel's. */
  function ctxFor(signal: AbortSignal): Ctx {
    return { signal, store: o.store, describe: describeModel, describeEffort, installed: deps.providers!.installed, warm: warmOne, palette, skillNames, templateText: (id) => templateText(mods, id), mediaRef: (sha, name) => mediaRef(o.dir, sha, name, redact), learned: learnedCommand,
      pinsChanged: () => { for (const f of pinSubs) f(); } };
  }

  /** Rows of one chat the replay reads and sends before it lets other work run. */
  const REPLAY_STEP = 200;
  function stream(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const after = new Map<string, number>();
    for (const part of (url.searchParams.get('after') ?? '').split(',')) {
      const i = part.lastIndexOf(':');
      const n = Number(part.slice(i + 1));
      if (i > 0 && Number.isInteger(n) && n >= 0) after.set(part.slice(0, i), n);
    }
    // `only`: the chats a client (the CLI) started; without it every chat's rows come, as the app reads them.
    const asked = url.searchParams.get('only');
    const only = asked === null ? undefined : new Set(asked.split(',').filter(Boolean));
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.flushHeaders();
    // The replay goes chat by chat with a breath between, so many or long chats do not freeze the server. The chats on screen (`first`) go first.
    // A new row of a chat whose turn is still to come is not sent live: the replay reads it from the store, in order.
    const first = (url.searchParams.get('first') ?? '').split(',').filter((id) => sessions.has(id));
    const waiting = new Set([...first, ...sessions.keys()].filter((id) => !only || only.has(id)));
    const sent = new Map<string, number>();
    let gone = false;
    const put = (row: LogRow) => { sent.set(row.sessionId, row.seq); return res.write(`data: ${JSON.stringify(row)}\n\n`); };
    const write = (row: LogRow) => { if ((!only || only.has(row.sessionId)) && !waiting.has(row.sessionId) && row.seq > (sent.get(row.sessionId) ?? 0)) put(row); };
    subs.add(write);
    pages.add(write);
    const breath = (full: boolean) => new Promise<void>((next) => {
      if (!full || gone) return void setImmediate(next);
      const on = () => { res.off('drain', on); res.off('close', on); next(); };
      res.on('drain', on);
      res.on('close', on);
    });
    let offCalls = () => {};
    // W66: a named event too. A piece of a reply to add; no text: drop what is shown.
    const words = (chat: string, text?: string) => { if (!only || only.has(chat)) res.write(`event: said\ndata: ${JSON.stringify({ chat, text })}\n\n`); };
    const replay = async () => {
      for (const id of waiting) {
        // Read step by step until nothing is new (W63: reading a long chat in one go froze the server for over a second). Rows may come while this
        // waits. The last read and the delete are in one tick, so no row falls between.
        for (let rows = o.store.readLog(id, after.get(id) ?? 0, REPLAY_STEP); rows.length; rows = o.store.readLog(id, sent.get(id), REPLAY_STEP)) {
          let room = true;
          for (const row of rows) room = put(row);
          await breath(!room);
          if (gone) return;
        }
        waiting.delete(id);
      }
      res.write('event: replay_done\ndata: {}\n\n');
      // W55: a named event, so the CLI's reader of rows never sees it. What is held now, then each change.
      const figure = (c: LiveCall) => { if (!only || only.has(c.chat)) res.write(`event: call\ndata: ${JSON.stringify(c)}\n\n`); };
      calls.all().forEach(figure);
      offCalls = calls.subscribe(figure);
      said.forEach((text, chat) => words(chat, text));
      saidSubs.add(words);
    };
    replay().catch((e: unknown) => { console.error('[reins] the chats could not be sent to the app:', e); res.destroy(); });   // the app connects again
    // W48: the park state changed; the page reads GET /api/park again.
    const parkEvent = () => res.write('event: park\ndata: {}\n\n');
    parkSubs.add(parkEvent);
    // W57: a chat was pinned or unpinned. Not a log row: that would change the chat's "last used" time.
    const chatsEvent = () => res.write('event: chats\ndata: {}\n\n');
    pinSubs.add(chatsEvent);
    const modelsEvent = () => res.write('event: models\ndata: {}\n\n');
    modelSubs.add(modelsEvent);
    watchers++;
    // A named event, not a comment: the page cannot see comments, and it needs to know the server is still answering (W49 T9).
    const beat = setInterval(() => res.write('event: beat\ndata: {}\n\n'), o.heartbeatMs ?? BEAT_MS);
    req.on('close', () => { gone = true; clearInterval(beat); subs.delete(write); pages.delete(write); parkSubs.delete(parkEvent); pinSubs.delete(chatsEvent); modelSubs.delete(modelsEvent); offCalls(); saidSubs.delete(words); watchers--; });
  }

  // The one place a JSON reply leaves: whatever a route built (a workflow's text, a thrown error's words, a file name) is run through the
  // redactor here, once. Header values (a download's name) keep the check of their own route.
  const send = (res: http.ServerResponse, r: Reply) => sendJson(res, { ...r, body: hide(r.body) });

  // The bytes of a sha with the SNIFFED type (never one a client named), as the mod icon route serves a file: sandboxed, nosniff. The bytes of a sha
  // never change, so the cache is for good. Only images and sounds show in place; the rest is a download with no file name (a sha has no one name).
  async function serveMedia(res: http.ServerResponse, sha: string) {
    const ref = await mediaRef(o.dir, sha, '', redact);
    if (!ref) return send(res, fail(404, 'Not found.'));
    const ctl = new AbortController();
    res.on('close', () => ctl.abort());
    let body: Buffer;
    try { body = await readMedia(o.dir, sha, ctl.signal); } catch (e) {
      if (ctl.signal.aborted) return;   // the page left (a reload): nobody waits for the bytes
      throw e;
    }
    res.writeHead(200, {
      'content-type': ref.mime, 'content-length': body.length, 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=31536000, immutable',
      ...(INLINE.test(ref.mime) ? {} : { 'content-disposition': 'attachment' }),
    });
    res.end(body);
  }
  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    try {
      if (req.headers.host !== host) return send(res, fail(403, 'Bad Host header.'));
      if (req.headers.origin !== undefined && req.headers.origin !== origin) return send(res, fail(403, 'Bad Origin header.'));
      let url: URL;
      try {
        url = new URL(req.url ?? '/', origin);
      } catch {
        return send(res, fail(400, 'Bad URL.'));
      }
      if (!url.pathname.startsWith('/api/')) {
        return o.appDir && req.method === 'GET' ? serveStatic(o.appDir, url.pathname, res) : send(res, fail(404, 'Not found.'));
      }
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      const given = bearer ?? (url.pathname === '/api/stream' ? url.searchParams.get('token') : null);
      if (given === null || given === undefined || !sameToken(given, token)) return send(res, fail(401, 'A valid token is required.'));
      if (req.method === 'GET' && url.pathname === '/api/stream') return stream(req, res, url);
      // Media: raw bytes in and out, so neither goes through dispatch (a 1 MB JSON parse) or send (hide() would change the bytes).
      if (req.method === 'POST' && url.pathname === '/api/media') return send(res, ok(await putMedia(o.dir, req, decodeURIComponent(String(req.headers['x-name'] ?? 'file')), redact)));
      const mm = req.method === 'GET' ? /^\/api\/media\/([^/]+)$/.exec(url.pathname) : null;
      if (mm) return await serveMedia(res, mm[1]!);   // awaited, so its error is caught below: lost, it ended the whole server
      send(res, await dispatch(req, res, url));
    } catch (e) {
      // A fixed message: the text of an error can carry paths. The reason goes to server.log.
      if (!(e instanceof KeyInIdentity)) lost(`${req.method} ${(req.url ?? '').split('?')[0]}`, e);
      if (res.headersSent) res.end();
      else if (e instanceof KeyInIdentity) send(res, fail(400, KEY_IN_IDENTITY)); // the caller's own text, refused: a plain answer, never repeated
      else send(res, fail(500, INTERNAL));
    }
  }

  // W32: the scheduler's host. A scheduled chat is made as `reins ask` makes one (cli/ask.ts), inside this server. No fence. It follows the global auto-approve setting unless the job has its own `autoApprove`, which holds in that chat only (a row, never the setting) until a person acts there or the run ends.
  let scheduler: Scheduler | undefined;
  const schedulerHost: SchedulerHost = {
    dir: o.dir,
    now: o.schedulerClock?.now ?? Date.now,
    every: o.schedulerClock?.every ?? ((ms, fn) => { const t = setInterval(fn, ms); t.unref(); return () => clearInterval(t); }),
    setting: (key) => (key in SETTINGS ? readSetting(o.store, key as keyof typeof SETTINGS) : o.store.getSetting(key)),
    mods,
    redact,
    has: (s) => !!o.redactor?.has(s),
    // The strict checks of `create`, and the price test of a chat limit (a job with no model: the provider's default).
    checkModel: (j, needPrice) => {
      const provider = j.provider === undefined ? defaultProvider() : providers.find((p) => p.id === j.provider);
      if (!provider) return j.provider === undefined ? 'No provider is installed. Add one in Settings > Mods.' : 'That provider is not installed.';
      if (j.model && !describeModel(provider.id, j.model.trim(), undefined).listed) return "Unknown model for this session's provider.";
      if (j.effort && !describeEffort(provider.id, j.effort).listed) return 'Unknown reasoning level.';
      if (needPrice && !deps.priced!(provider.id, j.model || undefined)) return 'This model has no price, so it cannot have a cap.';
      return undefined;
    },
    startChat: async (j) => {
      const job = j as { cwd: string; name: string; prompt?: string; playbook?: string; provider?: string; model?: string; effort?: string; role?: string; capUsd?: number; autoApprove?: unknown };
      let file: string | undefined;
      if (job.prompt === undefined) {
        const named = job.playbook ?? '';
        if (path.isAbsolute(named)) file = named;
        else {
          const all = deps.agentTools!.workflows(job.cwd);
          const found = playbookLookup(named, { templates: [], workflows: all, chatLeft: undefined, hasCheck: true });
          if ('refused' in found) return { error: found.refused };
          file = all.find((w) => w.id === found.entry.id)?.path;
        }
        if (!file) return { error: 'The playbook has no file.' };
      }
      // W34 D8: job model > job role > the `jobs` default role > today. With no role mapped, `create` runs as it did.
      const byRole = job.model || job.provider ? undefined : roleRun(job.role, 'jobs');
      const on = byRole && 'model' in byRole ? byRole : undefined;
      const made = create({ cwd: job.cwd, sameAsLast: true, strict: true, title: `Scheduled: ${job.name}`, ...(job.provider ? { engine: job.provider } : on ? { engine: on.provider } : {}), ...(job.model ? { model: job.model } : on ? { model: on.model } : {}), ...(job.effort ? { effort: job.effort } : on?.effort ? { effort: on.effort } : {}) });
      if (made.status !== 200) return { error: (made.body as { error?: string }).error ?? 'Reins could not start a chat here.' };
      const id = (made.body as { id: string }).id;
      if (byRole && 'words' in byRole) noteOnce(id, byRole.words);
      const s = sessions.get(id)!;
      s.reviewOff();
      if (typeof job.autoApprove === 'boolean') s.settings({ chatAuto: job.autoApprove });
      const cap = job.capUsd ?? (readSetting(o.store, 'cron.capUsd') || undefined);
      if (cap) {
        const set = s.settings({ capUsd: cap });
        if (!set.ok) return { error: set.error };
      }
      const sent = file !== undefined ? s.runFile(file) : s.message(job.prompt!);
      return sent.ok ? { sessionId: id } : { error: sent.error };
    },
    runScript: (s) => runJobScript({ ...s, env: children, redactStream: sender.redactStream! }),
    hasChat: (id) => sessions.has(id),
    chatState: (id) => {
      const s = sessions.get(id);
      if (!s) return undefined;
      const rows = o.store.readLog(id);
      const q = s.open()[0];
      const text = rows.filter((r) => r.type === 'turn_ended').map((r) => (r.data as { text?: unknown } | null)?.text).reverse().find((t): t is string => typeof t === 'string' && t.trim() !== '');
      const last = rows.filter((r) => r.type === 'turn_ended' || r.type === 'turn_failed').at(-1);
      const st = s.status();
      return {
        status: st === 'running' || st === 'waiting' ? st : 'idle',
        ...(q ? { question: { kind: q.kind, line: redact(q.prompt.split('\n')[0]!.slice(0, 200)) } } : {}),
        ...(text ? { text: redact(text) } : {}),
        costUsd: spentOf(rows).usd,
        ...(last?.type === 'turn_failed' ? { failed: true } : {}),
        ...(park.cut(id) ? { cut: true } : {}),
      };
    },
    stop: (id) => { sessions.get(id)?.card('', 'stop'); },
    release: (id) => { sessions.get(id)?.settings({ chatAuto: null }); },
    note: (id, text) => { if (sessions.has(id)) deps.onRow?.(o.store.appendLog(id, { type: 'note', data: { text: redact(text) } })); },
    watch: (id, text) => { if (sessions.has(id)) deps.onRow?.(o.store.appendLog(id, { type: 'watch', data: watchRow('died', 'job', 'Scheduled job', redact(text)) as unknown as Record<string, unknown> })); },
  };

  // W39 D1: a channel mod's host. It gives the mod the chats as the app has them, through the app's own actions; no member names a folder of the mod's own.
  type Running = { channel?: Channel; running: boolean; stopping?: boolean; subs: Set<(row: LogRow) => void> };
  const channels = new Map<string, Running>();
  /** The sessions the parallel runs own: what the app's chat list leaves out (`groupedIds`, app/src/parallel.ts). */
  const taskSessions = () => new Set(o.store.listParallel().flatMap((r) => r.tasks.map((t) => t.sessionId)));
  const channelChat = (s: Session, tasks = taskSessions()): ChannelChat => {
    const r = s.info();
    // ponytail: the whole log is read for each chat at each call; keep the goal and the spend in the store when there are thousands of chats.
    const rows = o.store.readLog(s.id);
    const goal = ([...rows].reverse().find((x) => x.type === 'goal')?.data as { text?: unknown } | null | undefined)?.text;
    const spent = spentOf(rows);
    return hide({
      id: s.id, cwd: r.cwd, title: r.title ?? '', status: s.status(), updatedAt: r.updatedAt,
      provider: r.engine, model: r.model ?? providers.find((p) => p.id === r.engine)?.defaultModel ?? '',
      ...((m) => (m ? { modelLabel: m } : {}))(((p) => (p ? list(p).find((x) => x.id === (r.model ?? p.defaultModel))?.label : undefined))(providers.find((p) => p.id === r.engine))),
      ...(r.effort ? { effort: r.effort, effortLabel: describeEffort(r.engine, r.effort).label } : {}),
      goal: str(goal) ? goal : '', spentUsd: spent.usd, spentUnknown: spent.unknown,
      ...(tasks.has(s.id) ? { task: true as const } : {}),
    });
  };
  const channelProjects = (): ChannelProject[] => {
    const by = new Map<string, ChannelProject>();
    for (const s of sessions.values()) {
      const { cwd, updatedAt } = s.info();
      const p = by.get(cwd) ?? { cwd, name: path.basename(cwd) || cwd, chats: 0, last: 0 };
      by.set(cwd, { ...p, chats: p.chats + 1, last: Math.max(p.last, updatedAt) });
    }
    return [...by.values()].sort((a, b) => b.last - a.last);
  };
  const APP_ONLY = 'Answer this in the Reins app.';
  /** What only the app may do, held at the seam: a spending limit, and the answer to a USD card or to a bound gate. */
  const appOnly = (id: string, action: string, body: Record<string, unknown>): Reply | undefined => {
    if (action === 'settings' && body.capUsd !== undefined) return fail(403, APP_ONLY);
    if (action !== 'answer') return undefined;
    const q = o.store.readLog(id).find((r) => r.type === 'question' && (r.data as Question).id === body.questionId)?.data as Question | undefined;
    return q && (q.kind === 'usd' || (q.kind === 'gate' && q.human)) ? fail(403, APP_ONLY) : undefined;
  };
  /** Choices for one arg of a chat's command: its models, its reasoning levels, or (the playbook command) the folder's playbooks. */
  const channelSuggest = (id: string, arg: string, typed: string): Array<{ label: string; value: string }> => {
    const s = sessions.get(id);
    if (!s) return [];
    const { cwd, engine } = s.info();
    let all: Array<{ label: string; value: string }> = [];
    if (arg === 'model') all = groups().flatMap((g) => g.models.map((m) => ({ label: `${m.label || m.id} (${g.label || g.id})`, value: `${g.id}:${m.id}` })));
    else if (arg === 'effort') all = (providers.find((p) => p.id === engine)?.efforts ?? []).map((e) => ({ label: e.label, value: e.id }));
    else if (commandList().some((c) => c.playbook === true && c.arg === arg)) all = ((workflows(cwd).body as { workflows?: Array<{ path: string; name: string }> }).workflows ?? []).map((w) => ({ label: w.name, value: w.path }));
    const t = typed.toLowerCase();
    return hide(all.filter((c) => c.label.toLowerCase().includes(t) || c.value.toLowerCase().includes(t)));
  };
  /** The logged `question` rows of what is open now: `s.open()` alone has no `human` and no `detail`. */
  const channelQuestions = (id: string): Array<Record<string, unknown>> => {
    const open = sessions.get(id)?.open() ?? [];
    if (!open.length) return [];
    const asked = o.store.readLog(id).filter((r) => r.type === 'question').map((r) => r.data as Record<string, unknown>);
    return hide(asked.filter((d) => open.some((q) => q.id === d.id)));
  };
  const channelAct = async(id: string, action: string, body: Record<string, unknown>): Promise<ChannelAck> => {
    const no = (r: Reply): ChannelAck => ({ ok: false, status: r.status, error: hide((r.body as { error: string }).error) });
    const s = sessions.get(id);
    if (!s) return no(fail(404, 'No such session.'));
    if (!Object.hasOwn(actions, action) || !isObject(body)) return no(fail(404, 'Not found.'));
    try {
      const refuse = (a: string, b: Record<string, unknown>) => appOnly(id, a, b);
      const held = refuse(action, body);
      if (held) return no(held);
      const ctx: Ctx = { ...ctxFor(new AbortController().signal), refuse };
      if (action === 'message') {
        beforeMessage(s.info().cwd);
        // The origin window: every ref is resolved before the watch, so the action reaches `s.message` in microtask turns only and no app request can land between.
        const key = (sha: string, name: string) => JSON.stringify([sha, name]);
        const refs = new Map<string, Media | undefined>();
        for (const m of Array.isArray(body.media) ? (body.media as unknown[]) : []) {
          if (!isObject(m) || !str(m.sha) || (m.name !== undefined && !str(m.name))) continue; // the action refuses it
          const name = m.name ?? 'file';
          refs.set(key(m.sha, name), await ctx.mediaRef(m.sha, name));
        }
        ctx.mediaRef = async (sha, name) => refs.get(key(sha, name));
      }
      const seqs: number[] = [];
      // A row Reins wrote itself (`by`: a wake can run in a microtask) and a turn of queued cards are not this call's.
      const watch = (row: LogRow) => {
        if (row.sessionId !== id) return;
        const d = row.data as { role?: unknown; by?: unknown; fromCards?: unknown } | null | undefined;
        if (row.type === 'card_queued' || row.type === 'answer' || (row.type === 'message' && d?.role === 'user' && !d.by && !d.fromCards)) seqs.push(row.seq);
      };
      let r: Reply;
      subs.add(watch);
      takeOver(s, action);
      try { r = await actions[action]!(s, body as Body, ctx); } finally { subs.delete(watch); }
      return r.status === 200 ? { ok: true, seqs } : no(r);
    } catch (e) {
      if (!(e instanceof KeyInIdentity)) lost(`channel action ${action}`, e);
      return no(e instanceof KeyInIdentity ? fail(400, KEY_IN_IDENTITY) : fail(500, INTERNAL));
    }
  };
  const channelHost = (id: string, live: Running): ChannelHost => {
    const off = 'This channel is stopped.';
    return {
      dir: o.dir,
      now: Date.now,
      key: (name) => readSecrets(o.dir).get(`${id}:${name}`),
      redact,
      autoApprove: () => !!readSetting(o.store, 'autoApprove'),
      setting: (key) => (key in SETTINGS ? readSetting(o.store, key as keyof typeof SETTINGS) : o.store.getSetting(key)),
      chats: () => { const tasks = taskSessions(); return [...sessions.values()].map((s) => channelChat(s, tasks)).sort((a, b) => b.updatedAt - a.updatedAt); },
      chat: (chatId) => { const s = sessions.get(chatId); return s ? channelChat(s) : undefined; },
      rows: (chatId, after) => (sessions.has(chatId) ? hide(o.store.readLog(chatId, after)) : []),
      projects: channelProjects,
      open: (cwd, title) => {
        if (!live.running) return { error: off };
        if (!channelProjects().some((p) => p.cwd === cwd)) return { error: 'Pick a project Reins already knows.' };
        try {
          const made = create({ cwd, title, sameAsLast: true });
          if (made.status !== 200) return { error: hide((made.body as { error: string }).error) };
          return { id: (made.body as { id: string }).id };
        } catch (e) {
          return { error: e instanceof KeyInIdentity ? KEY_IN_IDENTITY : 'Reins could not start a chat here.' };
        }
      },
      act: async (chatId, action, body) => (live.running ? channelAct(chatId, action, body) : { ok: false, status: 409, error: off }),
      commands: () => hide(commandList().map(({ mod: _, ...c }) => c as Command)),
      items: (cwd) => (path.isAbsolute(cwd) ? hide(palette(cwd).items.filter((i) => i.chip !== 'tags')) : []),
      suggest: channelSuggest,
      questions: channelQuestions,
      putMedia: async (bytes, name) => {
        if (!live.running) return { error: off };
        try {
          const m = await putMedia(o.dir, bytes, name, redact);
          return { sha: m.sha, name: m.name, size: m.size, mime: m.mime };
        } catch { return { error: 'The file could not be stored.' }; } // an fs error names a folder
      },
      readMedia: (sha) => readMedia(o.dir, sha),
      fileMedia: async (chatId, file) => { const s = sessions.get(chatId); return s ? chatMedia(o.dir, s.info().cwd, file, redact) : { error: 'No such chat.' }; },
      note: (chatId, text) => { if ((live.running || live.stopping) && sessions.has(chatId)) deps.onRow?.(o.store.appendLog(chatId, { type: 'note', data: { text: redact(text) } })); },
      onRow: (fn) => {
        const f = (row: LogRow) => {
          if (!live.running) return;
          try { fn(row); } catch { /* a throw costs only the mod, never the chat's turn */ }
        };
        live.subs.add(f);
        subs.add(f);
        return () => { live.subs.delete(f); subs.delete(f); };
      },
    };
  };
  /** Stops a running channel at once; `stop()` is waited for at most 2 s. Nothing it still holds sees a row after this. */
  const stopChannel = async (id: string) => {
    const run = channels.get(id);
    if (!run?.running) return;
    run.running = false;
    run.stopping = true;   // its own stop() may still leave one note (dropped sends); nothing else
    for (const f of run.subs) subs.delete(f);
    run.subs.clear();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([Promise.resolve().then(() => run.channel?.stop()).catch(() => undefined), new Promise<void>((r) => { timer = setTimeout(r, 2000); })]);
    } finally { clearTimeout(timer); run.stopping = false; }
  };
  /** After a reload: each channel still running is told. */
  const channelsChanged = () => {
    for (const run of channels.values()) if (run.running) void Promise.resolve().then(() => run.channel?.changed?.()).catch(() => undefined);
  };
  /** After a reload: stop each running channel whose mod is no longer in force. */
  const dropChannels = async () => {
    const live = new Set(activeChannels(mods).map((c) => c.id));
    await Promise.all([...channels.keys()].filter((id) => !live.has(id)).map(stopChannel));
  };

  const trail = requestTrail();
  const server = http.createServer((req, res) => {
    // W49 T9: the trail a stall report reads (the long-lived stream is not a request that blocks anything).
    const route = (req.url ?? '').split('?')[0]!;
    if (route !== '/api/stream') res.once('close', trail.start(`${req.method} ${route}`));
    void handle(req, res);
  });
  const listen = (p: number) => new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  let moved: { from: number; to: number } | undefined;
  try {
    await listen(o.port ?? 0);
  } catch (e) {
    // EACCES too: Windows keeps ranges for Hyper-V and WSL, and a port in one fails that way
    if (!o.fallback || o.port === undefined || !['EADDRINUSE', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    await listen(0);
    moved = { from: o.port, to: (server.address() as AddressInfo).port };
  }
  const port = (server.address() as AddressInfo).port;
  host = `127.0.0.1:${port}`;
  origin = `http://${host}`;
  // The prune (`gc --prune=now`) runs 10 minutes after boot, so the first restore point is not queued behind it; the spilled tool output of chats older than 14 days goes with it.
  const sweep = () => {
    void restore.prune().catch(() => undefined);
    const conv = path.join(o.dir, 'conversations');
    // ponytail: a fixed 14 days; a conversation file itself goes only when its chat is deleted
    for (const n of fs.existsSync(conv) ? fs.readdirSync(conv) : []) {
      const d = path.join(conv, n);
      try {
        if (!n.endsWith('.out')) continue;
        // The newest file counts, not the folder's own time: a log that still grows does not change that one.
        const newest = Math.max(fs.statSync(d).mtimeMs, ...fs.readdirSync(d).map((f) => fs.statSync(path.join(d, f)).mtimeMs));
        if (Date.now() - newest > 14 * 24 * 60 * 60 * 1000) fs.rmSync(d, { recursive: true, force: true });
      } catch { /* a folder in use stays */ }
    }
    // W32: the files a scheduled job's delivery wrote, <home>/cron/output/<job>/*, go after 14 days too.
    pruneOutput(o.dir, Date.now());
  };
  // W49 T9: a freeze of the event loop over 1 s leaves a line in stderr and in <home>/stalls.log, with the requests that ran in it.
  const stopLoopWatch = watchLoop({ onStall: (ms, endedAt) => {
    const line = `[reins] the event loop was blocked for ${ms} ms, ending ${new Date(endedAt).toISOString()}. Requests in that time: ${trail.during(ms, endedAt).join(', ') || 'none'}.\n`;
    process.stderr.write(line);
    try { fs.appendFileSync(path.join(o.dir, 'stalls.log'), line); } catch { /* the trace is best effort */ }
  } });
  const bootPrune = setTimeout(sweep, 10 * 60 * 1000);
  bootPrune.unref();
  const pruneTimer = setInterval(sweep, 24 * 60 * 60 * 1000);
  pruneTimer.unref();
  let locked = false;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= (async () => {
    clearInterval(pruneTimer);
    stopLoopWatch();
    clearTimeout(bootPrune);
    scheduler?.stop();
    await restore.stop(true);
    await Promise.all([...channels.keys()].map(stopChannel));
    subs.clear();
    closingNow = true;   // before `stopAll`: an item stopped here wakes nobody
    park.close();        // a park's waits stop reading the chats before the store closes
    background.stopAll('Reins closed');
    backfill?.stop();
    await backfill?.done;   // before the caller closes the store
    closeBrowser();
    catalog?.close();
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await stopped;
    stopJobs.abort();
    queue.close();
    await Promise.allSettled(jobs.values());
    await Promise.all([...sessions.values()].map((s) => s.shutdown()));
    await Promise.allSettled(lanes.map((l) => l.settle()));
    await memory?.stopAll();
    o.stopPicker?.();
    if (reloadMods) mods.reload = reloadMods;
    await mcpPool.stopAll();
    ownMods?.dispose();
    if (locked && o.lockFile) releaseLock(o.lockFile, process.pid);
  })());

  if (o.lockFile) {
    const got = takeLock(o.lockFile, { pid: process.pid, port, token, boot: bootTime() });
    if (!got.ok) {
      await close();
      throw Object.assign(new Error(`Reins is already serving on port ${got.running.port}.`), { running: got.running });
    }
    locked = true;
    if (o.fallback) saveLast(o.dir, { port, token });
  }
  try {
    const past: BgItem[] = [];
    const cut: Cut[] = [];
    background.seed(recover(o.store, past, cut));
    background.restore(past);
    park.boot(sudden, cut);   // park.json is written now, before the chats open (review non-blocking 10)
    // The plain login item is made again at each start while the setting is on (a moved install gets the new paths). Off writes nothing.
    if (!inDesktop && readSetting(o.store, 'start.atLogin') === true) {
      const done = applyLogin(true, loginDeps());
      if (!done.ok) process.stderr.write(`[reins] ${done.note}\n`);   // final review non-blocking 2: a failure is not silent
    }
    for (const row of o.store.listSessions()) sessions.set(row.id, openSession(deps, row));
    // ponytail: the first 8 known folders only; a later one is built when its chat opens (the wait there is bounded at 1.5 s).
    for (const cwd of [...new Set(o.store.listSessions().map((r) => r.cwd))].slice(0, 8)) void warmSkills(skillAsk(cwd));
    dropGone();
    for (const r of o.store.listParallel()) if (r.job?.runBranch) wave.kick(r.id); // a task that ended before the kill has no other trigger
    engines = await probeNow();
  } catch (e) {
    await close();
    throw e;
  }
  o.warmPicker?.();
  void catalog?.refresh(); // once at start; the disk copy is served meanwhile
  // W55: the calls of older conversation files, read once, behind the server.
  backfill = startBackfill({ dir: o.dir, store: o.store, redact: (t) => (o.redactor ? o.redactor.redact(t) : t), log: (m) => process.stderr.write(`[reins] ${m}\n`) });
  // W32: one scheduler per server, the mod in force. It starts after boot, so the sessions it reads are open.
  const sched = activeScheduler(mods);
  if ('factory' in sched) {
    scheduler = sched.factory(schedulerHost);
    scheduler.start();
  }
  // W36: each active channel mod starts after the scheduler. A factory or `start` that throws costs only that channel.
  for (const c of activeChannels(mods)) {
    const run: Running = { running: false, subs: new Set() };
    try {
      run.channel = c.factory(channelHost(c.id, run));
      channels.set(c.id, run);
      run.running = true;
      run.channel.start();
    } catch (e) {
      run.running = false;
      for (const f of run.subs) subs.delete(f);
      run.subs.clear();
      const why = redact(e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300).replace(/\.$/, '');
      channelFailed.set(c.id, why);
      logLine(o.dir, `The chat channel ${c.id} did not start: ${why}`);
      mods.problems.push(`The chat channel \`${c.id}\` could not start.`);
    }
  }
  const active = (): Active => ({
    busy: [
      // A chat with a live background item counts as running: the server stays open for it (W33 D3).
      ...[...sessions.values()].flatMap((s) => { const st = s.status(); return st === 'running' || st === 'waiting' ? [{ id: s.id, title: s.info().title ?? '', status: st }] : st !== 'closed' && background.count(s.id) > 0 ? [{ id: s.id, title: s.info().title ?? '', status: 'running' as const }] : []; }),
      // A run in setup has no session yet: it counts, so release waits for it and stopJobs does not cut it.
      ...o.store.listParallel().filter((r) => r.phase === 'setup').map((r) => ({ id: r.id, title: r.title, status: 'running' as const })),
      // A job's script has no session either.
      ...jobsNow().filter((j) => j.script !== undefined && j.runs.some((r) => r.status === 'running')).map((j) => ({ id: j.id, title: j.name, status: 'running' as const })),
    ],
    watchers,
  });
  const parkNow = async (p: { auto?: boolean } = {}) => { await park.park(p).done; };
  return { port, token, url: `${origin}/#token=${token}`, close, active, sudden, park: parkNow, ...(moved ? { moved } : {}) };
}
