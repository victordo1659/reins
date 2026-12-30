import fs from 'node:fs';
import path from 'node:path';
import type { DeliveryFn, Mods } from '../types.js';
import type { SchedulerHost } from '../../scheduler-host.js';
import { readJobs, writeJobs, type Job, type Run } from './jobs.js';

const TIMEOUT_MS = 30_000; // a technical guard for the server, not a user limit
const STREAK = new Set(['skipped', 'missed', 'failed']);
const FILE_PATH = '{home}/cron/output/{job}/{time}.md'; // delivery-file's own template, for a host that gives no mods

/** What a delivery needs beyond the host: the loaded mods (for `delivery-impl` and the data rows) and the redactor. Both optional. */
export interface DeliverEnv { mods?: Mods; redact?(s: string): string }

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; };
const words = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 200);

type How = { via: 'app' } | { via: 'file'; path: string } | { via: 'code'; fn: DeliveryFn } | { missing: string };

/** The data row or the function an entry id names. Without mods only the two built-in rows exist. */
function resolve(id: string, mods: Mods | undefined): How {
  if (!mods) return id === 'delivery-app' ? { via: 'app' } : id === 'delivery-file' ? { via: 'file', path: FILE_PATH } : { missing: `delivery ${id} is not installed` };
  // A chat channel can take results too: `discord:<channel>`.
  const m = mods.mods.find((x) => (x.kind === 'delivery' || x.kind === 'channel') && x.id === id);
  if (m && !m.enabled) return { missing: `delivery ${id} is off` };
  if (!m || m.problems.length) return { missing: `delivery ${id} is not installed` };
  const raw = (m.manifest ?? {}) as { via?: string; path?: string };
  if (raw.via === 'app') return { via: 'app' };
  if (raw.via === 'file' && typeof raw.path === 'string') return { via: 'file', path: raw.path };
  const fn = mods.registry.get<DeliveryFn>('delivery-impl', id);
  return typeof fn === 'function' ? { via: 'code', fn } : { missing: `delivery ${id} has no function` };
}

// Changes the run row as the file has it now, and says whether it was found.
function patchRun(dir: string, jobId: string, at: number, fn: (r: Run) => Run): Job | undefined {
  const all = readJobs(dir).jobs;
  const j = all.find((x) => x.id === jobId);
  if (!j || !j.runs.some((r) => r.at === at)) return undefined;
  j.runs = j.runs.map((r) => (r.at === at ? fn(r) : r));
  writeJobs(dir, all);
  return j;
}

const header = (job: Job, run: Run) => [
  `# ${job.name}`, '',
  `- Job: ${job.id}`, `- Schedule: ${job.schedule}`, `- Folder: ${job.cwd}`, job.script !== undefined ? `- Script: ${job.script}` : `- Model: ${job.model ?? 'default'}`,
  `- Status: ${run.status}`, ...(run.costUsd !== undefined ? [`- Cost: $${run.costUsd.toFixed(2)}`] : []), ...(run.sessionId ? [`- Chat: ${run.sessionId}`] : []), '',
].join('\n');

/**
 * Sends a run's result to each of the job's deliveries, in order, at most once each (spec D5). Never throws: a failed delivery is a `why` on the run row.
 * `run` is the row as it was at the end; the file's row is the one that says what was delivered already. `output`: what a script printed; one that
 * went well and printed nothing has nothing to tell.
 */
export async function deliver(job: Job, run: Run, host: SchedulerHost, env: DeliverEnv = {}, output?: string): Promise<void> {
  const redact = env.redact ?? ((s: string) => s);
  // A streak of one bad kind is told once: not again until a run ends another way.
  if (STREAK.has(run.status)) {
    const i = job.runs.findIndex((r) => r.at === run.at);
    if (i > 0 && job.runs[i - 1]!.status === run.status) return;
    if (run.status === 'skipped' && (job.runs[i]?.count ?? 1) > 1) return;   // one row stands for the whole streak
  }
  // The chat that made the job hears about a run that did not happen or did not end well (not the run's own chat: it shows it).
  if (job.from && job.from !== run.sessionId && (STREAK.has(run.status) || run.status === 'stopped')) {
    const why = (run.why ?? (run.status === 'missed' ? 'its time passed while Reins was off' : run.status)).split('\n')[0]!.slice(0, 200).replace(/\.$/, '');
    host.watch?.(job.from, redact(`The scheduled job "${job.name}" failed: ${why}.`));
  }
  const st = run.sessionId ? host.chatState(run.sessionId) : undefined;
  const text = redact(output !== undefined ? output : run.status === 'needs-you' ? (st?.question?.line ?? run.why ?? '') : (st?.text ?? run.why ?? ''));
  if (job.script !== undefined && run.status === 'done' && !text.trim()) return;
  const out = path.join(host.dir, 'cron', 'output');

  for (const entry of job.deliver) {
    const key = `${run.status}:${entry}`; // a run that waited for you and then ended is two sends
    const now = readJobs(host.dir).jobs.find((j) => j.id === job.id)?.runs.find((r) => r.at === run.at);
    if (!now || now.delivered?.includes(key)) continue;
    const c = entry.indexOf(':');
    const id = c < 0 ? entry : entry.slice(0, c);
    const target = c < 0 ? undefined : entry.slice(c + 1);
    const how = resolve(id, env.mods);
    if ('missing' in how) { patchRun(host.dir, job.id, run.at, (r) => ({ ...r, why: [r.why, how.missing].filter(Boolean).join('; ') })); continue; }
    patchRun(host.dir, job.id, run.at, (r) => ({ ...r, delivered: [...(r.delivered ?? []), key] })); // before the send: a restart never sends it twice
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const send = async (): Promise<void> => {
        if (how.via === 'app') {
          if (!run.sessionId) return; // a skip or a miss has no chat; the page shows those
          const cost = run.costUsd !== undefined ? `, $${run.costUsd.toFixed(2)}` : '';
          const why = run.status === 'done' || !text ? '' : ` (${text.split('\n')[0]!.slice(0, 120)})`;
          host.note(run.sessionId, `Scheduled run of ${job.name}: ${run.status}${cost}${why}.`);
        } else if (how.via === 'file') {
          const file = path.resolve(how.path.replace('{home}', host.dir).replace('{job}', job.id).replace('{time}', stamp(run.at)));
          const rel = path.relative(out, file);
          if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`the path leaves ${out}`);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, redact(`${header(job, run)}\n${text}\n`));
        } else {
          await how.fn({ id: job.id, name: job.name, schedule: job.schedule, cwd: job.cwd }, { status: run.status, text, costUsd: run.costUsd, sessionId: run.sessionId, at: run.at, endedAt: run.endedAt, why: run.why === undefined ? undefined : redact(run.why), count: run.count }, target, ac.signal);
        }
      };
      await Promise.race([
        send(),
        new Promise<never>((_, no) => { timer = setTimeout(() => { ac.abort(); no(new Error('it took over 30 seconds')); }, TIMEOUT_MS); }),
      ]);
    } catch (e) {
      patchRun(host.dir, job.id, run.at, (r) => ({ ...r, why: [r.why, `delivery ${id} failed: ${words(e)}`].filter(Boolean).join('; ') }));
    } finally {
      clearTimeout(timer);
    }
  }
}
