import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blindWedgePath,
  combineRuleVectors,
  fitViewScale,
  fovFromEdgeAngle,
  inFieldOfView,
  nearestNeighbors,
  niceScaleLength,
  ruleDirections,
} from './neighbor-figure.js';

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

test('two active rules form a parallelogram and three form a head-to-tail chain', () => {
  assert.deepEqual(combineRuleVectors([{ rule: 'separation', vector: [3, 4] }]), {
    sum: null,
    guides: [],
  });

  const pair = combineRuleVectors([
    { rule: 'separation', vector: [3, 0] },
    { rule: 'alignment', vector: [0, 4] },
  ]);
  assert.deepEqual(pair.sum, [3, 4]);
  assert.deepEqual(pair.guides, [
    { rule: 'alignment', from: [3, 0], to: [3, 4] },
    { rule: 'separation', from: [0, 4], to: [3, 4] },
  ]);

  const triple = combineRuleVectors([
    { rule: 'separation', vector: [3, 0] },
    { rule: 'alignment', vector: [0, 4] },
    { rule: 'cohesion', vector: [-1, 2] },
  ]);
  assert.deepEqual(triple.sum, [2, 6]);
  assert.deepEqual(triple.guides, [
    { rule: 'alignment', from: [3, 0], to: [3, 4] },
    { rule: 'cohesion', from: [3, 4], to: [2, 6] },
  ]);
});

test('view scale holds inside the frame and zooms out once a radius passes the edge', () => {
  const base = 600;
  const maxPx = 132;
  // Radius fits inside maxPx: keep base scale so the circle itself grows/shrinks.
  assert.equal(fitViewScale(base, 0.14, maxPx), base);
  assert.equal(fitViewScale(base, 0.22, maxPx), base);
  // Radius exceeds maxPx: zoom out so the circle stays at maxPx.
  const zoomed = fitViewScale(base, 0.8, maxPx);
  assert.ok(close(zoomed * 0.8, maxPx));
  assert.ok(zoomed < base);
});

test('each rule reads only neighbors inside its own field of view', () => {
  // The fish faces +x. Reynolds' cones: separation 270, alignment 91,
  // cohesion 197. A fish 60 degrees off the heading is outside alignment's
  // 45.5-degree half cone but inside the other two.
  const side = { x: 0.05 * Math.cos(Math.PI / 3), y: 0.05 * Math.sin(Math.PI / 3), heading: 1 };
  const ahead = { x: 0.05, y: 0.0, heading: 0 };
  const cones = { separationFov: 270, alignmentFov: 91, cohesionFov: 197 };
  const result = ruleDirections([side, ahead], { ...params, ...cones });
  assert.deepEqual(result.blind[0], { separation: false, alignment: true, cohesion: false });
  assert.equal(result.shares[0].alignment, 0);
  assert.ok(result.shares[0].cohesion > 0);
  assert.ok(result.shares[0].separation > 0);
  assert.ok(close(result.alignment[0], 1), 'alignment follows the fish ahead alone');

  // Straight behind: blind to all three cones, so no rule reads it.
  const behind = { x: -0.05, y: 0, heading: 1 };
  const back = ruleDirections([behind], { ...params, ...cones });
  assert.deepEqual(back.blind[0], { separation: true, alignment: true, cohesion: true });
  assert.equal(back.separation, null);

  // Missing cones see all round.
  const allAround = ruleDirections([behind], params);
  assert.deepEqual(allAround.blind[0], { separation: false, alignment: false, cohesion: false });
});

test('the field-of-view test matches the engine: cosine to the neighbor against cos(fov/2)', () => {
  assert.equal(inFieldOfView(-1, 0, 360), true);
  assert.equal(inFieldOfView(-1, 0, 200), false);
  // 100 degrees off the heading is just inside a 200 degree view.
  const angle = (99 * Math.PI) / 180;
  assert.equal(inFieldOfView(Math.cos(angle), Math.sin(angle), 200), true);
  const outside = (101 * Math.PI) / 180;
  assert.equal(inFieldOfView(Math.cos(outside), Math.sin(outside), 200), false);
});

test('the blind wedge is empty with a full view and opens behind the fish otherwise', () => {
  assert.equal(blindWedgePath(360, 100), '');
  const path = blindWedgePath(200, 100, 150, 150);
  assert.match(path, /^M 150 150 L /);
  // Both edges end left of the fish, where the blind cone is.
  const xs = [...path.matchAll(/([\d.]+) ([\d.]+)/g)].slice(1).map((m) => Number(m[1]));
  assert.ok(xs.every((x) => x <= 150));
});

test('the scale bar picks a 1-2-5 length at least 40 px long', () => {
  assert.equal(niceScaleLength(400), 0.1);
  assert.equal(niceScaleLength(1000), 0.05);
  assert.ok(niceScaleLength(185) * 185 >= 40);
});

test('dragging the blind cone edge sets the field of view from its angle', () => {
  // An edge 100 degrees off the heading means a 200 degree view.
  assert.equal(fovFromEdgeAngle((100 * Math.PI) / 180), 200);
  // Above or below the heading gives the same view: the cone is symmetric.
  assert.equal(fovFromEdgeAngle((-100 * Math.PI) / 180), 200);
  // Near straight behind snaps to a full circle, so the cone can be closed.
  assert.equal(fovFromEdgeAngle((179 * Math.PI) / 180), 360);
  // Never narrower than the panel allows.
  assert.equal(fovFromEdgeAngle(0.05), 30);
});

test('the rules read only the nearest neighborLimit fish, one behind ranked farther', () => {
  // 0.10 ahead, 0.09 behind (ranks as 0.127), 0.15 ahead: the nearest two
  // are the first two, and the third is read by no rule.
  const fish = [
    { x: 0.1, y: 0, heading: 0 },
    { x: -0.09, y: 0, heading: 0 },
    { x: 0.15, y: 0, heading: 0 },
  ];
  assert.deepEqual(nearestNeighbors(fish, 2, 1), [true, true, false]);
  assert.deepEqual(nearestNeighbors(fish, 0, 1), [true, true, true]);
  const r = ruleDirections(fish, { ...params, cohesionRadius: 0.63, neighborLimit: 2 });
  assert.equal(r.shares[2].cohesion, 0);
  assert.ok(r.shares[0].cohesion > 0);
});

