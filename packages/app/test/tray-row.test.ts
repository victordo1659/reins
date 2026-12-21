import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RestoreSettingsView } from '../src/RestoreSettings.js';

const view = (desktop: boolean, values: Record<string, unknown> = { 'desktop.tray': true }) =>
  renderToStaticMarkup(createElement(RestoreSettingsView, { values, home: 'C:\\Users\\me\\.reins', save: () => undefined, desktop }));

describe('the start at login row', () => {
  const box = (out: string) => /<input type="checkbox"([^>]*)\/> Start Reins when I log in/.exec(out)?.[1];
  it('shows for everyone, in a browser too, and follows the saved value', () => {
    expect(box(view(false, { 'start.atLogin': true }))).toContain('checked');
    expect(box(view(true, {}))).not.toContain('checked');
    expect(view(false)).not.toContain('Saved.');
  });
});

describe('the tray row', () => {
  it('shows in the desktop app with its line', () => {
    const out = view(true);
    expect(out).toContain('Keep Reins running in the tray');
    expect(out).toContain('so scheduled jobs run on time.');
  });
  it('does not show in a browser', () => expect(view(false)).not.toContain('tray'));
  it('follows the saved value', () => {
    const box = (out: string) => /<input type="checkbox"([^>]*)\/> Keep Reins running in the tray/.exec(out)?.[1] ?? '';
    expect(box(view(true))).toContain('checked');
    expect(box(view(true, { 'desktop.tray': false }))).not.toContain('checked');
  });
});
