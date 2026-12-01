import test from 'node:test';
import assert from 'node:assert/strict';
import { panicRiseWeights } from './experiment-simulation.js';
import { calmState, panicWaveStep, settlePanic, startingSchool } from './panic-wave-figure.js';

const DT = 1 / 60;
const params = (overrides = {}) => ({
  threatRadius: 0.32,
  sensingBoost: 0,
  gain: 2,
  reach: 1,
  fov: 360,
  fade: 0.75,
  dt: DT,
  weights: panicRiseWeights(7 / 60, DT),
  ...overrides,
});

test('the starting school is a loose group of a dozen or more fish', () => {
  const school = startingSchool();
  assert.ok(school.length >= 12 && school.length <= 40, `${school.length} fish`);
  assert.deepEqual(startingSchool(), school);
});

test('settled, panic falls by distance over reach at every hop', () => {
  // A line of fish facing +x; the hunter sits on the first.
  const fish = [0, 0.25, 0.5].map((x) => ({ x, y: 0, heading: 0 }));
  const result = settlePanic(fish, { x: 0, y: 0 }, params());
  assert.ok(result.panic[0] > 0.999);
  assert.ok(Math.abs(result.panic[1] - 0.75) < 1e-3, `${result.panic[1]}`);
  assert.ok(Math.abs(result.panic[2] - 0.5) < 1e-3, `${result.panic[2]}`);
  assert.equal(result.source[0], -2);
  assert.equal(result.source[1], 0);
  // On a straight line the far fish gets the same 0.5 straight from the first
  // as through the second: the budget does not care how many hops it takes.
  assert.ok([0, 1].includes(result.source[2]));
});

test('a fish facing away from a scared neighbor gets nothing from it', () => {
  // The second fish is ahead of the first and faces further ahead, so the
  // scared one is straight behind it, in its blind cone.
  const fish = [
    { x: 0, y: 0, heading: 0 },
    { x: 0.25, y: 0, heading: 0 },
  ];
  const hunter = { x: -0.02, y: 0 };
  assert.ok(settlePanic(fish, hunter, params({ fov: 360, threatRadius: 0.05 })).panic[1] > 0.5);
  assert.equal(settlePanic(fish, hunter, params({ fov: 200, threatRadius: 0.05 })).panic[1], 0);
});

test('panic rises through the triangular filter and fades slowly, as in the engine', () => {
  const fish = [{ x: 0, y: 0, heading: 0 }];
  const p = params();
  const state = calmState(1, p.weights);
  const rise = [];
  for (let step = 0; step < 8; step += 1) rise.push(panicWaveStep(fish, { x: 0, y: 0 }, p, state).panic[0]);
  assert.ok(Math.abs(rise[0] - 1 / 16) < 1e-6);
  assert.ok(rise[6] > 0.999);
  const after = panicWaveStep(fish, null, p, state).panic[0];
  assert.ok(Math.abs(after - Math.exp(-DT / 0.75)) < 1e-6);
});
