import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api.js', () => ({ get: vi.fn(), put: vi.fn(), ApiError: class extends Error {} }));

const { RestoreSettingsView, speedFrom, withVoice } = await import('../src/RestoreSettings.js');

describe('Settings > Safety > Media', () => {
  it('shows speed, the two voices and the hint', () => {
    const values = { 'media.speed': 1.2, 'media.rows': { 'speech-edge': { 'voice.vi': 'vi-VN-NamMinhNeural' } } };
    const html = renderToStaticMarkup(createElement(RestoreSettingsView, { values, home: '', save: () => {} }));
    expect(html).toContain('aria-label="Speech speed"');
    expect(html).toContain('value="1.2"');
    expect(html).toContain('aria-label="Voice (Vietnamese)"');
    expect(html).toContain('value="vi-VN-NamMinhNeural"');
    expect(html).toContain('aria-label="Voice (English)"');
    expect(html).toContain('Rows and keys are in Mods. Edge is free and sends the text to Microsoft.');
  });

  it('a speed from 0.25 to 4 is saved as a number; others are refused', () => {
    expect(speedFrom('0.9')).toBe(0.9);
    expect(speedFrom(' 4 ')).toBe(4);
    expect(speedFrom('0.25')).toBe(0.25);
    for (const bad of ['', 'fast', '0.1', '5', '0']) expect(speedFrom(bad)).toBeUndefined();
  });

  it('a voice is saved into media.rows under the speech row, keeping other rows and voices', () => {
    const rows = { 'speech-edge': { 'voice.en': 'en-US-GuyNeural' }, other: { model: 'm' } };
    expect(withVoice(rows, 'vi', ' vi-VN-HoaiMyNeural ')).toEqual({ 'speech-edge': { 'voice.en': 'en-US-GuyNeural', 'voice.vi': 'vi-VN-HoaiMyNeural' }, other: { model: 'm' } });
    expect(withVoice({}, 'en', 'en-US-AvaMultilingualNeural')).toEqual({ 'speech-edge': { 'voice.en': 'en-US-AvaMultilingualNeural' } });
  });

  it('an empty voice removes it, and an empty row goes', () => {
    expect(withVoice({ 'speech-edge': { 'voice.vi': 'x' } }, 'vi', '  ')).toEqual({});
    expect(withVoice({ 'speech-edge': { 'voice.vi': 'x', 'voice.en': 'y' } }, 'vi', '')).toEqual({ 'speech-edge': { 'voice.en': 'y' } });
  });
});
