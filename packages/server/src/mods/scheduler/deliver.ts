// Stub (S2). S5 fills it: sends a run's result to the job's deliveries.
import type { SchedulerHost } from '../../scheduler-host.js';
import type { Job, Run } from './jobs.js';

/** Called at each end, skip and miss of a run. Never rejects in the caller: the scheduler ignores a throw. */
export async function deliver(_job: Job, _run: Run, _host: SchedulerHost): Promise<void> {}
