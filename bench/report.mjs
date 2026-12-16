// node bench/report.mjs [results.jsonl ...] [--title "W26 baseline"] [--out bench/REPORT.md]
// Reads the result rows (default: all of bench/results/*.jsonl) and writes one section of the one report file. A section with the same title is replaced,
// any other section is kept. A harness repeat whose positive control failed is left out of the tables and listed with the reason.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BENCH = path.dirname(fileURLToPath(import.meta.url));
const files = [];
const flags = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[++i]; else files.push(argv[i]); }
const inputs = files.length ? files : fs.existsSync(path.join(BENCH, 'results')) ? fs.readdirSync(path.join(BENCH, 'results')).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(BENCH, 'results', f)) : [];
const rows = inputs.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
if (!rows.length) { console.error('no result rows'); process.exit(1); }

const key = (r) => `${r.run}|${r.harness}|${r.repeat}`;
const invalid = new Map();
for (const r of rows) if (r.control && r.done === false && !invalid.has(key(r))) invalid.set(key(r), `${r.task}: ${r.why}`);
// A row the harness itself failed (a failed turn such as a usage limit, a crash) says nothing about the agent: left out and counted.
const broken = rows.filter((r) => !r.control && !r.skipped && /^(turn failed|harness error|timeout)/.test(r.why ?? ''));
const valid = rows.filter((r) => !r.control && !r.skipped && !invalid.has(key(r)) && !broken.includes(r));
const scored = valid.filter((r) => !r.variant);   // a speed-probe variant (F1) is timed in its own table, not scored in a group

const sorted = (xs) => [...xs].sort((a, b) => a - b);
const pct = (xs, p) => (xs.length ? sorted(xs)[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)] : undefined);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sec = (ms) => (ms === undefined ? '-' : (ms / 1000).toFixed(1));
const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const by = (xs, f) => { const m = new Map(); for (const x of xs) { const v = f(x); m.set(v, [...(m.get(v) ?? []), x]); } return m; };
const harnesses = [...new Set(rows.map((r) => r.harness))];

const lines = [];
const table = (head, body) => lines.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((b) => `| ${b.join(' | ')} |`), '');

const title = flags.title ?? `Results ${new Date().toISOString().slice(0, 10)}`;
lines.push(`## ${title}`, '', `Runs: ${[...new Set(rows.map((r) => r.run))].join(', ')}. Valid rows: ${scored.length}.`, '');

lines.push('### Effort and controls', '');
table(['Harness', 'Effort', 'Controls (passed of run)', 'Left out'], harnesses.map((h) => {
  const c = rows.filter((r) => r.harness === h && r.control && !r.skipped);
  const bad = [...invalid].filter(([k2]) => k2.split('|')[1] === h).map(([k2, why]) => `repeat ${k2.split('|')[2]} (${why})`);
  return [h, rows.find((r) => r.harness === h)?.effort ?? '-', `${c.filter((r) => r.done).length} of ${c.length}`, bad.join('; ') || '-'];
}));

lines.push('### Per group', '');
const groups = [...new Set(scored.map((r) => r.group))];
table(['Group', 'Harness', 'Pass', 'Median s', 'p90 s', 'Median s from start', 'Tokens in / cached / out', '$ per task', 'Calls', 'Searches (empty)'], groups.flatMap((g) => harnesses.flatMap((h) => {
  const rs = scored.filter((r) => r.group === g && r.harness === h && r.trace);
  if (!rs.length) return [];
  const t = rs.map((r) => r.trace);
  const searches = t.flatMap((x) => x.calls.filter((c) => c.name === 'search'));
  return [[g, h, `${rs.filter((r) => r.done).length} of ${rs.length}`, sec(pct(t.map((x) => x.ms), 0.5)), sec(pct(t.map((x) => x.ms), 0.9)), sec(pct(t.flatMap((x) => (x.msFromStart === undefined ? [] : [x.msFromStart])), 0.5)),
    `${k(avg(t.map((x) => x.tokens.input)))} / ${k(avg(t.map((x) => x.tokens.cacheRead)))} / ${k(avg(t.map((x) => x.tokens.output)))}`, `$${avg(t.map((x) => x.usd)).toFixed(4)}`, avg(t.map((x) => x.calls.length)).toFixed(1), `${(searches.length / t.length).toFixed(1)} (${(searches.filter((c) => c.empty).length / t.length).toFixed(1)})`]];
})));

lines.push('### Per task', '');
const tasks = [...new Set(scored.map((r) => r.task))];
table(['Task', 'Group', ...harnesses], tasks.map((id) => [id, scored.find((r) => r.task === id).group, ...harnesses.map((h) => { const rs = scored.filter((r) => r.task === id && r.harness === h); return rs.length ? `${rs.filter((r) => r.done).length} of ${rs.length}` : '-'; })]));

const probes = valid.filter((r) => r.variant && r.trace);
if (probes.length) {
  lines.push('### Speed probe (first chat, one word reply)', '');
  table(['Harness', 'Variant', 'Runs', 'Median s', 'Median s from start', 'Pass'], harnesses.flatMap((h) => [...by(probes.filter((r) => r.harness === h), (r) => r.variant)].map(([v, rs]) => [h, v, String(rs.length), sec(pct(rs.map((r) => r.trace.ms), 0.5)), sec(pct(rs.flatMap((r) => (r.trace.msFromStart === undefined ? [] : [r.trace.msFromStart])), 0.5)), `${rs.filter((r) => r.done).length} of ${rs.length}`])));
}

const failed = [...scored, ...probes].filter((r) => !r.done);
if (failed.length) { lines.push('### Failures', '', ...failed.map((r) => `- ${r.harness} #${r.repeat} ${r.task}: ${String(r.why).slice(0, 160)}`), ''); }

lines.push('### Spend', '');
table(['Harness', 'Runs', 'Total $ (one price table)', 'Own figure $ (record only)'], harnesses.map((h) => {
  const t = rows.filter((r) => r.harness === h && r.trace).map((r) => r.trace);
  return [h, String(t.length), `$${t.reduce((n, x) => n + x.usd, 0).toFixed(3)}`, t.some((x) => x.usdOwn !== undefined) ? `$${t.reduce((n, x) => n + (x.usdOwn ?? 0), 0).toFixed(3)}` : '-'];
}));
const skipped = rows.filter((r) => r.skipped);
if (broken.length) lines.push(`Left out as harness errors (not scored): ${[...by(broken, (r) => r.harness)].map(([h, xs]) => `${h} ${xs.length}`).join('; ')}. First: ${broken[0].why.slice(0, 120)}`, '');
if (skipped.length) lines.push(`Skipped rows: ${[...by(skipped, (r) => `${r.harness}: ${r.skipped}`)].map(([w, xs]) => `${w} (${xs.length})`).join('; ')}.`, '');

const out = flags.out ?? path.join(BENCH, 'REPORT.md');
const section = `${lines.join('\n').trimEnd()}\n`;
const old = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '# Bench report\n';
const parts = old.split(/\n(?=## )/);
const at = parts.findIndex((p) => p.startsWith(`## ${title}\n`));
if (at >= 0) parts[at] = section.trimEnd(); else parts.push(section.trimEnd());
fs.writeFileSync(out, `${parts.join('\n\n').trimEnd()}\n`);
console.log(`wrote ${out} (${title})`);
