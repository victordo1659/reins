import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const run = (...args) => spawnSync(process.execPath, [new URL('./todo.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ...args], { encoding: 'utf8' });

test('list prints one line per item', () => {
  const r = run('list');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '1 [ ] buy milk\n2 [x] call mum\n');
});

test('list --json prints the items as a JSON array', () => {
  const r = run('list', '--json');
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), [{ id: 1, title: 'buy milk', done: false }, { id: 2, title: 'call mum', done: true }]);
});

test('an unknown command fails', () => assert.equal(run('nope').status, 1));
