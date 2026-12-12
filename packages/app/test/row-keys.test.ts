import { describe, it, expect } from 'vitest';
import { rowInfo, type ModRow } from '../src/providersStatus.js';

const row = (manifest: Record<string, any>, key?: ModRow['key']) => ({ id: 'image-openai', kind: 'media', enabled: true, problems: [], manifest, key }) as unknown as ModRow;

describe('a data row with keys', () => {
  it('can set a key, and never clear one', () => {
    expect(rowInfo(row({ keys: ['OPENAI_API_KEY'] }))).toMatchObject({ canSetKey: true, canClearKey: false });
  });

  it('a row with no keys (or an empty list) has no Set key', () => {
    expect(rowInfo(row({ keys: [] })).canSetKey).toBe(false);
    expect(rowInfo(row({})).canSetKey).toBe(false);
  });
});
