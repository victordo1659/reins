// W32 F3: the browser fallback. findBrowser per platform with a fake `exists`; the argv; the temp profile is removed; one real run when a browser is installed.
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { browserArgs, checkProxy, dumpDom, findBrowser } from '../src/mods/fetch/browser.js';
import { parse } from '../src/mods/fetch/parse-worker.js';

const servers: http.Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); } });

const only = (...hits: string[]) => (p: string) => hits.includes(p);

describe('findBrowser', () => {
  it('a set path wins when it exists, and nothing else is tried when it does not', () => {
    expect(findBrowser('/my/chrome', 'linux', only('/my/chrome', '/usr/bin/chromium'), { PATH: '/usr/bin' })).toBe('/my/chrome');
    expect(findBrowser('/my/chrome', 'linux', only('/usr/bin/chromium'), { PATH: '/usr/bin' })).toBeUndefined();
  });

  it('Windows: Edge under Program Files (x86), then Program Files, then Chrome', () => {
    const env = { 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramFiles: 'C:\\Program Files' };
    const edgeX86 = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    expect(findBrowser('', 'win32', only(edgeX86, chrome), env)).toBe(edgeX86);
    expect(findBrowser('', 'win32', only(chrome), env)).toBe(chrome);
    expect(findBrowser('', 'win32', only(), env)).toBeUndefined();
  });

  it('macOS: the app bundles', () => {
    const edge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
    expect(findBrowser('', 'darwin', only(edge), {})).toBe(edge);
  });

  it('Linux: a usual name on PATH, in the order google-chrome, chromium, chromium-browser, microsoft-edge', () => {
    const env = { PATH: '/a:/b' };
    expect(findBrowser('', 'linux', only('/b/chromium', '/a/microsoft-edge'), env)).toBe('/b/chromium');
    expect(findBrowser('', 'linux', only('/a/microsoft-edge'), env)).toBe('/a/microsoft-edge');
    expect(findBrowser('', 'linux', only(), env)).toBeUndefined();
  });
});

const NONE = { allowHosts: [] as string[], allowPrivate: false };

describe('browserArgs', () => {
  it('has the flags, the profile folder, the checking proxy with loopback sent through it, then --dump-dom and the url', () => {
    const a = browserArgs('https://example.com/page?q=1', 4321, '/tmp/p');
    expect(a).toEqual(expect.arrayContaining(['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-crash-reporter', '--user-data-dir=/tmp/p', '--virtual-time-budget=8000']));
    expect(a).toContain('--proxy-server=http://127.0.0.1:4321');
    expect(a).toContain('--proxy-bypass-list=<-loopback>');
    expect(a.some((x) => x.startsWith('--host-resolver-rules'))).toBe(false);
    expect(a.slice(-2)).toEqual(['--dump-dom', 'https://example.com/page?q=1']);
  });
});

/** One request through the proxy the way a browser sends it: the whole address for http, CONNECT for https. */
const viaProxy = (port: number, o: http.RequestOptions) => new Promise<{ status: number; body: string }>((ok, no) => {
  if (o.method === 'CONNECT') { // the client library gives no response for CONNECT: read the status line off a socket
    const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT ${o.path} HTTP/1.1\r\nhost: ${o.path}\r\n\r\n`));
    s.once('data', (d) => { s.destroy(); ok({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(d.toString())?.[1]), body: '' }); });
    s.on('error', no);
    return;
  }
  const req = http.request({ host: '127.0.0.1', port, ...o }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => ok({ status: res.statusCode ?? 0, body: b })); });
  req.on('error', no);
  req.end();
});

describe('checkProxy', () => {
  const lookup = async (h: string) => [{ address: h === 'rebind.test' ? '10.0.0.5' : '93.184.216.34', family: 4 }];

  it('a plain request to an allowed host goes through; a private host, a name that resolves private and a tunnel to a private address are refused', async () => {
    const hits: string[] = [];
    const up = http.createServer((q, res) => { hits.push(q.url ?? ''); res.end('ALLOWED'); });
    servers.push(up);
    await new Promise<void>((ok) => up.listen(0, '127.0.0.1', ok));
    const upPort = (up.address() as AddressInfo).port;
    const proxy = await checkProxy({ allowHosts: ['127.0.0.1'], allowPrivate: false, lookup });
    try {
      expect(await viaProxy(proxy.port, { path: `http://127.0.0.1:${upPort}/a` })).toMatchObject({ status: 200, body: 'ALLOWED' });
      expect(hits).toEqual(['/a']);
      expect((await viaProxy(proxy.port, { path: `http://127.0.0.2:${upPort}/b` })).status).toBe(403);
      expect((await viaProxy(proxy.port, { path: 'http://rebind.test/c' })).status).toBe(403);
      expect((await viaProxy(proxy.port, { path: `http://[::ffff:127.0.0.2]:${upPort}/d` })).status).toBe(403);
      expect((await viaProxy(proxy.port, { method: 'CONNECT', path: '169.254.169.254:443' })).status).toBe(403);
      expect((await viaProxy(proxy.port, { method: 'CONNECT', path: 'rebind.test:443' })).status).toBe(403);
      expect(hits).toEqual(['/a']);
    } finally { proxy.close(); }
  });
});

describe('dumpDom', () => {
  const profiles = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('reins-browser-')).sort();

  it('removes its temp profile folder after, even when the program fails', async () => {
    const before = profiles();
    // Node itself stands in for a browser: it refuses the flags and exits, which is the failure path.
    const out = await dumpDom(process.execPath, 'http://127.0.0.1:1/', NONE, undefined, { maxBytes: 1000 });
    expect(out).toBe('');
    expect(profiles()).toEqual(before);
  });

  it('a program that does not exist throws words and leaves no folder', async () => {
    const before = profiles();
    await expect(dumpDom(path.join(os.tmpdir(), 'no-such-browser.exe'), 'http://127.0.0.1:1/', NONE, undefined, { maxBytes: 1000 })).rejects.toThrow(/The browser did not start/);
    expect(profiles()).toEqual(before);
  });

  it('a stop signal ends the run at once', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(dumpDom(process.execPath, 'http://127.0.0.1:1/', NONE, ctl.signal, { maxBytes: 1000 })).rejects.toThrow('Stopped.');
  });
});

const exe = findBrowser('', process.platform, fs.existsSync);
describe('a real browser', () => {
  it.skipIf(!exe)('reads a page whose script writes the text after load; the plain read gets almost none', async () => {
    const html = `<!doctype html><html><head><title>Late</title></head><body><div id="a">Loading</div><script>setTimeout(function(){document.getElementById('a').innerHTML='<article><h2>Late text</h2>' + '<p>' + 'The script wrote this sentence after the page loaded. '.repeat(40) + '</p></article>'}, 100)</script></body></html>`;
    const s = http.createServer((_q, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
    servers.push(s);
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
    const plain = await parse('html', Buffer.from(html), url, { timeoutMs: 20_000 });
    expect('chars' in plain && plain.chars).toBeLessThan(500);
    const dom = await dumpDom(exe!, url, { allowHosts: ['127.0.0.1'], allowPrivate: false }, undefined, { maxBytes: 10_000_000 });
    const rendered = await parse('html', Buffer.from(dom), url, { timeoutMs: 20_000 });
    expect('chars' in rendered && rendered.chars).toBeGreaterThan(1500);
  }, 60_000);

  // The page's own second request is a 302 to a private address; the browser must not be able to read it.
  it.skipIf(!exe)('a redirect to a private address is not followed: its page is not in the dump', async () => {
    const secret = http.createServer((_q, res) => { secretHits++; res.end('<html><body>PRIVATE-PAGE-TEXT</body></html>'); });
    let secretHits = 0;
    servers.push(secret);
    // one loopback address and two ports (macOS has no 127.0.0.2 to listen on): the allow list names `host:port`
    await new Promise<void>((ok) => secret.listen(0, '127.0.0.1', ok));
    const hidden = `127.0.0.1:${(secret.address() as AddressInfo).port}`;
    const front = http.createServer((_q, res) => res.writeHead(302, { location: `http://${hidden}/` }).end());
    servers.push(front);
    await new Promise<void>((ok) => front.listen(0, '127.0.0.1', ok));
    const shown = `127.0.0.1:${(front.address() as AddressInfo).port}`;
    const url = `http://${shown}/`;
    const dom = await dumpDom(exe!, url, { allowHosts: [shown], allowPrivate: false }, undefined, { maxBytes: 10_000_000 });
    expect(dom).not.toContain('PRIVATE-PAGE-TEXT');
    expect(secretHits).toBe(0);
    // the control: with the private host allowed the same redirect is followed, so the test can see what it guards against
    const open = await dumpDom(exe!, url, { allowHosts: [shown, hidden], allowPrivate: false }, undefined, { maxBytes: 10_000_000 });
    expect(open).toContain('PRIVATE-PAGE-TEXT');
  }, 90_000);
});
