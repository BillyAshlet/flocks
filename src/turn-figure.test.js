import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, tierConfig, tierPanelScope } from './tiers.js';
import { turningCircles } from './turn-figure.js';

test('turning circles use the speed and turning that size leaves each species', () => {
  const circles = turningCircles(tierConfig(2));
  const gold = circles.find((circle) => circle.name === 'Gold');
  const red = circles.find((circle) => circle.name === 'Red');
  assert.ok(Math.abs(gold.radius - 0.23 / 2.8) < 1e-9);
  assert.ok(Math.abs(gold.topRadius - 0.46 / 2.8) < 1e-9);
  assert.ok(Math.abs(red.radius - red.cruise / red.turn) < 1e-9);
  assert.ok(red.radius > gold.radius, 'the larger body needs the wider circle');
  assert.equal(circles[0].name, 'Red', 'largest circle is listed first');
});

test('a fish that cannot turn has no finite circle', () => {
  const config = tierConfig(2);
  config.schools[0].turnSpeed = 0;
  assert.ok(turningCircles(config).some((circle) => circle.radius === Infinity));
});

test('only tier 2 shows the figure', () => {
  const shown = TIERS.filter(({ number }) => tierPanelScope(number).showTurnFigure);
  assert.deepEqual(shown.map(({ number }) => number), [2]);
});
