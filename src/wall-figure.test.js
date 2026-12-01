import test from 'node:test';
import assert from 'node:assert/strict';
import { rayToWalls, wallAvoidance } from './wall-figure.js';

const walls = { maxX: 0.2, maxY: 0.165, minX: -10, minY: -10 };

test('a ray meets the nearest wall along it', () => {
  assert.ok(Math.abs(rayToWalls(0, 0, 1, 0, walls) - 0.2) < 1e-12);
  assert.equal(rayToWalls(0, 0, -1, 0, { ...walls, minX: -Infinity }), Infinity);
});

test('a clear ray ahead does nothing', () => {
  const r = wallAvoidance({ x: 0, y: 0, heading: Math.PI }, walls, { lookAhead: 0.23, angleStep: 18 });
  assert.equal(r.hit, Infinity);
  assert.equal(r.tries.length, 0);
  assert.equal(r.escape, null);
});

test('tries go left then right, one step further each time, until one is clear', () => {
  const fish = { x: 0.03, y: 0, heading: 0.3 };
  const r = wallAvoidance(fish, walls, { lookAhead: 0.23, angleStep: 18 });
  const step = (18 * Math.PI) / 180;
  assert.ok(r.hit < 0.23);
  assert.ok(Math.abs(r.urgency - (1 - r.hit / 0.23)) < 1e-12);
  assert.ok(Math.abs(r.tries[0].angle - (0.3 + step)) < 1e-12);
  assert.ok(Math.abs(r.tries[1].angle - (0.3 - step)) < 1e-12);
  assert.equal(r.tries.at(-1).clear, true);
  assert.ok(r.tries.slice(0, -1).every((t) => !t.clear));
  assert.equal(r.escape, r.tries.at(-1).angle);
});
