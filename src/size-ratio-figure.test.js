import test from 'node:test';
import assert from 'node:assert/strict';
import { ratioToX, sizePairs, xToRatio } from './size-ratio-figure.js';

test('the ratio axis is logarithmic and round-trips', () => {
  // 2 is halfway between 1 and 4 on a log axis.
  assert.ok(Math.abs(ratioToX(2) - (ratioToX(1) + ratioToX(4)) / 2) < 1e-9);
  for (const ratio of [1.2, 2.25, 3.7]) assert.ok(Math.abs(xToRatio(ratioToX(ratio)) - ratio) < 1e-9);
});

test('each pair of different sizes appears once, larger first', () => {
  const pairs = sizePairs([
    { name: 'Gold', size: 1 },
    { name: 'Red', size: 2.25 },
    { name: 'Twin', size: 1 },
  ]);
  assert.deepEqual(pairs.map((p) => `${p.big.name}/${p.small.name}`), ['Red/Gold', 'Red/Twin']);
  assert.equal(pairs[0].ratio, 2.25);
});
