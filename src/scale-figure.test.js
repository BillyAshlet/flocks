import test from 'node:test';
import assert from 'node:assert/strict';
import { arcPath, panelScales, speciesScale } from './scale-figure.js';
import { tierConfig } from './tiers.js';

const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) < tolerance;

test('tier 2: every species turns on the same circle in body lengths', () => {
  const config = tierConfig(2);
  const rows = config.schools.map((school) => speciesScale(config, school));
  assert.ok(rows.length >= 2);
  const [first, ...rest] = rows;
  for (const row of rest) {
    assert.equal(row.turnAtFloor, false);
    assert.ok(near(row.turnRadiusLengths, first.turnRadiusLengths));
    // In meters the circle grows with length.
    assert.ok(near(row.turnRadius / first.turnRadius, row.length / first.length));
  }
});

test('speciesScale: radius is cruise speed over turn rate', () => {
  const config = tierConfig(2);
  const row = speciesScale(config, config.schools[0]);
  assert.ok(near(row.turnRadius, row.cruise / row.turnRate));
  assert.ok(near(row.lengthsPerSecond, row.cruise / row.length));
});

test('speciesScale: past the turning floor the circle falls behind the body', () => {
  const config = tierConfig(2);
  const big = { ...config.schools[0], size: 4 };
  const small = speciesScale(config, config.schools[0]);
  const row = speciesScale(config, big);
  assert.equal(row.turnAtFloor, true);
  assert.ok(row.turnRadiusLengths < small.turnRadiusLengths);
});

test('panelScales: one shared scale in meters, own length in body lengths', () => {
  const rows = [
    { turnRadius: 0.1, length: 0.05 },
    { turnRadius: 0.2, length: 0.1 },
  ];
  const meters = panelScales(rows, 'meters', 60);
  assert.equal(meters[0], meters[1]);
  assert.ok(near((0.2 + 0.1) * meters[1], 60));
  const lengths = panelScales(rows, 'lengths', 60);
  assert.ok(near(rows[0].length * lengths[0], rows[1].length * lengths[1]));
});

test('arcPath: a quarter turn upward from the bottom', () => {
  assert.equal(arcPath(0, 0, 1, Math.PI / 2, 0), 'M 0.00 1.00 A 1.00 1.00 0 0 0 1.00 0.00');
});
