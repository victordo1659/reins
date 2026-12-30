// The reins_cron agent tool (W32 S3, spec D6): jobs made, listed and changed through the same routes the app uses, as `by: 'agent'`.
import path from 'node:path';
import type { ToolDef } from '../types.js';
import type { CronHandler } from './api.js';
import type { Job } from './jobs.js';

const ACTIONS = ['create', 'list', 'update', 'pause', 'resume', 'remove', 'run'];
const NEEDS_ID = new Set(['update', 'pause', 'resume', 'remove', 'run']);
const two = (n: number) => String(n).padStart(2, '0');
export const when = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

/** One line a job: id, name, schedule, next time, last status. */
const lineOf = (j: Job & { last?: Job['runs'][number] }): string =>
  `${j.id}  ${j.name}  ${j.schedule}  ${j.paused ? 'paused' : j.ended ? 'ended' : `next ${when(j.nextAt)}`}  last: ${j.last?.status ?? 'none'}${j.last?.why ? ` (${j.last.why.split('\n')[0]!.slice(0, 200)})` : ''}`;

export function cronTools(call: CronHandler): ToolDef[] {
  const jobs = async (): Promise<Array<Job & { last?: Job['runs'][number] }>> => ((await call({ method: 'GET', sub: '', body: {} })).body as { jobs?: Job[] }).jobs ?? [];
  return [{
    spec: {
      name: 'reins_cron',
      words: 'Scheduled job: {action} {name} {id} {schedule} {deliver}', // a person sees where the results will go
      description: 'Make and manage scheduled jobs: a prompt or a playbook that Reins runs by itself on a schedule. action: create, list, update, pause, resume, remove or run. Schedule forms: "30m", "every 2h", a cron line like "0 9 * * 1-5", or a time like "2026-12-25T09:00". The job runs in this folder unless you give folder. It uses the user\'s model and settings.',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ACTIONS },
          id: { type: 'string', description: 'The job id, for every action but create and list.' },
          name: { type: 'string' },
          schedule: { type: 'string' },
          prompt: { type: 'string', description: 'What the run is asked to do.' },
          playbook: { type: 'string', description: 'A playbook id or path to run instead of a prompt.' },
          folder: { type: 'string', description: 'The folder the run works in. Default: this chat\'s folder.' },
          role: { type: 'string', description: 'The kind of work, as a role id the user set a model for (for example plan or easy). Not a model name. Default: the chat\'s role.' },
          cap_usd: { type: 'number', description: 'A dollar limit for each run.' },
          deliver: { type: 'array', items: { type: 'string' }, description: 'Where results go: <id> or <id>:<target>.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    quiet: (input) => input.action === 'list',
    async run(input, ctx) {
      const action = String(input.action);
      if (!ACTIONS.includes(action)) return `Not done: action must be one of ${ACTIONS.join(', ')}.`;
      const all = await jobs();
      if (action === 'list') return all.length ? all.map(lineOf).join('\n') : 'There are no scheduled jobs.';
      if (ctx.fenced) return 'Not done: a chat under its own fence can only list jobs.';
      if (all.some((j) => j.runs.some((r) => r.sessionId === ctx.sessionId))) return 'Not done: A scheduled run can only list jobs.';
      const id = typeof input.id === 'string' ? input.id : '';
      if (NEEDS_ID.has(action) && !id) return `Not done: ${action} needs the job id. Use list to see them.`;
      if (action === 'run' && all.find((j) => j.id === id)?.autoApprove === true) return 'Not done: that job approves everything. A person must press Run now.';
      const body: Record<string, unknown> = {};
      for (const k of ['name', 'schedule', 'prompt', 'playbook', 'deliver'] as const) if (input[k] !== undefined) body[k] = input[k];
      if (typeof input.folder === 'string') body.cwd = path.resolve(ctx.cwd, input.folder);
      else if (action === 'create') body.cwd = ctx.cwd;
      if (input.role !== undefined) body.role = input.role;
      if (input.cap_usd !== undefined) body.capUsd = input.cap_usd;
      const sub = action === 'create' ? '' : action === 'update' || action === 'remove' ? id : `${id}/${action}`;
      const method = action === 'update' ? 'PUT' : action === 'remove' ? 'DELETE' : 'POST';
      const r = await call({ method, sub, body, by: 'agent', from: ctx.sessionId });
      const b = r.body as { error?: string; job?: Job };
      if (r.status >= 300) return `Not done: ${b.error ?? 'the scheduler refused.'}`;
      if (action === 'remove') return `Removed job ${id}.`;
      return b.job ? `${action === 'create' ? 'Saved' : 'Done:'} ${lineOf(b.job)}` : `Done: ${action} ${id}.`;
    },
  }];
}
