import path from 'node:path';
import type { CliCommand } from '../cli-command.js';
import { connect } from '../cli-host.js';
import type { Job } from '../mods/scheduler/jobs.js';
import { when } from '../mods/scheduler/tool.js';

const KEEP = 'To keep jobs running, keep `reins serve` running, or use the desktop app\'s tray.';
const ACTS = ['pause', 'resume', 'remove', 'run', 'allow'];

const lineOf = (j: Job & { last?: Job['runs'][number] }): string => {
  const cost = j.last?.costUsd === undefined ? '' : `  $${j.last.costUsd.toFixed(4)}`;
  const script = j.script === undefined ? '' : `  script: ${path.basename(j.script)}`;
  return `${j.id}  ${j.name}  ${j.schedule}  ${j.paused ? 'paused' : j.ended ? 'ended' : `next ${when(j.nextAt)}`}  last: ${j.last?.status ?? 'none'}${cost}${script}`;
};

export const command: CliCommand = {
  name: 'cron',
  usage: [
    '  reins cron list                  (the scheduled jobs, with the next time and the last status)',
    '  reins cron add "<schedule>" "<prompt>"   (a job: "30m", "every 2h", "0 9 * * 1-5" or a time like 2026-12-25T09:00)',
    '    --name <text>  --folder <path>  --model <id>  --engine <id>  --effort <level>  --cap <usd>  --playbook <id> (instead of the prompt)',
    '    --deliver <id>[:<target>]   (one more place for the answer, like discord:<channel id>; may repeat)',
    '  reins cron add "<schedule>" --script <file> [--minutes <n>]   (runs the file itself, with no AI: .sh .py .js .mjs .cjs .ps1; stopped after 10 minutes, or n)',
    '  reins cron pause|resume|remove|run <id>',
    '  reins cron allow <id>            (a script or its job that changed since you saved it may run as it is now)',
    '    Only the script file is checked, not files it opens or starts.',
    `  ${KEEP}`,
  ],
  order: 45,
  values: ['name', 'folder', 'model', 'engine', 'effort', 'cap', 'playbook', 'script', 'minutes'],
  lists: ['deliver'],
  async run(c) {
    const [sub, ...rest] = c.pos;
    if (sub !== 'list' && sub !== 'add' && !ACTS.includes(sub ?? '')) {
      if (sub) c.err(`reins cron ${sub}: not a command.`);
      return c.usage();
    }
    const body: Record<string, unknown> = {};
    let method: 'GET' | 'POST' | 'DELETE' = 'GET';
    let route = '/api/cron';
    if (sub === 'add') {
      const [schedule, ...words] = rest;
      const playbook = typeof c.flags.playbook === 'string' ? c.flags.playbook : undefined;
      const prompt = words.join(' ').trim();
      if (c.flags.script !== undefined && (typeof c.flags.script !== 'string' || !c.flags.script.trim())) { c.err('--script needs a file.'); return 1; }
      const script = typeof c.flags.script === 'string' ? path.resolve(c.cwd, c.flags.script) : undefined;
      if (!schedule || (!prompt && !playbook && !script)) return c.usage();
      if (script && (prompt || playbook)) { c.err('Give a prompt, a playbook or a script, one of them.'); return 1; }
      const cap = c.flags.cap === undefined ? undefined : Number(c.flags.cap);
      if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) { c.err('--cap needs a dollar amount over 0, like --cap 5.'); return 1; }
      const named: Record<string, string> = {};
      for (const [flag, key] of [['name', 'name'], ['model', 'model'], ['engine', 'provider'], ['effort', 'effort']] as const) {
        const v = c.flags[flag];
        if (v === undefined) continue;
        if (typeof v !== 'string' || !v.trim()) { c.err(`--${flag} needs a value.`); return 1; }
        named[key] = v.trim();
      }
      const folder = c.flags.folder;
      if (folder !== undefined && (typeof folder !== 'string' || !folder.trim())) { c.err('--folder needs a path.'); return 1; }
      Object.assign(body, named, { schedule, cwd: path.resolve(c.cwd, typeof folder === 'string' ? folder : '.'), ...(script ? { script, ...(c.flags.minutes === undefined ? {} : { maxMinutes: Number(c.flags.minutes) }) } : playbook ? { playbook } : { prompt }), ...(cap === undefined ? {} : { capUsd: cap }), ...(c.lists?.deliver?.length ? { deliver: c.lists.deliver } : {}) });
      body.name ??= (prompt || playbook || path.basename(script!)).replace(/\s+/g, ' ').slice(0, 40).trim();
      method = 'POST';
    } else if (sub !== 'list') {
      const id = rest[0];
      if (!id) return c.usage();
      route = `/api/cron/${encodeURIComponent(id)}${sub === 'remove' ? '' : `/${sub}`}`;
      method = sub === 'remove' ? 'DELETE' : 'POST';
    }
    const host = await connect(c, { start: true });
    if (host === 'none' || host === 'dead') return 1;
    try {
      const r = await host.call<{ error?: string; jobs?: Array<Job & { last?: Job['runs'][number] }>; job?: Job }>(method, route, method === 'POST' ? body : undefined);
      if (r.status >= 300) { c.err(r.json?.error ?? `The scheduler answered ${r.status}.`); return 1; }
      if (sub === 'list') {
        const jobs = r.json?.jobs ?? [];
        if (!jobs.length) c.out('There are no scheduled jobs.');
        for (const j of jobs) c.out(lineOf(j));
        c.out(KEEP);
      } else if (sub === 'add') {
        c.out(`Saved ${r.json?.job ? lineOf(r.json.job) : 'the job'}`);
        if (r.json?.job?.script !== undefined) c.out('Only this file is checked, not files it opens or starts.');
      } else c.out(`Done: ${sub} ${rest[0]}.`);
      await host.release();
      return 0;
    } finally {
      await host.close();
    }
  },
};
