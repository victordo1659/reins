import { afterEach, describe, expect, it, vi } from 'vitest';
import { blobUrl } from '../src/api.js';

afterEach(() => vi.unstubAllGlobals());

describe('blobUrl', () => {
  it('reads a path once and gives the same object URL every time', async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(['x']), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:one');
    const [a, b] = await Promise.all([blobUrl('/api/media/p1'), blobUrl('/api/media/p1')]);
    expect(a).toBe('blob:one');
    expect(b).toBe('blob:one');
    expect(await blobUrl('/api/media/p1')).toBe('blob:one');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(make).toHaveBeenCalledTimes(1);
    make.mockRestore();
  });

  it('forgets a failed read so the next look asks again', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(blobUrl('/api/media/p2')).rejects.toThrow();
    await expect(blobUrl('/api/media/p2')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});