import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { logLine } from '../src/server-log.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-log-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const file = () => path.join(dir, 'server.log');

describe('logLine', () => {
  it('adds one line per call, with the time, also for a text of many lines', () => {
    logLine(dir, 'started');
    logLine(dir, 'an error: a\n  at b');
    const lines = fs.readFileSync(file(), 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT\S+Z started$/);
    expect(lines[1]).toContain('an error: a | at b');
  });
  it('starts a new file at 1 MB and keeps the old one', () => {
    fs.writeFileSync(file(), 'x'.repeat(1_048_576));
    logLine(dir, 'next');
    expect(fs.readFileSync(file(), 'utf8')).toMatch(/ next\n$/);
    expect(fs.statSync(`${file()}.old`).size).toBe(1_048_576);
  });
  it('does not throw when the folder is missing', () => {
    expect(() => logLine(path.join(dir, 'no', 'such'), 'x')).not.toThrow();
  });
});
