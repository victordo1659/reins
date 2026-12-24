// Saving over a playbook that changed on disk: the editor sends the text it opened, and asks before it overwrites.
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api.js';
import { saveOver } from '../src/TextTab.js';

const changed = () => new ApiError(409, 'This file changed on disk since you opened it.', {});

describe('saveOver', () => {
  it('sends the opened text and asks nothing when the file is as it was', async () => {
    const send = vi.fn(async () => undefined), ask = vi.fn(() => true);
    expect(await saveOver(send, 'opened', ask)).toBe(true);
    expect(send.mock.calls).toEqual([['opened']]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('a changed file: yes sends again without the opened text, no sends nothing more', async () => {
    for (const yes of [true, false]) {
      const send = vi.fn(async (was?: string) => { if (was !== undefined) throw changed(); });
      expect(await saveOver(send, 'opened', () => yes)).toBe(yes);
      expect(send.mock.calls).toEqual(yes ? [['opened'], []] : [['opened']]);
    }
  });

  it('any other failure is passed on without asking', async () => {
    const ask = vi.fn(() => true);
    await expect(saveOver(async () => { throw new ApiError(400, 'Cannot write the file.', {}); }, 'opened', ask)).rejects.toThrow('Cannot write the file.');
    expect(ask).not.toHaveBeenCalled();
  });
});
