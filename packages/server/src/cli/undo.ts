import type { CliCommand, CliCtx } from '../cli-command.js';
import { connect, type Host } from '../cli-host.js';
import { askLine } from '../cli-terminal.js';
import { fileWords } from '../restore-words.js';
import type { RestorePreview } from '../safety-types.js';
import { filesOf, jobsOf } from './history.js';

type Reply<T> = T & { error?: string };

/** The app's two steps: look at what would go back, ask, then put it back with the tree the preview saw. */
async function undo(c: CliCtx, host: Host): Promise<number> {
  const jobs = await jobsOf(host, c.cwd);
  const want = c.pos[0];
  const job = want ? jobs.find((j) => j.id === want) : jobs.find((j) => !j.undone);
  if (!job) {
    c.err(want ? `No job ${want} in this folder. See reins history.` : jobs.length > 0 ? 'Every job in this folder is already undone.' : 'No jobs with changes in this folder yet.');
    return 1;
  }
  const route = `/api/sessions/${job.sessionId}/restore`;
  const look = await host.call<Reply<RestorePreview>>('GET', `${route}?point=${job.id}&to=before`);
  if (look.status !== 200) {
    c.err(look.json?.error ?? 'Reins could not look at the files.');
    return 1;
  }
  const p = look.json;
  c.out(`${job.title}: ${filesOf(job.files)} changed. Putting files back to how they were before this job:`);
  for (const f of p.files) c.out(`  ${f.path}  ${fileWords(f, p)}`);
  if (p.later > 0) c.out(`This also undoes ${p.later} later job${p.later === 1 ? '' : 's'} of this chat.`);
  if (p.truncated) c.out('Only the first files are listed.');
  if (p.busy) {
    c.err(p.busy);
    return 1;
  }
  if (p.files.length === 0) {
    c.out('Nothing to put back: the files are already as they were then.');
    return 0;
  }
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
