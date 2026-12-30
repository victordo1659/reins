// The rules mod (W47): the owner's rules in <home>/rules.json. Their words go in the prompt (SessionStart, and again with the next message when they changed: UserPromptSubmit); a rule with a check blocks or asks before a
// tool runs (PreToolUse); the Rules page reads and writes them through /api/rules. The page is not a tool call, so a rule never stops it.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ModApi, RouteHost, RouteReply } from '../types.js';
import { checkRules, closedFiles, MAX_RULES, promptBlock, readRules, suggestCheck, validate, writeRules, type Rule, type RuleHelpers, type Verdict } from './rules.js';

// Fixed, not in rules.json and not switchable: a command that changes the mods, or reaches the rules or mods routes, needs a person (even with
// auto-approve on), or the agent could remove this mod and every rule with it. The next word asks when it changes something (add, remove, migrate),
// is a flag, or holds a mark the shell works on (a quote inside it, a backtick, ^, \, $, %, <, >), and so does `xargs` that hands the words over.
// A list, a search, or a text that only names the command asks nobody (W66).
const GUARD = /\breins(-ai(@[\w.-]+)?)?(\.cmd|\.exe|\.ps1)?["']?\s+["']?mods["']?\s+(["']?(add|remove|migrate)\b|["']?[-({@]|\S*?([`^\\$%<>]|["'](?=[\w-])))|\bxargs\b[^|;&\n]*\breins(-ai(@[\w.-]+)?)?(\.cmd|\.exe|\.ps1)?["']?\s+["']?mods\b|\/api\/(rules|mods)/i;
const GUARD_WORDS = 'Rule: this command changes Reins mods, so a person must say yes.';
// The same for scheduled jobs, or the agent could make or start a script job (it runs with nobody asked) from its shell: the verbs of `reins cron`
// that start something or allow it, `reins import` (it makes jobs) and the cron route. `list`, `pause` and `remove` ask nobody.
const CRON_GUARD = /\breins(-ai(@[\w.-]+)?)?(\.cmd|\.exe|\.ps1)?["']?\s+["']?(import\b|cron["']?\s+(["']?(add|edit|allow|resume|run)\b|["']?[-({@]|\S*?([`^\\$%<>]|["'](?=[\w-]))))|\bxargs\b[^|;&\n]*\breins(-ai(@[\w.-]+)?)?(\.cmd|\.exe|\.ps1)?["']?\s+["']?(cron|import)\b|\/api\/cron/i;
const CRON_WORDS = 'Rule: this command can start a scheduled job or change which script runs, so a person must say yes.';

const bad = (error: string, status = 400): RouteReply => ({ status, body: { error } });
const NOT_FOUND = bad('Not found.', 404);
const why = (error: string) => error.replace(/^rules\.json: /, '');
const broken = (error: string, home: string) => `rules.json cannot be read: ${why(error)} Fix the file by hand: ${path.join(home, 'rules.json')}.`;

export default function activate(api: Pick<ModApi, 'core' | 'registerHook' | 'registerRoute'>): void {
  const { globMatcher, isValidGlob, relPath } = api.core;
  const helpers = (has?: (s: string) => boolean): RuleHelpers => ({ globMatcher, isValidGlob, relPath, ...(has ? { has } : {}) });

  api.registerHook({
    event: 'PreToolUse',
    check: (host) => (o): Verdict => {
      const { rules, error } = readRules(host.dir); // fresh at each call: a turn-off on the page holds at the next call
      if (error) return { block: broken(error, host.dir) };
      const input = (o.input && typeof o.input === 'object' ? o.input : {}) as Record<string, unknown>;
      const v = checkRules(rules, { tool: o.tool ?? '', input, cwd: o.cwd }, helpers());
      if (v && 'block' in v) return { block: host.redact(v.block) };
      // A search from a parent folder names no closed file, so the check above passes it. The input object is the one the tool runs with:
      // the search tools read this mark and leave those files out. A symbol, so no model input can carry or forge it.
      const closed = closedFiles(rules, { tool: o.tool ?? '', cwd: o.cwd }, helpers());
      if (o.input === input) Object.defineProperty(input, Symbol.for('reins.closed'), { value: closed, configurable: true });
      if (typeof input.command === 'string' && GUARD.test(input.command)) return { ask: GUARD_WORDS };
      if (typeof input.command === 'string' && CRON_GUARD.test(input.command)) return { ask: CRON_WORDS };
      return v && 'ask' in v ? { ask: host.redact(`Rule: ${v.ask}`) } : undefined;
    },
  });

  // The words each chat last got (at an engine open, or with a message). The next message carries the current words only when they differ: never on every message.
  const given = new Map<string, string>();
  api.registerHook({
    event: 'SessionStart',
    check: (host) => (o) => {
      const { rules, error } = readRules(host.dir);
      const context = error ? '' : promptBlock(rules, o.cwd);
      given.set(o.sessionId, context);
      return context ? { context: host.redact(context) } : undefined;
    },
  });
  api.registerHook({
    event: 'UserPromptSubmit',
    check: (host) => (o) => {
      const { rules, error } = readRules(host.dir);
      if (error) return undefined; // the tool check blocks every call until the file is fixed
      const now = promptBlock(rules, o.cwd);
      const before = given.get(o.sessionId);
      given.set(o.sessionId, now);
      if (before === undefined || before === now) return undefined; // no engine open yet (it will say them), or nothing changed
      return { context: host.redact(now ? `The owner changed the rules. These are the rules now:\n${now}` : 'The owner changed the rules: none are in force now.') };
    },
  });

  api.registerRoute('rules', (host: RouteHost) => {
    const h = helpers(host.has);
    const reply = (status: number, body: unknown): RouteReply => ({ status, body: JSON.parse(host.redact(JSON.stringify(body))) });
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    /** Checks a rule and saves the whole list, or answers the 400. */
    const save = (all: Rule[], rule: Rule, status: number): RouteReply => {
      const v = validate(rule, h);
      if (v.error) return reply(400, { error: v.error });
      try { writeRules(host.dir, all); } catch { return reply(500, { error: 'The rule could not be saved.' }); }
      return reply(status, { ...rule, ...(v.warning ? { warning: v.warning } : {}) });
    };

    return (r) => {
      const read = readRules(host.dir);
      if (r.method === 'GET' && r.sub === '') return reply(200, read.error ? { rules: [], error: read.error } : { rules: read.rules });
      if (r.method === 'POST' && r.sub === 'suggest') {
        const text = str(r.body.text);
        if (text === undefined) return reply(400, { error: 'Write the rule in a line.' });
        if (host.has(text)) return reply(400, { error: 'That rule holds a saved key. Take it out.' });
        const check = suggestCheck(text);
        return reply(200, check ? { check } : {});
      }
      if (r.method === 'POST' && r.sub === 'try') {
        const command = str(r.body.command);
        const p = str(r.body.path);
        if ((command ?? p) === undefined) return reply(400, { error: 'Give a command or a path to try.' });
        if ([command, p].some((t) => t !== undefined && host.has(t))) return reply(400, { error: 'That text holds a saved key. Take it out.' });
        if (read.error) return reply(409, { error: broken(read.error, host.dir) });
        const tool = command !== undefined ? host.shellTool?.() ?? (process.platform === 'win32' ? 'PowerShell' : 'Bash') : 'Read';
        const input = command !== undefined ? { command } : { file_path: p };
        const v = checkRules(read.rules, { tool, input, cwd: str(r.body.cwd) ?? process.cwd() }, h);
        if (!v) return reply(200, {});
        return 'block' in v ? reply(200, { rule: v.block.replace(/^Blocked by rule: /, ''), do: 'block' }) : reply(200, { rule: v.ask, do: 'ask' });
      }
      if (r.sub === '' && r.method === 'POST') {
        if (read.error) return reply(409, { error: broken(read.error, host.dir) });
        if (read.rules.length >= MAX_RULES) return reply(400, { error: `You have ${MAX_RULES} rules. Delete one first.` });
        const b = r.body;
        const rule = { id: randomUUID().slice(0, 8), words: b.words, on: b.on !== false, do: b.do, ...(str(b.folder) ? { folder: str(b.folder) } : {}), ...(b.check && typeof b.check === 'object' ? { check: b.check } : {}) } as Rule;
        return save([...read.rules, rule], rule, 200);
      }
      const at = read.rules.findIndex((x) => x.id === r.sub);
      if (r.sub === '' || (r.method !== 'PUT' && r.method !== 'DELETE')) return NOT_FOUND;
      if (read.error) return reply(409, { error: broken(read.error, host.dir) });
      if (at < 0) return NOT_FOUND;
      if (r.method === 'DELETE') {
        try { writeRules(host.dir, read.rules.filter((_, i) => i !== at)); } catch { return reply(500, { error: 'The rule could not be saved.' }); }
        return reply(200, { ok: true });
      }
      const b = r.body;
      const next = { ...read.rules[at]!, ...Object.fromEntries(['words', 'on', 'do', 'folder', 'check'].filter((k) => k in b).map((k) => [k, b[k]])) } as Rule;
      if (b.folder === null || b.folder === '') delete next.folder;
      if (b.check === null) delete next.check;
      return save(read.rules.map((x, i) => (i === at ? next : x)), next, 200);
    };
  });
}
