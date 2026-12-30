// The scheduler mod (W32): a tick every 30 s over <home>/cron/jobs.json. The server gives it a host; the chats it starts are normal chats.
import type { ModApi } from '../types.js';
import { cronApi, type CronHandler, type JobBook } from './api.js';
import { readJobs, writeJobs } from './jobs.js';
import { createRunner } from './run.js';
import { cronTools } from './tool.js';

const TICK_MS = 30_000;
const FIRST_MS = 5_000;
const WATCH_MS = 1_000;

export default function activate(api: ModApi): void {
  let handler: CronHandler | undefined;
  // The tools are made now (a mod registers them while it activates); they reach the scheduler once it runs.
  for (const t of cronTools((req) => (handler ? handler(req) : { status: 503, body: { error: 'The scheduler is not running.' } }))) api.registerTool(t);
  api.registerScheduler((host) => {
    const book: JobBook = { read: () => readJobs(host.dir, host.now()).jobs, write: (jobs) => writeJobs(host.dir, jobs) };
    const runner = createRunner(host, book);
    handler = cronApi(host, book, runner.runNow, runner.stopScript);
    const stops: Array<() => void> = [];
    return {
      api: handler,
      start() {
        runner.recover();
        const first = host.every(FIRST_MS, () => { first(); return runner.tick(); });
        // The tick fires; a short watch ends a run when its chat goes idle, so a run is not held to the next tick.
        // ponytail: reads jobs.json each second; an idle event from the session would save that.
        stops.push(first, host.every(TICK_MS, runner.tick), host.every(WATCH_MS, runner.watch));
      },
      stop() { for (const s of stops.splice(0)) s(); runner.stop(); },
    };
  });
}
