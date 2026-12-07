// The toy tool mod: three tools. echo_loose has a trigger word; echo_site asks one card per `site`.
const spec = (name, description) => ({
  name,
  description,
  schema: { type: 'object', properties: { text: { type: 'string' }, site: { type: 'string' } }, additionalProperties: false },
});

export default function activate(api) {
  api.registerTool({ spec: spec('echo_a', 'Echo the text back.'), run: async (input) => `a:${input.text ?? ''}` });
  api.registerTool({ spec: spec('echo_loose', 'Echo the text back, with a gizmo word to find it by.'), triggers: ['gizmo'], run: async (input) => `loose:${input.text ?? ''}` });
  api.registerTool({ spec: spec('echo_site', 'Echo the site back.'), askKey: (input, chat) => (chat ? input.site : undefined), run: async (input) => `site:${input.site}` });
}
