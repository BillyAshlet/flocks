import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleDirections } from './neighbor-figure.js';

const params = {
  separationRadius: 0.14,
  alignmentRadius: 0.33,
  cohesionRadius: 0.63,
  separationForm: 'inverse',
  cohesionForm: 'inverse',
};
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('a closer neighbor turns separation toward itself but the direction stays unit length', () => {
  const near = { x: 0.03, y: 0, heading: 0 };
  const far = { x: 0, y: 0.12, heading: 0 };
  const { separation, shares } = ruleDirections([near, far], params);
  assert.ok(close(Math.hypot(...separation), 1));
  assert.ok(separation[0] < -0.9, 'mostly away from the near fish');
  assert.ok(shares[0].separation > shares[1].separation);
  assert.ok(close(shares[0].separation + shares[1].separation, 1));

  // Halving every distance doubles each 1/d but leaves the direction alone.
  const half = ruleDirections(
    [near, far].map((fish) => ({ ...fish, x: fish.x / 2, y: fish.y / 2 })),
    params
  ).separation;
  assert.ok(close(half[0], separation[0]) && close(half[1], separation[1]));
});

test('a neighbor outside a radius takes no share of that rule', () => {
  const outside = { x: 0.5, y: 0, heading: 0 };
  const result = ruleDirections([outside], params);
  assert.equal(result.separation, null);
  assert.equal(result.alignment, null);
  assert.equal(result.shares[0].cohesion, 1);
  assert.ok(close(result.cohesion[0], 1));
  assert.ok(close(result.cohesionCenter[0], 0.5) && close(result.cohesionCenter[1], 0));
});

test('alignment is the average heading of the neighbors in range', () => {
  const result = ruleDirections(
    [
      { x: 0.2, y: 0, heading: 0 },
      { x: -0.2, y: 0, heading: Math.PI / 2 },
    ],
    params
  );
  assert.ok(close(result.alignment[0], Math.SQRT1_2));
  assert.ok(close(result.alignment[1], Math.SQRT1_2));
  assert.ok(close(result.shares[0].alignment, 0.5));
});

test('linear separation and plain cohesion use the other forms', () => {
  const fish = [
    { x: 0.07, y: 0, heading: 0 },
    { x: 0, y: 0.5, heading: 0 },
  ];
  const result = ruleDirections(fish, { ...params, separationForm: 'linear', cohesionForm: 'plain' });
  assert.ok(close(result.shares[0].separation, 1));
  assert.ok(close(result.shares[0].cohesion, 0.5), 'plain cohesion counts every neighbor the same');
});
