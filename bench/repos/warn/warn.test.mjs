import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { render } from './src/main.mjs';

test('render wraps the name', () => assert.equal(render('a'), '<a>'));

test('the build prints no warning', () => {
  const r = spawnSync(process.execPath, ['build.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout + r.stderr, /warning/i);
});
