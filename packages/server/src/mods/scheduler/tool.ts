// Stub (S2). S3 fills it: the reins_cron agent tool.
import type { ToolDef } from '../types.js';
import type { CronHandler } from './api.js';

export function cronTools(_call: CronHandler): ToolDef[] {
  return [];
}
