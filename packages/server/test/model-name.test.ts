import { describe, expect, it } from 'vitest';
import { catalogName, modelName, undated } from '../src/model-name.js';

describe('modelName', () => {
  it.each([
    ['claude-opus-5-6', 'Opus 5.6'],
    ['claude-fable-5', 'Fable 5'],
    ['claude-fable-5-2', 'Fable 5.2'],
    ['claude-haiku-4-5-20251001', 'Haiku 4.5'],
    ['claude-3-5-sonnet-latest', 'Claude 3.5 Sonnet'],
    ['gpt-6.2-sol', 'GPT-6.2 Sol'],
    ['gemini-3-pro', 'Gemini 3 Pro'],
  ])('%s is %s beside a provider\'s own names', (id, name) => expect(modelName(id, [{ id: 'plain' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }])).toBe(name));
  it('keeps every word when no name of the provider leaves one out', () => {
    expect(modelName('claude-opus-5-6')).toBe('Claude Opus 5.6');
    expect(modelName('mistral-large-3', [{ id: 'mistral-small-3', label: 'Mistral Small 3' }])).toBe('Mistral Large 3');
  });
  it.each(['hf.co/a:Q4', 'qwen3:30b', 'My_Model', 'sonnet', ''])('leaves %j as it is', (id) => expect(modelName(id)).toBe(id));
  it('undated takes only a release date off', () => {
    expect([undated('a-20251001'), undated('a-2025-10-01'), undated('a-5-6')]).toEqual(['a', 'a', 'a-5-6']);
  });
  it('catalogName drops "(latest)", and the maker when the provider\'s names do', () => {
    expect([catalogName('Claude Opus 5.6 (latest)', [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }]), catalogName('Claude Opus 5.6'), catalogName('GPT-6')]).toEqual(['Opus 5.6', 'Claude Opus 5.6', 'GPT-6']);
  });
});
