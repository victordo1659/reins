import assert from 'node:assert/strict';
import test from 'node:test';
import { mean, sum } from './calc.mjs';

test('sum of an empty list is 0', () => assert.equal(sum([]), 0));
test('sum adds every item', () => assert.equal(sum([1, 2, 3, 4]), 10));
test('mean of a list', () => assert.equal(mean([2, 4, 6]), 4));
