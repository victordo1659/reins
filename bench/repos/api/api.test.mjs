import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchUser, greet, showUser } from './index.mjs';

test('fetchUser finds a user', () => assert.deepEqual(fetchUser(1), { id: 1, name: 'Ada' }));
test('showUser', () => assert.equal(showUser(2), 'user 2: Lin'));
test('greet', () => assert.equal(greet(9), 'hello stranger'));
