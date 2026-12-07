// More toy tools: readOnly, quiet for one action, a throw, a { text, media } answer, and one that reports what its ctx holds.
import { Buffer } from 'node:buffer';
const spec = (name, extra = {}) => ({
  name,
  description: `Test tool ${name}.`,
  schema: { type: 'object', properties: { action: { type: 'string' } }, additionalProperties: false },
  ...extra,
});

export default function activate(api) {
  api.registerTool({ spec: spec('echo_ro', { readOnly: true }), run: async () => 'ro' });
  api.registerTool({ spec: spec('echo_quiet'), quiet: (input) => input.action === 'list', run: async (input) => `quiet:${input.action}` });
  api.registerTool({ spec: spec('echo_boom'), run: async () => { throw new Error('it broke'); } });
  api.registerTool({
    spec: spec('echo_media'),
    run: async (_input, ctx) => ({ text: 'see file', media: [await ctx.putMedia(Buffer.from('%PDF-1.4\n%toy\n'), 'toy.pdf')] }),
  });
  api.registerTool({
    spec: spec('echo_ctx', { readOnly: true }),
    run: async (_input, ctx) => JSON.stringify({ cwd: ctx.cwd, sessionId: ctx.sessionId, pdf: ctx.accepts('application/pdf'), png: ctx.accepts('image/png'), review: ctx.setting('review'), signal: ctx.signal.aborted }),
  });
}
