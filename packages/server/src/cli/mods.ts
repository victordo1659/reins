import type { CliCommand } from '../cli-command.js';
import { connect } from '../cli-host.js';

interface Card { id: string; kind: string; label: string; description?: string; installed: boolean; requires?: string[]; status?: { text: string } }

const lineOf = (m: Card) => [m.id, m.kind, m.label, m.installed ? 'installed' : 'available', m.status?.text ?? '', m.requires?.length ? `needs ${m.requires.join(',')}` : '', m.description ?? ''].filter(Boolean).join('  ');

/**
 * The words after `<id>` (and the event) with each `--name value` in `named` taken out: a command's own `--x` words stay in the command line.
 * `--name=value` is ours only before the command line starts (`lead`: how many words come before it).
 */
function split(words: string[], named: string[], lead: number) {
  const rest: string[] = [];
  const got: Record<string, string[]> = {};
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const eq = w.indexOf('=');
    if (named.includes(w)) (got[w] ??= []).push(words[++i] ?? '');
    else if (rest.length <= lead && eq > 0 && named.includes(w.slice(0, eq))) (got[w.slice(0, eq)] ??= []).push(w.slice(eq + 1));
    else rest.push(w);
  }
  return { rest, got };
}
const hit = (m: Card, text: string) => [m.id, m.label, m.description ?? ''].some((s) => s.toLowerCase().includes(text.toLowerCase()));
/** Words a person may try that are not commands, each with what to do instead. Else they would only be search words. */
const NOT_A_COMMAND = new Map([
  ['enable', 'To turn a mod on, use reins mods add <id>.'],
  ['disable', 'To turn a mod off, use reins mods remove <id> (it turns a built-in mod off, and deletes a mod from your mods folder).'],
  ['trust', 'Trust a mod in the app, where its code is shown first.'],
]);

export const command: CliCommand = {
  name: 'mods',
  usage: [
    '  reins mods [search] [text]      (installed and available mods; text finds a word in id, label or description)',
    '  reins mods add <id> [<id>...]   (add: installs what it needs first)',
    '  reins mods remove <id>',
    '  reins mods migrate              (rewrite old mod files in your mods folder to the new kind names; the old files are kept in a backup)',
    '  reins mods add-mcp <id> [--key-from <VAR>]... <command line>   (an MCP server; each --key-from copies that variable into the key store)',
    '  reins mods add-hook <id> <event> [--match <regex>] <command line>   (a hook; events: PreToolUse, PostToolUse, UserPromptSubmit, Stop, SessionStart)',
  ],
  order: 60,
  raw: ['add-mcp', 'add-hook'],
  async run(c) {
    const [word, ...rest] = c.pos;
    const own = () => { c.err(['usage:', ...command.usage].join('\n')); return 1; };
    const instead = NOT_A_COMMAND.get(word ?? '');
    if (instead) { c.err(`reins mods has no "${word}". ${instead}`); return own(); }
    if (word === 'add-mcp' || word === 'add-hook') {
      // c.pos and c.flags would eat a `--x` that belongs to the command line, so read the words from argv
      const mcp = word === 'add-mcp';
      const { rest: w, got } = split(c.argv.slice(c.argv.indexOf(word) + 1), mcp ? ['--key-from'] : ['--match'], mcp ? 1 : 2);
      const [id, event] = mcp ? [w[0], undefined] : [w[0], w[1]];
      const command = w.slice(mcp ? 1 : 2).join(' ');
      if (!id || !command || (!mcp && !event)) return c.usage();
      const keys: Array<{ env: string; value: string }> = [];
      for (const v of got['--key-from'] ?? []) {
        const value = c.io.env[v];
        if (!value) { c.err(`${v} is not set in this shell, so there is no key to copy.`); return 1; }
        keys.push({ env: v, value });
      }
      const host = await connect(c, { start: true });
      if (host === 'dead' || host === 'none') return 1;
      try {
        const body = mcp ? { id, command, ...(keys.length ? { keys } : {}) } : { id, event, command, ...(got['--match'] ? { matcher: got['--match'][0] } : {}) };
        const r = await host.call<{ error?: string }>('POST', mcp ? '/api/mods/mcp' : '/api/mods/hook', body);
        if (r.status !== 200) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
        c.out(`${id}  added`);
        return 0;
      } finally {
        await host.release();
      }
    }
    const add = word === 'add';
    if ((add || word === 'remove') && (rest.length === 0 || (!add && rest.length > 1))) return c.usage();
    const host = await connect(c, { start: true });
    if (host === 'dead' || host === 'none') return 1;
    try {
      if (add) {
        const r = await host.call<{ results?: Array<{ id: string; ok: boolean; error?: string }>; error?: string }>('POST', '/api/mods/install', { ids: rest });
        if (!r.json?.results) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
        for (const x of r.json.results) (x.ok ? c.out : c.err)(x.ok ? `${x.id}  added` : `${x.id}  ${x.error}`);
        return r.json.results.every((x) => x.ok) ? 0 : 1;
      }
      if (word === 'migrate') {
        const r = await host.call<{ lines?: string[]; skipped?: number; error?: string }>('POST', '/api/mods/migrate', {});
        if (!r.json?.lines) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
        for (const l of r.json.lines) c.out(l);
        return r.json.skipped ? 1 : 0;
      }
      if (word === 'remove') {
        const r = await host.call<{ error?: string }>('DELETE', `/api/mods/${encodeURIComponent(rest[0]!)}`);
        if (r.status !== 200) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
        c.out(`${rest[0]}  removed`);
        return 0;
      }
      const r = await host.call<{ mods: Card[]; chooser: Card[] }>('GET', '/api/mods');
      if (r.status !== 200) { c.err(`Reins answered ${r.status}.`); return 1; }
      const text = (word === 'search' ? rest : c.pos).join(' '); // `reins mods search x` and `reins mods x` are the same
      const found = [...r.json.mods, ...r.json.chooser].filter((m) => !text || hit(m, text));
      for (const m of found) c.out(lineOf(m));
      if (found.length || !text) return 0;
      c.err(`No mod matches "${text}".`);
      return word === 'search' ? 0 : own(); // a bare word may have been meant as a command
    } finally {
      await host.release();
    }
  },
};
