import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ENDED, StepChips } from '../src/StepChips.js';

const chips = (props: Parameters<typeof StepChips>[0]) => renderToStaticMarkup(createElement(StepChips, props));

describe('StepChips', () => {
  const running = { state: 'active' as const, refusals: 0, cost: 0 };
  it('says what the agent is thinking only when given a count', () => {
    expect(chips({ i: running, thinking: 1509 })).toContain('running, thinking… ~1,509 tokens');
    expect(chips({ i: running })).not.toContain('thinking');
  });
  it('names the model a reply ran on in the words and the tooltip, not in the chip', () => {
    const html = chips({ i: { ...running, model: 'Opus 5.5' } });
    expect(html).not.toContain('running · on');
    expect(html).toContain('aria-label="running, on Opus 5.5"');
    expect(html).toContain('title="running, on Opus 5.5"');
    expect(chips({ i: running })).not.toContain(' on ');
  });
  it('a done step reads as a tick and two decimals, the exact cost in the words', () => {
    const html = chips({ i: { state: 'done', refusals: 0, cost: 0.02, model: 'x' } });
    expect(html).toContain('>✓ $0.0200<');
    expect(html).toContain('aria-label="done, on x, cost $0.0200"');
    expect(chips({ i: { state: 'done', refusals: 0, cost: 0.004 } })).toContain('>✓ $0.0040<');
  });
  it('a block that wears the Running or Needs you badge keeps its words for a reader and shows no chip', () => {
    const html = chips({ i: running, badged: true });
    expect(html).toContain('sx-sr');
    expect(html).toContain('aria-label="running"');
    expect(html).not.toContain('>running<');
    expect(chips({ i: { state: 'done', refusals: 0, cost: 0.06 }, badged: true })).toContain('>✓ $0.0600<');
  });
  it('names the three ended marks', () => {
    expect(Object.values(ENDED)).toEqual(['stopped here', 'failed here', 'left paused here']);
  });
});