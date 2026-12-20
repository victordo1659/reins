// The toy route: answers /api/toy/<sub>. `boom` throws, `chat` and `find` use the host.
export default function activate(api) {
  api.registerRoute('toy', (host) => (r) => {
    if (r.sub === 'boom') throw new Error('secret path C:\\nope');
    if (r.sub === 'chat') return { status: 200, body: host.chat(r.query.get('id') ?? '') ?? null };
    if (r.sub === 'find') return { status: 200, body: host.findText(r.query.get('q') ?? '', 5) };
    return { status: 200, body: { sub: r.sub, ...Object.fromEntries(r.query), ...(Object.keys(r.body).length ? { body: r.body } : {}) } };
  });
}
