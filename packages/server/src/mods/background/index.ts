// The background mod (W33 D3): `reins_background` lists and stops this chat's own background items. No wait and no output: the wake brings the end, Read and Grep on the log show output.
import type { ModApi, ToolRunCtx } from '../types.js';

const span = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };

async function run(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string> {
  const bg = ctx.background;
  if (!bg) return 'Background jobs are not available here.';
  if (input.action === 'stop') {
    const id = typeof input.id === 'string' ? input.id : '';
    if (!id) throw new Error('Say which job to stop (its id, like b1).');
    return bg.stop(id, 'agent') ? `Stopped ${id}. You get no message for it.` : `There is no running job ${id} in this chat.`;
  }
  if (input.action !== 'list') throw new Error('Say what to do: list or stop.');
  const items = bg.list();
  if (!items.length) return 'No background jobs in this chat.';
  return items.map((i) => {
    const state = i.state === 'running' ? `running ${span(Date.now() - i.startedAt)}` : `ended${i.exit !== undefined ? ` (exit ${i.exit})` : i.why ? ` (${i.why})` : ''} after ${span((i.endedAt ?? i.startedAt) - i.startedAt)}`;
    return `${i.id} ${i.name} - ${state}${i.lastLine ? `\n  last line: ${i.lastLine}` : ''}\n  log: ${i.log}`;
  }).join('\n');
}

export default function activate(api: ModApi): void {
  api.registerTool({
    spec: {
      name: 'reins_background',
      description: 'List or stop this chat\'s background jobs. A job that ends sends you a message; read its log file for output.',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'stop'], description: 'list: the jobs with state and last line. stop: end the job with this id.' },
          id: { type: 'string', description: 'The job id, like b1, for stop.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      readOnly: true,
      words: 'Background {action} {id}',
    },
    run,
  });
}
