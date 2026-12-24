import type { CliCommand, CliCtx } from '../cli-command.js';
import { connect, type Host } from '../cli-host.js';
import { askLine } from '../cli-terminal.js';
import { fileWords } from '../restore-words.js';
import type { RestorePreview } from '../safety-types.js';
import { filesOf, jobsOf, type Job } from './history.js';

type Reply<T> = T & { error?: string };

/** The app's two steps: look at what would go back, ask, then put it back with the tree the preview saw. */
async function undo(c: CliCtx, host: Host): Promise<number> {
  const jobs = await jobsOf(host, c.cwd);
  const want = c.pos[0];
  const live = jobs.filter((j) => !j.undone);
  const named = want ? jobs.find((j) => j.id === want) : undefined;
  if (named?.undone) {
    // the files before it may hold other work that was undone since: putting them back would bring that back
    c.err(`Job ${named.id} is already undone.`);
    return 1;
  }
  let found: { job: Job; p: RestorePreview } | undefined;
  const same: Job[] = [];
  // With no id: the newest job that has something to put back. One the person already took back by hand is passed over.
  for (const job of want ? (named ? [named] : []) : live) {
    const look = await host.call<Reply<RestorePreview>>('GET', `/api/sessions/${job.sessionId}/restore?point=${job.id}&to=before`);
    if (look.status !== 200) {
      c.err(look.json?.error ?? 'Reins could not look at the files.');
      return 1;
    }
    if (look.json.busy) {
      c.err(look.json.busy);
      return 1;
    }
    if (look.json.files.length > 0) {
      found = { job, p: look.json };
      break;
    }
    same.push(job);
    c.out(`${job.title}: nothing to put back, the files are already as they were before this job.`);
  }
  if (!found) {
    if (same.length) return 0;
    c.err(want ? `No job ${want} in this folder. See reins history.` : jobs.length > 0 ? 'Every job in this folder is already undone.' : 'No jobs with changes in this folder yet.');
    return 1;
  }
  const { job, p } = found;
  if (same.length && c.flags.yes === true) {
    // `--yes` was said to the newest job; an older one is another choice
    c.err(`The job before it is ${job.id}  ${job.title}. To undo that one: reins undo ${job.id} --yes`);
    return 1;
  }
  const route = `/api/sessions/${job.sessionId}/restore`;
  c.out(`${job.title}: ${filesOf(job.files)} changed. Putting files back to how they were before this job:`);
  for (const f of p.files) c.out(`  ${f.path}  ${fileWords(f, p)}`);
  if (p.truncated) c.out('Only the first files are listed.');
  // The whole folder goes back, so the later jobs of every chat go too, not only this chat's (`p.later`).
  const later = live.filter((j) => j !== job && !same.includes(j) && j.ended > job.at);
  if (later.length) c.out(`This also undoes ${later.length} later job${later.length === 1 ? '' : 's'}:`);
  for (const j of later) c.out(`  ${j.id}  ${j.title}`);
  if (c.flags.yes !== true) {
    const said = await askLine(c, 'Put these files back? [y / n]');
    if (said === null) {
      c.err('Reins will not put files back without asking. Run in a terminal, or pass --yes.');
      return 1;
    }
    if (!/^y(es)?$/i.test(said)) {
      c.out('Nothing was put back.');
      return 0;
    }
  }
  const put = await host.call<Reply<{ words?: string }>>('POST', route, { point: job.id, to: 'before', current: p.current });
  if (put.status !== 200) {
    c.err(put.json?.error ?? 'Reins could not put the files back.');
    if (put.status === 409 && put.json?.error?.startsWith('Files changed since')) c.err('Run reins undo again to look at the new state.');
    return 1;
  }
  c.out(put.json?.words ?? `Put back ${filesOf(p.files.length - p.kept.length)}.`);
  return 0;
}

export const command: CliCommand = {
  name: 'undo',
  usage: [
    '  reins undo [<id>] [--yes]   (put back the files of the last job in this folder, or of job <id>; see reins history)',
    '    --yes        do not ask first (needed with no terminal)',
  ],
  order: 20,
  booleans: ['yes'],
  async run(c) {
    const host = await connect(c, { start: true });
    if (host === 'none' || host === 'dead') return 1;
    try {
      const code = await undo(c, host);
      await host.release();
      return code;
    } finally {
      await host.close();
    }
  },
};
