// W31 T2: a skill folder that holds playbook.reins.md is also a playbook: the Playbooks page and the / popup list it once, the editor reads it, and
// only a home skill that is a real folder is saved. A real server on the fake provider.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetSkills } from '../src/skills.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';

afterEach(cleanup);
vi.setConfig({ testTimeout: 90_000 });

const GOOD = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n';
const NEW = GOOD.replace('do it', 'do it better');
const folder = (root: string, name: string, extra: Record<string, string> = {}) => {
  const d = path.join(root, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: Make the report from a file\n---\nBody of ${name}.\n`);
  for (const [f, t] of Object.entries(extra)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); }
  return d;
};
const home = (w: LoopWorld, name: string, extra: Record<string, string> = { 'playbook.reins.md': GOOD }) => folder(path.join(w.dir, 'skills'), name, extra);
const project = (w: LoopWorld, name: string) => folder(path.join(w.cwd, '.agents', 'skills'), name, { 'playbook.reins.md': GOOD });
type Listed = Array<{ path: string; name: string; scope: string; skill?: true }>;
const list = async (w: LoopWorld) => (await w.api('GET', `/api/workflows?cwd=${encodeURIComponent(w.cwd)}`)).json.workflows as Listed;
const palette = async (w: LoopWorld) => (await w.api('GET', `/api/palette?cwd=${encodeURIComponent(w.cwd)}`)).json as { items: Array<{ name: string; category: string; call?: { body?: unknown } }> };
const names = (p: Awaited<ReturnType<typeof palette>>, cat: string) => p.items.filter((i) => i.category === cat).map((i) => i.name);
const put = (w: LoopWorld, id: string, file: string, text: string, extra: object = {}) => w.api('PUT', `/api/sessions/${id}/workflow`, { body: { path: file, text, ...extra } });

describe('the Playbooks page lists a skill folder playbook', () => {
  it('/api/workflows lists it with skill: true, user for a home skill and project for a project skill', async () => {
    const w = await bootLoop();
    const file = path.join(home(w, 'csv-report'), 'playbook.reins.md');
    const mine = path.join(project(w, 'ship-notes'), 'playbook.reins.md');
    const got = await list(w);
    expect(got.find((x) => x.name === 'csv-report')).toMatchObject({ path: file, scope: 'user', skill: true });
    expect(got.find((x) => x.name === 'ship-notes')).toMatchObject({ path: mine, scope: 'project', skill: true });
  });

  it('the / popup has one entry, under Playbooks, not under Skills', async () => {
    const w = await bootLoop();
    home(w, 'csv-report');
    folder(path.join(w.dir, 'skills'), 'plain-one');
    const p = await palette(w);
    expect(names(p, 'Playbooks').filter((n) => n === 'csv-report')).toEqual(['csv-report']);
    expect(names(p, 'Skills').filter((n) => !['ffmpeg', 'subtitles'].includes(n))).toEqual(['plain-one']); // the two bundled media skills are also listed
    expect(p.items.find((i) => i.name === 'csv-report')?.call?.body).toEqual({ path: path.join(w.dir, 'skills', 'csv-report', 'playbook.reins.md') });
  });

  it('a workflow or a template of the same name hides it: one item, as a skill', async () => {
    const w = await bootLoop();
    home(w, 'twice');
    fs.mkdirSync(path.join(w.dir, 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(w.dir, 'workflows', 'twice.reins.md'), GOOD);
    home(w, 'template-explain');
    const got = await list(w);
    expect(got.filter((x) => x.name === 'twice').map((x) => x.skill)).toEqual([undefined]);
    expect(got.some((x) => x.name === 'template-explain')).toBe(false);
    const p = await palette(w);
    expect(names(p, 'Playbooks').filter((n) => n === 'twice' || n === 'template-explain')).toEqual(['twice', 'template-explain']);
    expect(p.items.filter((i) => i.name === 'twice')).toHaveLength(1);   // the palette itself drops a skill whose name a playbook holds
  });

  it('GET reads it and POST preview reads it', async () => {
    const w = await bootLoop();
    const file = path.join(home(w, 'csv-report'), 'playbook.reins.md');
    const id = await w.session();
    const r = await w.api('GET', `/api/sessions/${id}/workflow?path=${encodeURIComponent(file)}`);
    expect(r.status).toBe(200);
    expect(r.json.text).toBe(GOOD);
    const v = await w.api('POST', `/api/sessions/${id}/preview`, { body: { path: file, text: NEW } });
    expect(v.status).toBe(200);
    const other = await w.api('GET', `/api/sessions/${id}/workflow?path=${encodeURIComponent(path.join(w.dir, 'skills', 'csv-report', 'SKILL.md'))}`);
    expect(other.status).toBe(400);
  });

  it('PUT writes a home skill playbook; create: true is refused', async () => {
    const w = await bootLoop();
    const file = path.join(home(w, 'csv-report'), 'playbook.reins.md');
    const id = await w.session();
    expect((await put(w, id, file, NEW)).status).toBe(200);
    expect(fs.readFileSync(file, 'utf8')).toBe(NEW);
    const again = await put(w, id, file, GOOD, { create: true });
    expect(again.status).toBe(400);
    expect(fs.readFileSync(file, 'utf8')).toBe(NEW);
  });

  it('PUT on a linked home skill or a project skill is refused and writes nothing', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const away = folder(path.join(w.dir, '..', `away-${path.basename(w.dir)}`), 'linked', { 'playbook.reins.md': GOOD });
    fs.mkdirSync(path.join(w.dir, 'skills'), { recursive: true });
    fs.symlinkSync(away, path.join(w.dir, 'skills', 'linked'), 'junction');
    const proj = path.join(project(w, 'ship-notes'), 'playbook.reins.md');
    forgetSkills();   // the folders were made after the chat opened; the skill list may be a second old
    for (const file of [path.join(w.dir, 'skills', 'linked', 'playbook.reins.md'), proj]) {
      const r = await put(w, id, file, NEW);
      expect(r.status).toBe(400);
      expect(r.json.error).toBe('This playbook is in a skill folder Reins does not write; edit the file itself.');
    }
    expect(fs.readFileSync(path.join(away, 'playbook.reins.md'), 'utf8')).toBe(GOOD);
    expect(fs.readFileSync(proj, 'utf8')).toBe(GOOD);
    fs.rmSync(path.dirname(away), { recursive: true, force: true });
  });

  it('a skill with a bad playbook.reins.md is listed with an error', async () => {
    const w = await bootLoop();
    home(w, 'broken-one', { 'playbook.reins.md': '---\nreins: 1\nname: t\n---\n\n## frobnicate\n> x\n' });
    const got = (await w.api('GET', `/api/workflows?cwd=${encodeURIComponent(w.cwd)}`)).json.workflows as Array<{ name: string; diagnostics: Array<{ severity: string }> }>;
    expect(got.find((x) => x.name === 'broken-one')!.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });
});
