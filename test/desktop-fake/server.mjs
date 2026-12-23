// A stand-in for the server's cli.js: the few routes the desktop asks, and a stop that takes a moment.
import http from 'node:http';

export const state = { mode: 'own', settings: { 'desktop.tray': true, 'start.atLogin': false }, parked: false, at: 0, stopped: false, server: undefined };

const park = () => { if (!state.parked) { state.parked = true; state.at = Date.now(); } };

export async function serve() {
  state.server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const j = body ? JSON.parse(body) : {};
      const reply = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      if (req.url === '/api/restore/settings') { if (req.method === 'PUT') state.settings[j.key] = j.value; return reply(state.settings); }
      if (req.url === '/api/background/count') return reply({ bg: 0, holds: [] });
      if (req.url === '/api/park/unpark') state.parked = false;
      else if (req.url === '/api/park' && req.method === 'POST') park();
      reply({ parked: state.parked, at: state.at });
    });
  });
  await new Promise((r) => state.server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${state.server.address().port}/#token=t`;
}

export async function main(_argv, io) {
  if (state.mode === 'throws') throw new Error('the database is broken');
  if (state.mode === 'refuses') { io.stderr.write('Reins seems to be running but does not answer.\n'); return 1; }
  const url = await serve();
  if (state.mode === 'attached') { io.open(url); return 0; }
  io.onPark(park);
  io.open(url);
  await io.stop;
  await new Promise((r) => setTimeout(r, 200));
  state.server.close();
  state.stopped = true;
  return 0;
}
