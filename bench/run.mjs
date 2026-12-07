// node bench/run.mjs --harness reins-claude,reins-chatgpt,claude-code,codex --tasks all --repeat 3
//   --harness  ids from bench/harness/*.mjs (default: all)         --tasks   `all`, task ids or group names, comma separated (default: all)
//   --repeat   passes per harness (default 1)                       --dry     build and print each harness's world for one task; no model call, no result file
//   --keep     keep the temp worlds
// The positive controls (every task whose id is K<digit>) run first, per harness and per repeat. A harness that fails one has the rest of that repeat
// skipped and is left out of the report with the reason. A task with `variants` (F1) runs `task.repeat` times per variant, in the first repeat only.
// Results go to bench/results/<run>.jsonl, one row per task run (see bench/README.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codexBack, loadTasks, makeWorld } from './lib/setup.mjs';

const BENCH = path.dirname(fileURLToPath(import.meta.url));
const flags = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? true : argv[++i];
const list = (v) => (v === undefined || v === true ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean));
const isControl = (t) => /^K\d$/.test(t.id);

const harnesses = (await Promise.all(fs.readdirSync(path.join(BENCH, 'harness')).filter((f) => f.endsWith('.mjs')).map(async (f) => (await import(pathToFileURL(path.join(BENCH, 'harness', f)).href)).default))).flat();
const tasks = [...(await loadTasks()).values()];

const want = list(flags.harness);
const picked = want.length ? want.map((id) => harnesses.find((h) => h.id === id) ?? (() => { throw new Error(`no harness "${id}"; there are: ${harnesses.map((h) => h.id).join(', ')}`); })()) : harnesses;
const sel = list(flags.tasks ?? 'all');
for (const s of sel) if (s !== 'all' && !tasks.some((t) => t.id === s || t.group === s)) throw new Error(`no task or group "${s}"`);
const chosen = sel.includes('all') ? tasks : tasks.filter((t) => sel.includes(t.id) || sel.includes(t.group));
const ordered = [...tasks.filter(isControl), ...chosen.filter((t) => !isControl(t))];   // the controls first, once each
const repeats = Number(flags.repeat ?? 1);

const id = new Date().toISOString().replace(/[:.]/g, '-');
const run = { id, tmp: fs.mkdtempSync(path.join(os.tmpdir(), 'reins-bench-')), dry: Boolean(flags.dry) };
const out = path.join(BENCH, 'results', `${id}.jsonl`);
if (!run.dry) fs.mkdirSync(path.dirname(out), { recursive: true });
let controlFailed = false;

/** The runs of one task in one pass: one, or `repeat` per variant (only in the first pass). */
const unitsOf = (task, pass) => (task.variants ? (pass === 1 ? task.variants.flatMap((v) => Array.from({ length: task.repeat ?? 1 }, () => v)) : []) : [undefined]);

try {
  if (run.dry) {
    const task = chosen.find((t) => !isControl(t)) ?? chosen[0] ?? ordered[0];
    for (const h of picked) {
      const r = await h.run(task, await makeWorld(task, run, task.variants?.[0]), run);
      console.log(JSON.stringify({ harness: h.id, effort: h.effort, task: task.id, ...r.dry }, null, 2));
    }
  } else {
    for (let pass = 1; pass <= repeats; pass++) {
      for (const h of picked) {
        let bad;
        for (const task of ordered) {
          for (const variant of unitsOf(task, pass)) {
            const row = { run: id, ts: new Date().toISOString(), harness: h.id, effort: h.effort, repeat: pass, task: task.id, group: task.group, control: isControl(task), ...(variant ? { variant: variant.id } : {}) };
            const can = h.can(task);
            const why = task.reinsOnly && !h.reins ? `Reins only: ${task.reinsOnly}` : can !== true ? can : bad && !row.control ? `control ${bad} failed` : undefined;
            if (why) row.skipped = why;
            else {
              try {
                const world = await makeWorld(task, run, variant);
                const trace = await h.run(task, world, run);
                const g = trace.error ? { done: false, why: trace.error } : await task.grade(trace, world);
                Object.assign(row, { done: g.done, why: g.why, trace });
              } catch (e) {
                Object.assign(row, { done: false, why: `harness error: ${e.message}` });
              }
              if (row.control && !row.done) { bad ??= `${task.id} (${row.why})`; controlFailed = true; }
            }
            fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
            console.log(`${h.id} #${pass} ${task.id}${variant ? `/${variant.id}` : ''}: ${row.skipped ? `skipped (${row.skipped})` : `${row.done ? 'PASS' : 'FAIL'} ${row.trace ? `${(row.trace.ms / 1000).toFixed(1)}s $${row.trace.usd.toFixed(4)} ` : ''}${row.done ? '' : row.why ?? ''}`}`);
          }
        }
      }
    }
    console.log(`results: ${out}${controlFailed ? '\nINVALID: a positive control failed (see above).' : ''}`);
  }
} finally {
  if (codexBack(run)) console.log('the refreshed Codex login was copied back.');
  if (!flags.keep) fs.rmSync(run.tmp, { recursive: true, force: true });
}
process.exitCode = controlFailed ? 1 : 0;
