export default function activate(api) {
  api.registerTool({ spec: { name: 'toy_cron', description: 'A toy scheduler tool.', schema: { type: 'object', properties: {} } }, run: async () => 'toy' });
  api.registerScheduler((host) => ({ start() { host.started = true; }, stop() {}, api: { id: 'toy' } }));
}