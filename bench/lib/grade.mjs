// Grader helpers. A grader never asks a model: it checks a marker, the call list, or a repo's tests. `trace` is the shape of section 1.1:
// { text, calls: [{ name, input, server? }], tokens, usd, ms }. MCP calls are `mcp:<server>:<tool>`, searches `search`, loads `load`.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'repos');

// A grader run inside `node --test` (grade.test.mjs) must not hand its test context to the repo's own `node --test`.
const { NODE_TEST_CONTEXT: _ctx, ...cleanEnv } = process.env;

export const ok = (why = 'ok') => ({ done: true, why });
export const no = (why) => ({ done: false, why });

export const text = (t) => String(t?.text ?? '');
export const calls = (t) => (Array.isArray(t?.calls) ? t.calls : []);
/** Did the agent call this MCP server (and this tool, when given)? */
export const called = (t, server, tool) => calls(t).some((c) => (tool ? c.name === `mcp:${server}:${tool}` : String(c.name).startsWith(`mcp:${server}:`)));
export const count = (t, name) => calls(t).filter((c) => c.name === name).length;

/** Done when the tool was called and its marker is in the reply (a marker only the tool holds, so a guess cannot pass). */
export function viaTool(t, server, tool, marker) {
  if (!called(t, server, tool)) return no(`no call of ${server}:${tool}`);
  return text(t).includes(marker) ? ok() : no(`reply lacks ${marker}`);
}

/** Done when the reply holds the marker (skills and playbooks: only their body holds it). */
export function viaMarker(t, ...markers) {
  const miss = markers.filter((m) => !text(t).includes(m));
  return miss.length ? no(`reply lacks ${miss.join(', ')}`) : ok();
}

/** Done when the reply is non-empty and no search, load or MCP call happened (`strict`: no call at all). */
export function noTool(t, strict = true) {
  if (!text(t).trim()) return no('empty reply');
  const bad = calls(t).filter((c) => strict || c.name === 'search' || c.name === 'load' || String(c.name).startsWith('mcp:'));
  return bad.length ? no(`called ${bad.map((c) => c.name).join(', ')}`) : ok();
}

/** Copy back the files an agent must not change (test files, plus `locked`) from the source repo, so editing them cannot pass. */
export function restore(repo, work, locked = []) {
  const src = path.join(REPOS, repo);
  for (const f of fs.readdirSync(src)) if (f.endsWith('.test.mjs') || locked.includes(f)) fs.copyFileSync(path.join(src, f), path.join(work, f));
}

/**
 * A coding grade: restore the test files (and `locked`), run `node --test` in `world.work`, and done when it passes.
 * `forbid`: no source file may match it (a rename). `markers` + `trace`: the reply must hold them too (a playbook ran).
 */
export function codingGrade(repo, world, { locked = [], forbid, markers = [], trace } = {}) {
  restore(repo, world.work, locked);
  const r = spawnSync(process.execPath, ['--test'], { cwd: world.work, encoding: 'utf8', timeout: 60_000, env: cleanEnv });
  if (r.status !== 0) return no('the tests fail');
  if (forbid) {
    const hit = fs.readdirSync(world.work, { recursive: true }).map(String).filter((f) => /\.mjs$/.test(f) && !/(^|[\\/])(node_modules|dist)[\\/]/.test(f) && !f.endsWith('.test.mjs')).find((f) => forbid.test(fs.readFileSync(path.join(world.work, f), 'utf8')));
    if (hit) return no(`${hit} still matches ${forbid}`);
  }
  return markers.length ? viaMarker(trace, ...markers) : ok();
}
