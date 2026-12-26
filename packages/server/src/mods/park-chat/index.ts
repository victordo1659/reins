// W66: `reins_park`. The person says "park" or "we go on later" in the chat; the agent, not a word list, decides that they mean it.
import type { ModApi, ToolRunCtx } from '../types.js';

async function run(_input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string> {
  if (!ctx.parkChat || ctx.fenced) return 'This chat cannot be parked here. End your turn with a short note of where you are and what is next.';
  const stopped = (ctx.background?.list() ?? []).filter((i) => i.state === 'running' && ctx.background!.stop(i.id, 'agent')).map((i) => i.id);
  ctx.parkChat();
  return `This chat is parked, with a Resume button for the user.${stopped.length ? ` Background work was stopped: ${stopped.join(', ')}.` : ''} Start nothing new. End your turn now with a short message: what is done, what is half done, and the exact next step.`;
}

export default function activate(api: ModApi): void {
  api.registerTool({
    spec: {
      name: 'reins_park',
      description: 'Park this chat: stops its background jobs and gives the user a Resume button. Use it when the user tells you to park, or to stop now and go on later. Not when they only talk about parking, and not for a plain stop.',
      schema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      words: 'Park this chat',
    },
    run,
  });
}
