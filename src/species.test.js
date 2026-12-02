import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultConfig } from './experiment-config.js';
import { RADIUS_FIELDS, addedSpecies, speciesFromSize, suggestedCount } from './species.js';

const TANK = { width: 6, height: 3.6, depth: 2.4 };

test('Damuth: 400 Gold in the tier 5 tank, fewer of bigger fish, more in a bigger tank', () => {
  assert.equal(suggestedCount(1, TANK), 400);
  assert.equal(suggestedCount(1.5, TANK), 161);
  assert.equal(suggestedCount(2.25, TANK), 65);
  assert.equal(suggestedCount(1, { ...TANK, width: 12 }), 800);
});

test('a species from size scales every radius by length and keeps Gold’s proportions', () => {
  const gold = createDefaultConfig().schools.find((school) => school.id === 'gold');
  const red = speciesFromSize(gold, 2.25 * gold.size, { id: 'red', name: 'Red', color: '#f00', count: 64 });
  for (const field of RADIUS_FIELDS) {
    if (!Number.isFinite(gold[field])) continue;
    assert.ok(Math.abs(red[field] - gold[field] * 2.25) < 1e-3, field);
  }
  assert.equal(red.alignmentWeight, gold.alignmentWeight);
  assert.equal(red.panicFov, gold.panicFov);
  assert.equal(red.maxSpeed, gold.maxSpeed);
  assert.equal(red.count, 64);
  assert.equal(red.size, 2.25 * gold.size);
});

test('an added species is new, bigger than the rest, and counted by Damuth', () => {
  const schools = createDefaultConfig().schools;
  const added = addedSpecies(schools, TANK);
  assert.ok(!schools.some((school) => school.id === added.id));
  assert.ok(added.size > Math.max(...schools.map((school) => school.size)));
  assert.equal(added.count, suggestedCount(added.size, TANK));
});

test('the food web follows from sizes and the k to KMax window', async () => {
  const { foodWeb } = await import('./species-figure.js');
  const schools = [
    { id: 'a', size: 1 },
    { id: 'b', size: 1.5 },
    { id: 'c', size: 2.25 },
  ];
  const links = foodWeb(schools, { k: 1.35, KMax: 2.5, hysteresis: 0.05 });
  assert.deepEqual(
    links.map(({ hunter, prey }) => `${schools[hunter].id}>${schools[prey].id}`).sort(),
    ['b>a', 'c>a', 'c>b']
  );
  // An upper edge below 2.25 turns the web into a chain.
  const chain = foodWeb(schools, { k: 1.35, KMax: 2, hysteresis: 0.05 });
  assert.deepEqual(chain.map(({ hunter, prey }) => `${schools[hunter].id}>${schools[prey].id}`).sort(), ['b>a', 'c>b']);
});
