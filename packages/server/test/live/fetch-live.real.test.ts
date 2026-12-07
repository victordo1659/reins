// W32 F1, the real check of web_search: DuckDuckGo and Bing each give 3 or more results for "node.js fetch api" through the real safe GET.
// Runs only with REINS_REQUIRE_REAL=1 and needs the internet; free of cost (no model is called).
import { describe, expect, it } from 'vitest';
import { safeGet } from '../../src/mods/fetch/net.js';
import { startMods } from '../../src/engines.js';
import { searchMods } from '../../src/mods/fetch/index.js';
import { webSearch } from '../../src/mods/fetch/search.js';
import { tmpDir } from '../http-helpers.js';

const REAL = process.env.REINS_REQUIRE_REAL === '1';
const T = 60_000;

describe.skipIf(!REAL)('web_search against the real backends', () => {
  for (const id of ['search-ddg', 'search-bing']) {
    it(`${id} gives 3 or more results`, async () => {
      const loaded = await startMods({ dir: tmpDir(), env: {} });
      const mod = searchMods(loaded.registry.list('search')).find((m) => m.id === id)!;
      loaded.dispose();
      const out = await webSearch('node.js fetch api', 5, {
        mods: [mod], key: () => undefined, has: () => false, backoff: new Map(),
        get: (url, o) => safeGet(url, { ...o, timeoutMs: 30_000, maxBytes: 10_485_760, allowHosts: [], allowPrivate: false, has: () => false }),
      });
      expect(out.split('\n').filter((l) => /^\d+\. /.test(l)).length).toBeGreaterThanOrEqual(3);
      expect(out).toMatch(/Search by /);
    }, T);
  }
});
