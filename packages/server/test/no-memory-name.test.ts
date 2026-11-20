import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keeps the server and the app free of the memory backend's name: only packages/server/src/mods/memory-knowl/ may say it (W3 G1).
// (a) `knowl` (any case) and `@dat999zx` as substrings, comments included. (b) the twelve served category and status words as a
// whole quoted literal in the memory files. Limits: a name built at run time or split across lines passes.

const root = fileURLToPath(new URL('../../..', import.meta.url));
const OWN = join(root, 'packages', 'server', 'src', 'mods', 'memory-knowl');
const NAMES = ['knowl', '@dat999zx'];
const MIDDLE_DOT = String.fromCharCode(0xb7);
const MEMORY_FILES = [
  'packages/server/src/memory.ts',
  'packages/server/src/settings.ts',
  'packages/app/src/MemoryPage.tsx',
  'packages/app/src/MemorySettings.tsx',
  'packages/app/src/settings/memory.tsx',
  'packages/app/src/rows/memory.tsx',
  'packages/server/src/growth-types.ts',
  'packages/server/src/drafts.ts',
  'packages/server/src/curator.ts',
  'packages/server/src/run-draft.ts',
  'packages/app/src/PreferencesTab.tsx',
  'packages/app/src/DraftPlaybook.tsx',
  'packages/app/src/rows/draft.tsx',
  'packages/server/src/chat-draft.ts',
  'packages/server/src/tool-words.ts',
  'packages/app/src/StartPanel.tsx',
  'packages/server/src/extract.ts',
  'packages/server/src/auto-jobs.ts',
  'packages/server/src/auto-memory.ts',
  'packages/server/src/memory-files.ts',
  'packages/app/src/rows/auto.tsx',
];

// Exact trimmed text per line; a stale entry fails.
const ALLOW: Array<{ file: string; text: string; reason: string }> = [
  { file: 'packages/server/src/parallel-run.ts', text: "const IGNORED_BUT_NEEDED = ['AGENTS.md', 'CLAUDE.md', 'CONTEXT.md', 'KNOWL.md', '.reins/MEMORY.md'];", reason: 'a file name copied into every task worktree' },
  {
    file: 'packages/server/src/run-cli.ts',
    text: `say(\`cards: live delivered \${r.liveCardsDelivered}, auto fired \${r.autoCardsFired} ${MIDDLE_DOT} verify \${r.verifyResults.passed} pass / \${r.verifyResults.failed} fail\${r.knowlRecalls || r.knowlStores || r.knowlSkipped ? \` ${MIDDLE_DOT} Knowl \${r.knowlRecalls} recalls, \${r.knowlStores} stores\${r.knowlSkipped ? \`, \${r.knowlSkipped} skipped\` : ''}\` : ''}\`);`,
    reason: 'the receipt fields of old runs (format history)',
  },
  { file: 'packages/app/src/rows/receipt.tsx', text: "['Knowl recalls', r.knowlRecalls], ['Knowl stores', r.knowlStores], ['Knowl skipped', r.knowlSkipped],", reason: 'the receipt fields of old runs (format history)' },
];

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (ext.test(e.name)) out.push(p);
  }
  return out;
}

/** The first name the line holds, or undefined. */
const hit = (line: string): string | undefined => NAMES.find((n) => line.toLowerCase().includes(n));

/** The served words of the pinned tool list: every `category` and `status` enum value. */
function served(): string[] {
  const fx = JSON.parse(readFileSync(join(root, 'packages', 'server', 'test', 'fixtures', 'knowl-tools-5.28.1.json'), 'utf8')) as { tools: Array<{ name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } }> };
  const pick = (tool: string, field: string) => fx.tools.find((t) => t.name === tool)?.inputSchema.properties[field]?.enum ?? [];
  return [...pick('knowl_store', 'category'), ...pick('knowl_update', 'status')];
}

/** The first served word the text writes as a whole quoted literal, or undefined. */
function quoted(text: string, words: string[]): string | undefined {
  return words.find((w) => new RegExp(`(['"\`])${w}\\1`).test(text));
}

describe('no memory backend name outside packages/server/src/mods/memory-knowl', () => {
  it('reads the twelve served words from the fixture', () => {
    const w = served();
    expect(w).toHaveLength(12);
    expect(w).toEqual(expect.arrayContaining(['fact', 'decision', 'skill', 'active', 'superseded']));
  });

  it('the matcher bites', () => {
    const words = served();
    expect(hit("const k = 'Knowl';")).toBe('knowl');
    expect(hit("import x from '@dat999zx/knowl';")).toBe('knowl');
    expect(hit('// knowl here')).toBe('knowl');
    expect(hit('import y from "@dat999zx/other";')).toBe('@dat999zx');
    expect(hit("const k = 'known';")).toBe(undefined);
    expect(quoted(`const k = '${words[1]}';`, words)).toBe(words[1]);           // first enum value after fact: a category
    expect(quoted(`const k = '${words[0]}';`, words)).toBe(words[0]);
    expect(quoted('<div className="active" />', words)).toBe('active');
    expect(quoted('const k = `skill`;', words)).toBe('skill');
    expect(quoted("const k = 'actively';", words)).toBe(undefined);             // not a whole literal
    expect(quoted('const factory = 1; // the fact is', words)).toBe(undefined); // a word inside text is fine
  });

  it('no file names the backend, and the allowlist is exact', () => {
    const files = ['server', 'app'].flatMap((p) => walk(join(root, 'packages', p, 'src'), /\.(tsx?|css|md|json)$/));
    expect(files.length).toBeGreaterThan(50);
    const used = new Set<number>();
    const bad: string[] = [];
    for (const f of files) {
      if (f.startsWith(OWN)) continue;
      const rel = relative(root, f).replace(/\\/g, '/');
      readFileSync(f, 'utf8').split('\n').forEach((raw, i) => {
        const line = raw.trim();
        const name = hit(line);
        if (!name) return;
        const k = ALLOW.findIndex((a) => a.file === rel && a.text === line);
        if (k >= 0) used.add(k);
        else bad.push(`${rel}:${i + 1} [${name}]: ${line}`);
      });
    }
    const stale = ALLOW.filter((_, k) => !used.has(k)).map((a) => `${a.file}: ${a.text}`);
    expect({ bad, stale }).toEqual({ bad: [], stale: [] });
  });

  it('the memory files write no served category or status word as a quoted literal', () => {
    const words = served();
    const bad: string[] = [];
    for (const rel of MEMORY_FILES) {
      expect(existsSync(join(root, rel)), rel).toBe(true);
      readFileSync(join(root, rel), 'utf8').split('\n').forEach((line, i) => {
        const w = quoted(line, words);
        if (w) bad.push(`${rel}:${i + 1} [${w}]: ${line.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
