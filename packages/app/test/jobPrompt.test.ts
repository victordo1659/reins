import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { answerJob } from '../src/api.js';
import { JobAsk } from '../src/JobPrompt.js';
import { groupControls, type ParallelView } from '../src/parallel.js';

afterEach(() => vi.unstubAllGlobals());

describe('JobAsk', () => {
  it('shows the words and two buttons as an alert', () => {
    const html = renderToStaticMarkup(createElement(JobAsk, { ask: { id: 'j1', words: 'Machine busy (CPU 90 %, 1.0 GB free). Start build now?' }, onAnswer: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('Machine busy (CPU 90 %, 1.0 GB free). Start build now?');
    expect(html).toContain('>Start<');
    expect(html).toContain('>Wait<');
  });
});

describe('answerJob', () => {
  it('posts the id and answer', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', f);
    await answerJob('j1', 'start');
    const [path, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/jobs/answer');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ id: 'j1', answer: 'start' });
  });
});

describe('groupControls', () => {
  const run: ParallelView = { id: 'p1', title: 'Big run', createdAt: 1, tasks: [{ name: 'a', sessionId: 'a' }] };
  const none = { running: 0, waiting: 0, paused: 0, done: 1 };
  it('offers resume for an unstarted task only', () => {
    expect(groupControls({ ...run, unstarted: ['a'] }, [], none, false).resume).toBe(true);
    expect(groupControls(run, [], none, false).resume).toBe(false);
    expect(groupControls({ ...run, unstarted: [] }, [], none, false).resume).toBe(false);
  });
});
