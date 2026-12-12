import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import type { Media } from '@reins/core';
import { reduce, initial } from '../src/state.js';

vi.mock('../src/api.js', () => ({ get: vi.fn(), blobUrl: vi.fn(() => new Promise(() => {})), mediaPath: (s: string) => `/api/media/${s}`, ApiError: class extends Error {} }));

const { render } = await import('../src/rows/engine.js');

const m = (kind: Media['kind'], name: string): Media => ({ kind, mime: kind === 'image' ? 'image/png' : kind === 'audio' ? 'audio/mpeg' : 'application/pdf', name, size: 10, sha: name, tokens: 0 });
const row = (seq: number, data: object) => ({ seq, ts: seq * 1000, sessionId: 's', type: 'engine', data }) as never;

/** The bead's markup for a tool_call followed by its result, drawn with the bead closed (nothing has toggled it). */
function bead(result: object) {
  let s = initial() as any;
  const call = row(1, { type: 'tool_call', tool: 't', input: {} });
  s = reduce(s, call, 0);
  s = reduce(s, row(2, { type: 'tool_result', tool: 't', output: 'ok', ...result }), 0);
  const sess = s.sessions.s;
  return renderToStaticMarkup(createElement('div', null, render(call, { sess, running: false } as never)));
}

describe('tool media outside the closed bead', () => {
  it('a show result: the image and the sound render after the details, with Save and Attach', () => {
    const html = bead({ show: true, media: [m('image', 'bike.png'), m('audio', 'hi.mp3')] });
    const after = html.slice(html.indexOf('</details>'));
    expect(after).toContain('bike.png');
    expect(after).toContain('hi.mp3');
    expect(html.slice(0, html.indexOf('</details>'))).not.toContain('bike.png');
  });

  it('a screenshot result with no show stays inside the bead (nothing outside while closed)', () => {
    const html = bead({ media: [m('image', 'shot.png')] });
    expect(html.slice(html.indexOf('</details>'))).not.toContain('shot.png');
  });

  it('a sound shows even with no show; a PDF of a show-less call stays inside', () => {
    const html = bead({ media: [m('audio', 'memo.mp3'), m('file', 'a.pdf')] });
    const after = html.slice(html.indexOf('</details>'));
    expect(after).toContain('memo.mp3');
    expect(after).not.toContain('a.pdf');
  });
});
