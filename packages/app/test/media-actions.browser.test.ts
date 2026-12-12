import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import type { Media } from '@reins/core';

vi.mock('../src/api.js', () => ({ get: vi.fn(), blobUrl: vi.fn(), mediaPath: (s: string) => `/api/media/${s}`, ApiError: class extends Error {} }));

const { MediaView, attachOf, ATTACH } = await import('../src/Media.js');

const img: Media = { kind: 'image', mime: 'image/png', name: 'red-bike.png', size: 10, sha: 'abc', tokens: 0 };

describe('Save and Attach', () => {
  it('Save downloads under the media name; Attach is there', () => {
    const html = renderToStaticMarkup(createElement(MediaView, { media: img, src: 'blob:x', actions: true }));
    expect(html).toContain('download="red-bike.png"');
    expect(html).toContain('href="blob:x"');
    expect(html).toContain('>Attach<');
  });

  it('no Save or Attach without actions', () => {
    const html = renderToStaticMarkup(createElement(MediaView, { media: img, src: 'blob:x' }));
    expect(html).not.toContain('Save');
    expect(html).not.toContain('Attach');
  });

  it('Attach sends the ref on reins-attach', () => {
    const send = vi.fn();
    const g = globalThis as any;
    const had = g.window;
    g.window = { dispatchEvent: send };
    g.CustomEvent = class { constructor(public type: string, public init: { detail: unknown }) {} };
    try {
      const el: any = MediaView({ media: img, src: 'blob:x', actions: true });
      const button = el.props.children[1].props.children[1];
      button.props.onClick();
    } finally { g.window = had; }
    expect(send.mock.calls[0][0]).toMatchObject({ type: ATTACH, init: { detail: img } });
  });

  it('the composer adds the ref, or shows the refusal when attachments are refused', () => {
    expect(attachOf(undefined, img)).toEqual({ media: img });
    expect(attachOf('Attachments cannot go with a template.', img)).toEqual({ error: 'Attachments cannot go with a template.' });
  });
});
