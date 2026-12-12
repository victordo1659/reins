// W35 S1: the bundled `skills-media` mod ships two skills the loader finds through its `@mod/skills` path (spec D9).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { findSkills, readSkill } from '../src/skills.js';
import { loadMods } from '../src/mods/loader.js';
import { skillSourcesOf } from '../src/mods/actions.js';

const bundledDir = fileURLToPath(new URL('../src/mods/', import.meta.url));
let tmp = '';
afterEach(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); tmp = ''; });

async function setup() {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skmedia-'));
  const home = path.join(tmp, 'home'), cwd = path.join(tmp, 'proj'), userDir = path.join(tmp, 'mods');
  for (const d of [home, cwd, userDir]) fs.mkdirSync(d, { recursive: true });
  const loaded = await loadMods({ bundledDir, userDir, home, disabled: new Set(), trusted: () => false, env: {} });
  return { mods: loaded.mods, dispose: loaded.dispose, home, cwd, sources: skillSourcesOf(loaded) };
}

describe('skills-media', () => {
  it('loads clean and lists ffmpeg and subtitles from itself', async () => {
    const { mods, dispose, home, cwd, sources } = await setup();
    try {
      expect(mods.find((m) => m.id === 'skills-media')).toMatchObject({ kind: 'skill-source', problems: [] });
      const own = findSkills({ home, cwd, sources }).filter((s) => s.source === 'skills-media');
      expect(own.map((s) => s.name).sort()).toEqual(['ffmpeg', 'subtitles']);
      for (const s of own) {
        expect(s.read).toBe(true);
        expect(s.problem).toBeUndefined();
        expect(s.description.length).toBeGreaterThan(10);
        expect(s.triggers?.length).toBeGreaterThan(0);
      }
    } finally { dispose(); }
  });

  it('reins_load gives the body', async () => {
    const { dispose, home, cwd, sources } = await setup();
    try {
      const s = findSkills({ home, cwd, sources }).find((k) => k.name === 'ffmpeg')!;
      const got = await readSkill(s);
      expect(got.error).toBeUndefined();
      expect(got.text).toContain('[skill ffmpeg begins]');
      expect(got.text).toContain('ffmpeg -version');
      expect(got.text).toContain('Burn in subtitles');
    } finally { dispose(); }
  });

  it('a skill of the user named ffmpeg shadows it', async () => {
    const { dispose, home, cwd, sources } = await setup();
    try {
      const mine = path.join(home, 'skills', 'ffmpeg');
      fs.mkdirSync(mine, { recursive: true });
      fs.writeFileSync(path.join(mine, 'SKILL.md'), '---\nname: ffmpeg\ndescription: my own\n---\nmine\n');
      const all = findSkills({ home, cwd, sources }).filter((s) => s.name === 'ffmpeg');
      expect(all.find((s) => s.source === 'home')?.shadowedBy).toBeUndefined();
      expect(all.find((s) => s.source === 'skills-media')?.shadowedBy).toBe('home');
    } finally { dispose(); }
  });
});
