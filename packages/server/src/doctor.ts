import fs from 'node:fs';
import { isWire } from './mod-kinds/provider.js';
import { probeFrom, providerViews, shellEnvFrom } from './engines.js';
import { activeMemory, memoryHost, openBackend } from './memory.js';
import { findBrowser } from './mods/fetch/browser.js';
import { searchMods } from './mods/fetch/index.js';
import { onPath, readyRows, rowsOf, type MediaDoes } from './mods/media/rows.js';
import { backendsOf } from './mods/fetch/search.js';
import type { EngineHost, LoadedMod, Mods } from './mods/types.js';
import { readSecrets, type Redactor } from './secrets.js';

/** `has` is `needs` or newer, by major and minor (`22.12`). */
export function nodeIsNew(has: string, needs: string): boolean {
  const [a = 0, b = 0] = has.split('.').map(Number);
  const [x = 0, y = 0] = needs.split('.').map(Number);
  return a > x || (a === x && b >= y);
}

/** `reins doctor` (plan 15b 2.7). Prints one line per check; returns false if Reins cannot run. */
export async function doctor(say: (s: string) => void, mods: Mods, host: Pick<EngineHost, 'env' | 'home' | 'holdsSecret'>, redactor?: Redactor): Promise<boolean> {
  let ok = true;
  // src/ and dist/ both sit one level under the package root
  const needs = (JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { engines: { node: string } }).engines.node.replace('>=', '');
  const good = nodeIsNew(process.versions.node, needs);
  say(`node       v${process.versions.node}${good ? '' : `  ✗ Reins needs Node ${needs} or newer`}`);
  if (!good) ok = false;
  try {
    await import('node:sqlite');
    say('node:sqlite ok');
  } catch (e: any) {
    ok = false;
    say(`node:sqlite ✗ ${e.message}`);
  }

  // Each installed provider is probed through its protocol; its own words say what is wrong (a missing program, no login, no key).
  const providers = providerViews(mods);
  if (!providers.length) {
    ok = false;
    say('provider   ✗ none installed');
  }
  for (const p of providers) {
    say(`provider   ${p.id}`);
    try {
      const r = await probeFrom(mods, p.id, host, redactor); // the process's one Redactor, never a second
      say(`  version  ${r.version ?? '?'}`);
      say(`  login    ${r.loggedIn === true ? 'logged in' : r.loggedIn === false ? 'not logged in' : 'unknown'}`);
      for (const pr of r.problems) say(`  ✗ ${pr}`);
      if (!r.installed || r.loggedIn === false) ok = false;
    } catch (e) {
      ok = false;
      say(`  ✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const hide = (s: string) => (redactor ? redactor.redact(s) : s);
  const b = openBackend(activeMemory(mods), memoryHost({ home: host.home, helperEnv: shellEnvFrom(mods, host.env, host.holdsSecret ?? (() => false)) }));
  if ('backend' in b) {
    try {
      const lines = await b.backend.doctor();
      for (const line of lines.length > 0 ? lines : [b.backend.label]) say(`memory     ${hide(line)}`);
    } catch (e) {
      say(`memory     ${hide(e instanceof Error ? e.message : String(e))}`);
    }
  } else {
    say(`memory     ${b.words}`);
  }
  const key = (m: { id: string }, name: string) => readSecrets(host.home).get(`${m.id}:${name}`) || host.env[name] || undefined;
  const search = backendsOf(searchMods(mods.registry.list<LoadedMod>('search')), { key })[0];
  const exe = findBrowser('', process.platform, fs.existsSync);
  for (const line of mediaLines(mods.registry.list<LoadedMod>('media'), mods.registry.list<LoadedMod>('provider').filter((l) => !isWire(l.manifest ?? {})), { key, which: (p) => onPath(p) })) say(line);
  say(`Web: search by ${search ? search.label : 'none found'}; browser for JavaScript pages: ${exe ?? 'none found, set fetch.browser'}.`);
  return ok;
}

/** `reins doctor --no-probe`: the mods that loaded and the problems of the rest. No model call, no provider process. False when a bundled mod has a problem or none loaded. */
export function doctorMods(say: (s: string) => void, loaded: Mods): boolean {
  let ok = loaded.mods.some((m) => m.source === 'bundled');
  if (!ok) say('mods       ✗ no bundled mods were found');
  for (const m of loaded.mods) {
    say(`mod        ${m.id}  ${m.kind || '?'}  ${m.source}${m.enabled ? '' : '  (removed)'}${m.problems.length ? '' : '  ok'}`);
    for (const p of m.problems) say(`  ✗ ${p}`);
    if (m.source === 'bundled' && m.problems.length) ok = false;
  }
  for (const p of loaded.problems) say(`mods       ✗ ${p}`);
  return ok;
}

const MEDIA_JOBS: Array<[MediaDoes, string, string]> = [
  ['image', 'Images', 'add a key, or log in to ChatGPT'],
  ['speech', 'Speech', 'install edge-tts (pip install edge-tts) or uv'],
  ['transcribe', 'Transcribe', 'install faster-whisper, or add a key to a cloud row'],
];
/** One line per media job: the first ready row and how many are ready; else what to add. Speech with no Edge row ready says how to get one. */
export function mediaLines(media: LoadedMod[], providers: LoadedMod[], o: { key(row: { id: string }, name: string): string | undefined; which(program: string): boolean }): string[] {
  const env = { key: o.key, which: o.which, providerOn: (id: string) => providers.some((p) => p.id === id && p.enabled && !p.problems.length) };
  return MEDIA_JOBS.flatMap(([does, name, hint]) => {
    const ready = readyRows(rowsOf(media, does), env);
    const edge = ready.some((r) => r.id === 'speech-edge' || r.id === 'speech-edge-uv');
    return [
      ready.length ? `${name}: ${ready[0]!.label} (${ready.length} ready)` : `${name}: none ready (${hint})`,
      ...(does === 'speech' && ready.length && !edge ? [`${name}: ${hint}`] : []),
    ];
  });
}