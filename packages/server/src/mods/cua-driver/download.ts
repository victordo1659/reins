// Gets Cua Driver (MIT, made by Cua) into `<home>/tools/`: one fixed release, checked by size and SHA-256 before anything is unpacked.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

const VERSION = '0.76.3';
const ZIP = `cua-driver-rs-${VERSION}-windows-x86_64.zip`;
const URL_ = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${VERSION}/${ZIP}`;
const BYTES = 33_423_121;
const SHA256 = '736550bb9a846580e5767a11ba3f1cb71890a08e944b3ea32346bbb2d10e6382';
const FOLDER = `cua-driver-${VERSION}`;
const EXE = 'cua-driver.exe';
const STALL_MS = 30_000;

const NOT_HERE = 'The computer tool works on Windows (x64) for now.';
const BAD_FILE = 'The Cua Driver download is not the file Reins expects, so it was deleted and not opened. Try again.';

/** For tests: everything that would reach the internet, start a program or depend on this computer. */
export interface DriverOptions {
  url?: string;
  bytes?: number;
  sha256?: string;
  unpack?: (zip: string, dir: string) => Promise<void>;
  platform?: NodeJS.Platform;
  arch?: string;
  stallMs?: number;
}

class BadFile extends Error {
  constructor() { super(BAD_FILE); }
}

// Module level, so a reload of the mod joins the download that is running and does not start a second one.
const running = new Map<string, Promise<string>>();

/**
 * The path of `cua-driver.exe`, downloading and unpacking it first when it is not there. One download per home at a time; `signal` ends only this
 * caller's wait. A failure is not remembered: the next call tries again.
 */
export function ensureDriver(home: string, signal?: AbortSignal, o: DriverOptions = {}): Promise<string> {
  if ((o.platform ?? process.platform) !== 'win32' || (o.arch ?? process.arch) !== 'x64') return Promise.reject(new Error(NOT_HERE));
  const key = path.resolve(home).toLowerCase();
  let job = running.get(key);
  if (!job) {
    job = install(path.resolve(home), o).finally(() => running.delete(key));
    job.catch(() => {}); // every caller may have stopped waiting
    running.set(key, job);
  }
  return signal ? waitFor(job, signal) : job;
}

/** The download itself holds no process open, so a caller that waits holds it here. */
function waitFor<T>(job: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason as Error);
    if (signal.aborted) return stop();
    const hold = setInterval(() => {}, 60_000);
    const done = () => { clearInterval(hold); signal.removeEventListener('abort', stop); };
    signal.addEventListener('abort', () => { done(); stop(); }, { once: true });
    void job.then(resolve, reject).finally(done);
  });
}

async function install(home: string, o: DriverOptions): Promise<string> {
  const tools = path.join(home, 'tools');
  const folder = path.join(tools, FOLDER);
  const exe = path.join(folder, EXE);
  if (fs.existsSync(exe)) return exe;

  const url = o.url ?? URL_;
  const bytes = o.bytes ?? BYTES;
  const sha256 = o.sha256 ?? SHA256;
  const zip = path.join(tools, ZIP);

  fs.mkdirSync(tools, { recursive: true });
  if (!fs.existsSync(zip)) {
    const part = `${zip}.${process.pid}.part`; // a terminal and the server may both be downloading
    // A command that ends first takes its half file along. ponytail: a killed process leaves it; nothing reads it.
    const drop = () => { try { fs.rmSync(part, { force: true }); } catch { /* it is only litter */ } };
    process.once('exit', drop);
    try {
      await download(url, part, bytes, o.stallMs ?? STALL_MS);
      fs.renameSync(part, zip);
    } catch (e) {
      fs.rmSync(part, { force: true });
      if (e instanceof BadFile) throw e;
      throw new Error(`Reins could not download Cua Driver (33 MB from github.com): ${reason(e)}. Check the internet connection or the firewall. ` +
        `Or download ${url} yourself and put it in ${tools}. Then try again.`);
    } finally {
      process.off('exit', drop);
    }
  }

  // A zip the owner put there gets the same check as ours.
  if (!(await matches(zip, bytes, sha256))) {
    fs.rmSync(zip, { force: true });
    throw new BadFile();
  }

  let temp: string | undefined;
  try {
    temp = fs.mkdtempSync(path.join(tools, `.${FOLDER}-`));
    await (o.unpack ?? untar)(zip, temp);
    if (!fs.existsSync(path.join(temp, EXE))) throw new Error(`${EXE} is not in it`);
    if (fs.existsSync(exe)) { // another process finished first, and may be running it
      fs.rmSync(temp, { recursive: true, force: true });
      fs.rmSync(zip, { force: true });
      return exe;
    }
    fs.rmSync(folder, { recursive: true, force: true }); // a folder without the program, e.g. after an antivirus took it
    fs.renameSync(temp, folder);
  } catch (e) {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
    throw new Error(`Reins could not unpack Cua Driver: ${reason(e)}. Try again.`);
  }
  fs.rmSync(zip, { force: true });
  return exe;
}

/**
 * The 200 answer, after redirects. Not `fetch`: its connection cannot be `unref`'d, and a short command would stay open until the last byte.
 */
function get(url: string, signal: AbortSignal, hops = 0): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).get(url, { signal, agent: false, headers: { 'user-agent': 'reins' } }, (res) => {
      const code = res.statusCode ?? 0;
      const to = res.headers.location;
      if (code === 200) return resolve(res);
      res.destroy();
      if (code >= 300 && code < 400 && to && hops < 5) resolve(get(new URL(to, url).href, signal, hops + 1));
      else reject(new Error(`HTTP ${code}`));
    });
    req.on('socket', (s) => s.unref());
    req.on('error', reject);
  });
}

/** Writes the answer to `file`. Stops as soon as it is longer than expected, and when nothing new arrives for `stallMs`. */
async function download(url: string, file: string, bytes: number, stallMs: number): Promise<void> {
  const ac = new AbortController();
  const stall = setTimeout(() => ac.abort(new Error(`no new data for ${stallMs / 1000} s`)), stallMs).unref();
  let out: fs.promises.FileHandle | undefined;
  try {
    const res = await get(url, ac.signal);
    out = await fs.promises.open(file, 'w');
    let got = 0;
    for await (const chunk of res as AsyncIterable<Uint8Array>) {
      stall.refresh();
      got += chunk.length;
      if (got > bytes) throw new BadFile();
      await out.writeFile(chunk);
    }
  } catch (e) {
    throw ac.signal.aborted ? ac.signal.reason : e; // an aborted answer says only `aborted`
  } finally {
    clearTimeout(stall);
    ac.abort(); // ends a connection that was left early
    await out?.close();
  }
}

async function matches(file: string, bytes: number, sha256: string): Promise<boolean> {
  if (fs.statSync(file).size !== bytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex') === sha256;
}

/** Windows' own tar, by its full path and from its own folder, so no other `tar.exe` can stand in for it. The zip has one top folder. */
function untar(zip: string, dir: string): Promise<void> {
  const sys = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  return new Promise((resolve, reject) => {
    const child = spawn(path.win32.join(sys, 'tar.exe'), ['-xf', zip, '--strip-components=1', '-C', dir], { cwd: sys, windowsHide: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar.exe ended with ${code}`))));
  });
}

/** Some errors say little by themselves; the cause says why. */
function reason(e: unknown): string {
  const err = e as Error & { cause?: { message?: string; code?: string } };
  return (err.cause?.message || err.cause?.code || err.message || String(e)).replace(/\.+$/, '');
}
