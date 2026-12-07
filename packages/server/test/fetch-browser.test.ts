// W32 F3: the browser fallback. findBrowser per platform with a fake `exists`; the argv; the temp profile is removed; one real run when a browser is installed.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { browserArgs, dumpDom, findBrowser } from '../src/mods/fetch/browser.js';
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

describe('browserArgs', () => {
  it('has the flags, the profile folder, the resolver rule for the checked ip, then --dump-dom and the url', () => {
    const a = browserArgs('https://example.com/page?q=1', '93.184.216.34', '/tmp/p');
    expect(a).toEqual(expect.arrayContaining(['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-crash-reporter', '--user-data-dir=/tmp/p', '--virtual-time-budget=8000']));
    expect(a).toContain('--host-resolver-rules=MAP example.com 93.184.216.34');
    expect(a.slice(-2)).toEqual(['--dump-dom', 'https://example.com/page?q=1']);
  });

  it('an IPv6 answer is bracketed; an IP-literal host needs no rule', () => {
    expect(browserArgs('https://example.com/', '2606:2800::1', '/tmp/p')).toContain('--host-resolver-rules=MAP example.com [2606:2800::1]');
    expect(browserArgs('http://127.0.0.1:8080/', '127.0.0.1', '/tmp/p').some((x) => x.startsWith('--host-resolver-rules'))).toBe(false);
  });
});

describe('dumpDom', () => {
  const profiles = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('reins-browser-')).sort();

  it('removes its temp profile folder after, even when the program fails', async () => {
    const before = profiles();
    // Node itself stands in for a browser: it refuses the flags and exits, which is the failure path.
    const out = await dumpDom(process.execPath, 'http://127.0.0.1:1/', '127.0.0.1', undefined, { maxBytes: 1000 });
    expect(out).toBe('');
    expect(profiles()).toEqual(before);
  });

  it('a program that does not exist throws words and leaves no folder', async () => {
    const before = profiles();
    await expect(dumpDom(path.join(os.tmpdir(), 'no-such-browser.exe'), 'http://127.0.0.1:1/', '127.0.0.1', undefined, { maxBytes: 1000 })).rejects.toThrow(/The browser did not start/);
    expect(profiles()).toEqual(before);
  });

  it('a stop signal ends the run at once', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(dumpDom(process.execPath, 'http://127.0.0.1:1/', '127.0.0.1', ctl.signal, { maxBytes: 1000 })).rejects.toThrow('Stopped.');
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
    const dom = await dumpDom(exe!, url, '127.0.0.1', undefined, { maxBytes: 10_000_000 });
    const rendered = await parse('html', Buffer.from(dom), url, { timeoutMs: 20_000 });
    expect('chars' in rendered && rendered.chars).toBeGreaterThan(1500);
  }, 60_000);
});
