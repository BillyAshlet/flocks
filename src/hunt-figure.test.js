import test from 'node:test';
import assert from 'node:assert/strict';
import { hunterAndPrey, huntSnapshot, withinTieBand } from './hunt-figure.js';
import { tierConfig } from './tiers.js';

const base = {
  senseRadius: 2,
  lockRadius: 0.35,
  huntFov: 360,
  tieTolerance: 0.1,
  lookAhead: 1.3,
  hunterTopSpeed: 0.46,
  captureReach: 0.07,
};
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('the nearest prey in the lock radius is the target', () => {
  const prey = [
    { x: 0.3, y: 0, heading: 0, speed: 0.2 },
    { x: 0.1, y: 0.05, heading: 0, speed: 0.2 },
    { x: 1, y: 0, heading: 0, speed: 0.2 },
  ];
  const r = huntSnapshot(prey, base);
  assert.equal(r.state, 'locked');
  assert.equal(r.target, 1);
  assert.deepEqual(r.inLock, [true, true, false]);
  assert.deepEqual(r.sensed, [true, true, true]);
});

test('two prey within the tie band go to the one more ahead', () => {
  // 0.20 and 0.21 are within 10% of each other; the farther one is dead ahead.
  const prey = [
    { x: 0, y: 0.2, heading: 0, speed: 0.2 },
    { x: 0.21, y: 0, heading: 0, speed: 0.2 },
  ];
  assert.equal(huntSnapshot(prey, base).target, 1);
  assert.equal(withinTieBand(0.2, 0.21, 0.1), true);
});

test('with nothing in the lock radius the hunter scans toward the plain center', () => {
  const prey = [
    { x: 1, y: 0.5, heading: 0, speed: 0.2 },
    { x: 1, y: -0.5, heading: 0, speed: 0.2 },
  ];
  const r = huntSnapshot(prey, base);
  assert.equal(r.state, 'scan');
  assert.deepEqual(r.centroid, [1, 0]);
  assert.ok(close(r.pursuitDir[0], 1));
});

test('the lunge aims ahead of the target by min(lead time, d / hunter top speed)', () => {
  // d = 0.23, d / 0.46 = 0.5 s < 1.3 s, so the lead is 0.5 s.
  const prey = [{ x: 0.23, y: 0, heading: Math.PI / 2, speed: 0.2 }];
  const r = huntSnapshot(prey, base);
  assert.ok(close(r.lead, 0.5));
  assert.ok(close(r.leadPoint[0], 0.23));
  assert.ok(close(r.leadPoint[1], 0.1));
});

test('prey in the hunting blind cone is neither sensed nor locked', () => {
  const prey = [{ x: -0.2, y: 0, heading: 0, speed: 0.2 }];
  const r = huntSnapshot(prey, { ...base, huntFov: 200 });
  assert.deepEqual(r.seen, [false]);
  assert.equal(r.state, null);
});

test('tier 3: Red hunts Gold', () => {
  const config = tierConfig(3);
  const pair = hunterAndPrey(config);
  assert.equal(config.schools[pair.hunterIndex].id, 'red');
  assert.equal(config.schools[pair.preyIndex].id, 'gold');
});
