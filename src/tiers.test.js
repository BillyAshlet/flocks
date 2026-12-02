import test from 'node:test';
import assert from 'node:assert/strict';
import { createParameterRegistry } from './experiment-config.js';
import { TIERS, tierConfig, tierPanelScope } from './tiers.js';
import { parameterCategory } from './parameter-categories.js';

const KMAX = { path: 'relations.KMax' };

test('the prey size window (KMax) first appears with the third species, at tier 5', () => {
  for (const number of [1, 2, 3, 4]) {
    assert.equal(tierPanelScope(number).showGlobal(KMAX), false, `tier ${number}`);
  }
  assert.equal(tierPanelScope(5).showGlobal(KMAX), true);
  assert.equal(tierPanelScope(5).isNewGlobal(KMAX), true);
  assert.equal(tierPanelScope(6).showGlobal(KMAX), true);
  assert.equal(tierPanelScope(6).isNewGlobal(KMAX), false);
});

test('schools can be added and removed from tier 2 on', () => {
  assert.equal(tierPanelScope(1).allowSchoolEditing, false);
  for (const { number } of TIERS.filter((tier) => tier.number >= 2)) {
    assert.equal(tierPanelScope(number).allowSchoolEditing, true, `tier ${number}`);
  }
  assert.deepEqual(
    TIERS.map(({ number }) => tierPanelScope(number).isNewSchoolEditing),
    [false, true, false, false, false, false]
  );
});

test('tier 4 introduces only the core panic knobs; the finer ones wait for tier 6', () => {
  // Global knobs only; the panic radii are per species, and the vision cone
  // starts at tier 1.
  const core = [
    'relations.evadeWeight',
    // The panic wave's knobs. The pulse model's are hidden (tiers.js:
    // PULSE_ONLY).
    'relations.panicDirectGain',
    'relations.panicSensingBoost',
    'relations.panicRiseTime',
    'relations.panicFadeTime',
    'relations.panicSeparationBoost',
    'relations.panicSeparationPower',
    'relations.panicFollowWeight',
    'relations.panicSpeedBoost',
  ];
  // The rest of PANIC_FINE belongs to the pulse model and is hidden
  // everywhere (PULSE_ONLY).
  const fine = ['relations.evadeLateralWeight', 'relations.escapePredictionTime'];
  const scope = tierPanelScope(4);
  const introduced = createParameterRegistry(tierConfig(4))
    .filter((spec) => !spec.path.startsWith('schools.') && scope.isNewGlobal(spec))
    .map((spec) => spec.path)
    .sort();
  assert.deepEqual(introduced, [...core].sort());
  for (const number of [4, 5]) {
    for (const path of fine) {
      assert.equal(tierPanelScope(number).showGlobal({ path }), false, `tier ${number}: ${path}`);
    }
  }
  for (const path of fine) {
    assert.equal(tierPanelScope(6).isNewGlobal({ path }), true, `tier 6: ${path}`);
  }
});

// Research knobs only: display paths sit under Non-research settings and are
// not part of what a tier teaches.
function introducedResearch(number, pick) {
  const scope = tierPanelScope(number);
  return createParameterRegistry(tierConfig(number))
    .filter(
      (spec) =>
        !spec.path.startsWith('schools.') &&
        ['run', 'environment', 'fish'].includes(parameterCategory(spec)) &&
        pick(scope, spec)
    )
    .map((spec) => spec.path)
    .sort();
}

test('tier 5 introduces the food web; energy is off and hidden in tiers 5 and 6', () => {
  assert.deepEqual(
    introducedResearch(5, (scope, spec) => scope.isNewGlobal(spec)),
    ['relations.KMax']
  );
  for (const number of [5, 6]) {
    const scope = tierPanelScope(number);
    assert.equal(scope.showSchoolField('grazeRate'), false, `tier ${number}`);
    assert.equal(scope.showSchoolField('metabolismMultiplier'), false, `tier ${number}`);
    assert.equal(scope.showGlobal({ path: 'ecology.basalRate' }), false, `tier ${number}`);
    assert.equal(scope.showGlobal({ path: 'plankton.regrowSeconds' }), false, `tier ${number}`);
    assert.equal(tierConfig(number).ecology.enabled, false, `tier ${number}`);
  }
});

test('tiers 1 to 5 mark everything they add; tier 6 marks its core and folds the rest', () => {
  for (const number of [1, 2, 3, 4, 5]) {
    assert.deepEqual(
      introducedResearch(number, (scope, spec) => scope.isDetailGlobal(spec)),
      [],
      `tier ${number}`
    );
    assert.deepEqual(
      introducedResearch(number, (scope, spec) => scope.isNewCoreGlobal(spec)),
      introducedResearch(number, (scope, spec) => scope.isNewGlobal(spec)),
      `tier ${number}`
    );
  }
  const core = introducedResearch(6, (scope, spec) => scope.isNewCoreGlobal(spec));
  // Its core mechanisms (pulse panic's details, energy's adrenaline and
  // debt) are all hidden for now, so tier 6 marks nothing as core.
  assert.deepEqual(core, []);
  const scope = tierPanelScope(6);
  assert.equal(scope.isDetailGlobal({ path: 'relations.evadeLateralWeight' }), true);
  // The pulse panic model's knobs are hidden everywhere, tier 6 included.
  assert.equal(scope.showGlobal({ path: 'relations.holdTime' }), false);
  assert.equal(scope.isNewCoreSchoolField('podCount'), false);
});

test('body size is on the tier 1 panel but only costs speed and turning from tier 2', () => {
  assert.equal(tierPanelScope(1).showSchoolField('size'), true);
  assert.equal(tierConfig(1).traits.enabled, false);
  assert.equal(tierConfig(2).traits.enabled, true);
  assert.equal(tierPanelScope(2).isNewSchoolField('size'), false);
});

test('tier 6 obstacles follow a tank resized in tier 5: positions scale, stones stay on the floor', async () => {
  const { fitObstaclesToTank } = await import('./tiers.js');
  const config = tierConfig(6);
  const from = { ...config.tank };
  const before = structuredClone(config.obstacles);
  config.tank.width = from.width * 1.5;
  config.tank.height = from.height * 0.5;
  fitObstaclesToTank(config, from);
  assert.ok(Math.abs(config.obstacles.pillarA.x - before.pillarA.x * 1.5) < 1e-3);
  assert.equal(config.obstacles.pillarA.radius, before.pillarA.radius);
  assert.equal(config.obstacles.stone.y, -config.tank.height / 2 + config.obstacles.stone.height / 2);
  assert.ok(Math.abs(config.obstacles.ring.y - before.ring.y * 0.5) < 1e-3);
});
