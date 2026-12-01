import test from 'node:test';
import assert from 'node:assert/strict';
import { panicForces } from './panic-forces-figure.js';

const params = {
  separationRadius: 0.12,
  separationFov: 270,
  separationForm: 'inverse',
  neighborLimit: 7,
  separationWeight: 0.85,
  K: 4,
  n: 2,
  followWeight: 3,
  reach: 0.63,
  panicFov: 200,
  threatRadius: 0.32,
  sensingBoost: 0.3,
  evadeWeight: 6,
};

test('separation grows as 1 + K p^n with panic, in its usual direction', () => {
  const neighbors = [{ x: 0.05, y: 0, heading: 0, panic: 0 }];
  const calm = panicForces(neighbors, null, 0, params);
  const half = panicForces(neighbors, null, 0.5, params);
  const full = panicForces(neighbors, null, 1, params);
  assert.ok(Math.abs(calm.separation.length - 0.85) < 1e-9);
  assert.ok(Math.abs(half.separation.length - 0.85 * 2) < 1e-9);
  assert.ok(Math.abs(full.separation.length - 0.85 * 5) < 1e-9);
  assert.deepEqual(full.separation.dir, calm.separation.dir);
  assert.ok(full.separation.dir[0] < -0.99, 'pushed away from the neighbor ahead');
});

test('a fish follows only seen, more scared neighbors within their reach', () => {
  const neighbors = [
    { x: 0.1, y: 0.05, heading: Math.PI / 2, panic: 0.9 }, // ahead, more scared: followed
    { x: -0.1, y: 0, heading: 0, panic: 0.9 }, // straight behind: unseen with a 200° cone
    { x: 0.1, y: -0.05, heading: 0, panic: 0.2 }, // calmer than p 0.5
    { x: 0.55, y: 0, heading: 0, panic: 0.6 }, // more scared, but beyond 0.63 x 0.6
  ];
  const forces = panicForces(neighbors, null, 0.5, params);
  assert.deepEqual(forces.followed, ['followed', 'unseen', 'calmer', 'out of reach']);
  assert.ok(forces.follow.dir[1] > 0.99, 'turns to the followed fish’s heading');
  assert.ok(Math.abs(forces.follow.length - 3 * 0.4) < 1e-6);
  // Once this fish is as scared as its neighbors, it follows nobody.
  assert.equal(panicForces(neighbors, null, 0.95, params).follow, null);
});

test('a fish flees a hunter only inside its threat radius, which grows with panic', () => {
  const hunter = { x: -0.35, y: 0 };
  assert.equal(panicForces([], hunter, 0, params).flee, null);
  const scared = panicForces([], hunter, 1, params);
  assert.ok(scared.flee, 'inside 0.32 x 1.3');
  assert.ok(scared.flee.dir[0] > 0.99, 'away from the hunter');
  assert.ok(Math.abs(scared.flee.length - 6 * (1 - 0.35 / (0.32 * 1.3))) < 1e-9);
});
