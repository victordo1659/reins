// W42 T10: deleting a playbook file. The path checks are the read path's; a skill's playbook is refused.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { deleteWorkflow } from '../src/workflow-files.js';
import { tmpDir, cleanup } from './http-helpers.js';

afterAll(() => cleanup());

describe('deleteWorkflow', () => {
  const setup = () => {
    const cwd = tmpDir(), dir = tmpDir();
    const folder = path.join(cwd, '.reins', 'workflows');
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'build.reins.md');
    fs.writeFileSync(file, '# x\n');
    return { cwd, dir, file };
  };

  it('removes the file', () => {
    const { cwd, dir, file } = setup();
    expect(deleteWorkflow(cwd, dir, file, []).status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('a missing file is 404', () => {
    const { cwd, dir, file } = setup();
    fs.rmSync(file);
    expect(deleteWorkflow(cwd, dir, file, []).status).toBe(404);
  });

  it('refuses a path that leaves the playbooks folder', () => {
    const { cwd, dir, file } = setup();
    const outside = path.join(tmpDir(), 'x.reins.md');
    fs.writeFileSync(outside, '# y\n');
    expect(deleteWorkflow(cwd, dir, '../x.reins.md', []).status).toBe(400);
    expect(deleteWorkflow(cwd, dir, outside, []).status).toBe(400);
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('refuses a skill\'s playbook with 409 and keeps it', () => {
    const { cwd, dir } = setup();
    const skill = path.join(cwd, '.reins', 'skills', 'tidy', 'playbook.reins.md');
    fs.mkdirSync(path.dirname(skill), { recursive: true });
    fs.writeFileSync(skill, '# s\n');
    expect(deleteWorkflow(cwd, dir, skill, [skill]).status).toBe(409);
    expect(fs.existsSync(skill)).toBe(true);
  });
});
