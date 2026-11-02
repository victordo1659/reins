import { describe, expect, it } from 'vitest';
import { parseRunning } from '../src/job-apps.js';

describe('parseRunning', () => {
  it('takes the first quoted field of each tasklist row, unique and sorted', () => {
    const out = [
      '"game.exe","1204","Console","1","1,234,567 K"',
      '',
      '"editor.exe","88","Console","1","20 K"',
      '"game.exe","1300","Console","1","5 K"',
      '',
    ].join('\r\n');
    expect(parseRunning(out, 'win32')).toEqual(['editor.exe', 'game.exe']);
  });

  it('keeps a comma and a space inside the quoted name', () => {
    expect(parseRunning('"my, tool.exe","1","Console","1","9 K"\r\n', 'win32')).toEqual(['my, tool.exe']);
  });

  it('takes the base name of each ps line, trimmed', () => {
    const out = ['  /usr/bin/game', '/opt/My Editor/editor', '/opt/x/My App', 'init', '', '  ', 'game'].join('\n');
    expect(parseRunning(out, 'linux')).toEqual(['My App', 'editor', 'game', 'init']);
  });

  it('gives nothing for empty output', () => {
    expect(parseRunning('', 'win32')).toEqual([]);
    expect(parseRunning('\n', 'linux')).toEqual([]);
  });
});
