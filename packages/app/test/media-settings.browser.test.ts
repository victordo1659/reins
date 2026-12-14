import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api.js', () => ({ get: vi.fn(), put: vi.fn(), ApiError: class extends Error {} }));

const { DiscordSettingsView } = await import('../src/DiscordSettings.js');
const { SpeechSettingsView, speedFrom, withVoice } = await import('../src/SpeechSettings.js');
const { RestoreSettingsView } = await import('../src/RestoreSettings.js');

describe('Settings > Mods > Speech', () => {
  it('shows speed and the two voices', () => {
    const values = { 'media.speed': 1.2, 'media.rows': { 'speech-edge': { 'voice.vi': 'vi-VN-NamMinhNeural' } } };
    const html = renderToStaticMarkup(createElement(SpeechSettingsView, { values, save: () => {} }));
    expect(html).toContain('aria-label="Speech speed"');
    expect(html).toContain('value="1.2"');
    expect(html).toContain('aria-label="Voice (Vietnamese)"');
    expect(html).toContain('value="vi-VN-NamMinhNeural"');
    expect(html).toContain('aria-label="Voice (English)"');
  });

  it('is no longer on the Safety page', () => {
    const html = renderToStaticMarkup(createElement(RestoreSettingsView, { values: {}, home: '', save: () => {} }));
    expect(html).not.toContain('Speech speed');
    expect(html).not.toContain('Voice (');
  });

  it('a speed from 0.25 to 4 is saved as a number; others are refused', () => {
    expect(speedFrom('0.9')).toBe(0.9);
    expect(speedFrom(' 4 ')).toBe(4);
    expect(speedFrom('0.25')).toBe(0.25);
    for (const bad of ['', 'fast', '0.1', '5', '0']) expect(speedFrom(bad)).toBeUndefined();
  });

  it('a voice is saved under both Edge rows (plain and uv), keeping other rows and voices', () => {
    const rows = { 'speech-edge': { 'voice.en': 'en-US-GuyNeural' }, other: { model: 'm' } };
    const v = { 'voice.vi': 'vi-VN-HoaiMyNeural' };
    expect(withVoice(rows, 'vi', ' vi-VN-HoaiMyNeural ')).toEqual({ 'speech-edge': { 'voice.en': 'en-US-GuyNeural', ...v }, 'speech-edge-uv': v, other: { model: 'm' } });
    const en = { 'voice.en': 'en-US-AvaMultilingualNeural' };
    expect(withVoice({}, 'en', 'en-US-AvaMultilingualNeural')).toEqual({ 'speech-edge': en, 'speech-edge-uv': en });
  });

  it('an empty voice removes it from both rows, and an empty row goes', () => {
    expect(withVoice({ 'speech-edge': { 'voice.vi': 'x' }, 'speech-edge-uv': { 'voice.vi': 'x' } }, 'vi', '  ')).toEqual({});
    expect(withVoice({ 'speech-edge': { 'voice.vi': 'x', 'voice.en': 'y' } }, 'vi', '')).toEqual({ 'speech-edge': { 'voice.en': 'y' } });
  });
});

describe('Settings > Mods > Discord', () => {
  it('saves the checkbox under the Discord setting key', () => {
    const save = vi.fn();
    const view = DiscordSettingsView({ values: {}, save });
    const label = (view.props.children as ReactElement[]).find((child) => child.type === 'label');
    const [checkbox] = (label?.props as { children: [ReactElement<{ checked: boolean; onChange: (event: { target: { checked: boolean } }) => void }>, string] }).children;
    expect(checkbox.props.checked).toBe(false);
    checkbox.props.onChange({ target: { checked: true } });
    expect(save).toHaveBeenCalledWith('discord.showReasoning', true);
    const statusLabel = (view.props.children as ReactElement[]).filter((child) => child?.type === 'label')[1]!;
    const [status] = statusLabel.props.children as typeof label.props.children;
    expect(status.props.checked).toBe(true);
    status.props.onChange({ target: { checked: false } });
    expect(save).toHaveBeenCalledWith('discord.statusReactions', false);
  });
});
