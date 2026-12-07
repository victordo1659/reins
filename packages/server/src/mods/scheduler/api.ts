// Stub (S2). S2b fills it: the routes under /api/cron.
import type { SchedulerHost } from '../../scheduler-host.js';
import type { Job } from './jobs.js';

/** The jobs file as the scheduler reads and writes it. Each call reads the file as it is now. */
export interface JobBook { read(): Job[]; write(jobs: Job[]): void }
export interface CronReq { method: string; /** The path after /api/cron/, '' for the list. */ sub: string; body: Record<string, unknown> }
export interface CronReply { status: number; body: unknown }
export type CronHandler = (req: CronReq) => Promise<CronReply> | CronReply;

/** `runNow(id)`: fires a job now, outside its schedule; the words why not, or undefined. */
export function cronApi(_host: SchedulerHost, _book: JobBook, _runNow: (id: string) => Promise<string | undefined>): CronHandler {
  return () => ({ status: 404, body: { error: 'Not found.' } });
}
