import test from 'node:test';
import { sceneClearance } from './distance-field.js';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDefaultConfig } from './experiment-config.js';
import { deriveExperiment, effectiveMaxSpeed, energyCapacityFor, relationForRatio } from './experiment-model.js';
import { ExperimentSimulation, panicRiseWeights } from './experiment-simulation.js';

function smallSimulation(mode = 'steady', seed = 1001, withScene = false) {
  const config = createDefaultConfig();
  config.runtime.mode = mode;
  config.runtime.project = mode === 'ecology' ? 'ecology' : 'aquarium';
  config.runtime.seed = seed;
  config.captureVfx.enabled = withScene;
  config.schools[0].count = 6;
  config.schools[1].count = 4;
  config.schools[2].count = 2;
  config.schools[0].targetNeighbors = 3;
  config.schools[1].targetNeighbors = 2;
  config.schools[2].targetNeighbors = 1;
  if (mode === 'ecology') config.traits.enabled = true;
  const neutralField = {
    clearance: () => 1,
  };
  return new ExperimentSimulation({
    scene: withScene ? new THREE.Scene() : null,
    config,
    distanceField: neutralField,
  });
}

function burstRadiusOf(simulation, index) {
  return simulation.derived.schools[simulation.schoolIds[index]].lockRadius;
}

// Long-range sensing is its own pass (_sensePrey), over the hash. Only the
// fish listed stay alive, so nobody else is sensed.
function senseOnly(simulation, living) {
  for (let i = 0; i < simulation.count; i += 1) simulation.alive[i] = living.includes(i) ? 1 : 0;
  simulation._clearAccumulators();
  simulation.hash.cellSize = simulation.derived.cellSize;
  simulation.hash.build(simulation.positions, simulation.alive, simulation.count);
  simulation._sensePrey();
}

function place(simulation, index, x, y = 0, z = 0) {
  simulation.positions[index * 3] = x;
  simulation.positions[index * 3 + 1] = y;
  simulation.positions[index * 3 + 2] = z;
}

test('headless simulation does not require a THREE.Scene adapter', () => {
  const simulation = smallSimulation();
  const school = simulation.metrics().population[0];
  // The engine draws nothing: meshes and effects belong to SchoolRenderer.
  assert.equal(simulation.mesh, undefined);
  assert.equal(simulation.captureVfx, undefined);
  assert.deepEqual(simulation.events, []);
  assert.equal(school.cohesionRadius, school.neighborRadius);
  // Classic boids proportions: alignment neighborhood is wider than separation.
  assert.ok(school.separationRadius < school.alignmentRadius);
  assert.ok(school.alignmentRadius < school.cohesionRadius);
  simulation._advance(1 / 60);
  assert.ok(simulation.elapsed > 0);
});

test('locomotion preview moves fish without advancing gameplay state', () => {
  const simulation = smallSimulation('steady', 7342);
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions[prey * 3] = 0;
  simulation.positions[prey * 3 + 1] = 0;
  simulation.positions[prey * 3 + 2] = 0;
  simulation.positions[predator * 3] = 0.001;
  simulation.positions[predator * 3 + 1] = 0;
  simulation.positions[predator * 3 + 2] = 0;
  simulation.energy[prey] = 0.0001;

  const before = {
    positions: Array.from(simulation.positions),
    energy: Array.from(simulation.energy),
    alive: Array.from(simulation.alive),
    deaths: structuredClone(simulation.deathCounts),
    planktonLevel: simulation.planktonLevel,
    planktonConsumed: simulation.planktonConsumed,
    captures: simulation.metricsState.captures,
  };

  simulation.setLocomotionPreview(true);
  for (let frame = 0; frame < 120; frame += 1) {
    simulation.step(1 / 60);
  }

  assert.ok(
    simulation.positions.some(
      (value, index) => Math.abs(value - before.positions[index]) > 1e-6
    )
  );
  assert.equal(simulation.elapsed, 0);
  assert.deepEqual(Array.from(simulation.energy), before.energy);
  assert.deepEqual(Array.from(simulation.alive), before.alive);
  assert.deepEqual(simulation.deathCounts, before.deaths);
  assert.equal(simulation.planktonLevel, before.planktonLevel);
  assert.equal(simulation.planktonConsumed, before.planktonConsumed);
  assert.equal(simulation.metricsState.captures, before.captures);
  assert.ok(simulation.panic.every((value) => value === 0));
  assert.ok(simulation.alarm.every((value) => value === 0));
  assert.ok(simulation.pursuitTargets.every((value) => value === -1));
  assert.ok(simulation.locomotionStates.every((value) => value === 0));

  const visiblePositions = Array.from(simulation.positions);
  const visibleVelocities = Array.from(simulation.velocities);
  simulation.beginGameplayFromPreview();
  assert.equal(simulation.locomotionPreview, false);
  assert.deepEqual(Array.from(simulation.positions), visiblePositions);
  assert.deepEqual(Array.from(simulation.velocities), visibleVelocities);
  assert.equal(simulation.elapsed, 0);
  simulation.step(1 / 60);
  assert.ok(simulation.elapsed > 0);
});

test('gameplay start canonicalizes relation hysteresis', () => {
  const simulation = smallSimulation('steady', 9917);
  const actorSchoolIndex = 1;
  const targetSchoolIndex = 0;
  const peerConfig = structuredClone(simulation.config);
  const target = peerConfig.schools[targetSchoolIndex];
  const actor = peerConfig.schools[actorSchoolIndex];
  actor.size =
    target.size *
    (peerConfig.relations.k - peerConfig.relations.hysteresis / 2);

  // The prior pursuit relation keeps the live preview inside hysteresis.
  simulation.setConfig(peerConfig, 'live');
  assert.equal(
    simulation.relationMatrix[actorSchoolIndex][targetSchoolIndex],
    'pursuit'
  );
  simulation.beginGameplayFromPreview();
  assert.equal(
    simulation.relationMatrix[actorSchoolIndex][targetSchoolIndex],
    'peer'
  );
});

test('configuration and runtime expose no replenishment mechanism', () => {
  const config = createDefaultConfig();
  const simulation = smallSimulation('steady');
  const metrics = simulation.metrics();
  assert.equal('respawn' in config, false);
  assert.equal('pendingRespawns' in simulation, false);
  assert.equal('respawned' in metrics, false);
  assert.equal('queuedRespawns' in metrics, false);
});

test('simulation exposes no removed cascade runtime surface', () => {
  const simulation = smallSimulation();
  const metrics = simulation.metrics();
  assert.equal('probe' in simulation, false);
  assert.equal('releaseHolding' in simulation, false);
  assert.equal('runBatch' in simulation, false);
  assert.equal('cascade' in metrics, false);
  assert.equal('released' in metrics, false);
});

test('direct threat is proximity-driven even when pursuit target selection loses', () => {
  const simulation = smallSimulation();
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions.fill(0);
  simulation.sameNeighbors[prey] = 5;
  simulation.targetAlignment[predator] = 2;
  simulation.targetDistance2[predator] = 0;
  simulation.pursuitTargets[predator] = -1;
  simulation._directedRelation(
    predator,
    prey,
    0.01,
    0,
    0,
    0.01,
    0.0001
  );
  assert.equal(simulation.pursuitTargets[predator], -1);
  assert.equal(simulation.threatCounts[prey], 1);
});

test('predation uses broad prey cohesion before the smaller burst layer', () => {
  const simulation = smallSimulation();
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  const radii = simulation.derived.schools[simulation.schoolIds[predator]];
  // Between the lock radius and the sense radius: sensed, not locked.
  const distance = (radii.lockRadius + radii.huntSenseRadius) / 2;
  simulation.positions.fill(0);
  simulation.positions[prey * 3] = distance;
  simulation.velocities[predator * 3] = 1;
  senseOnly(simulation, [predator, prey]);
  simulation._directedRelation(
    predator,
    prey,
    distance,
    0,
    0,
    distance,
    distance * distance
  );
  assert.equal(simulation.predationCounts[predator], 1);
  assert.equal(simulation.pursuitTargets[predator], -1);
});

test('predators outside local hunt radius remain ordinary boids', () => {
  const simulation = smallSimulation();
  simulation.config.locomotion.avoidanceWeight = 0;
  simulation.config.locomotion.wanderWeight = 0;
  // Keep school-sense from reaching across the staged gap; this test isolates
  // the local burst/pursuit layer, not the long-range school approach layer.
  for (const school of simulation.config.schools) {
    school.huntSenseRadius = school.cohesionRadius * 0.511;
  }
  simulation.config.relations.pursuitWeight = 0;
  simulation.config.relations.burstWeight = 0;
  for (const school of simulation.config.schools) {
    school.separationWeight = 0;
    school.alignmentWeight = 0;
    school.cohesionWeight = 0;
  }
  for (let index = 0; index < simulation.count; index += 1) {
    const schoolIndex = simulation.schoolIds[index];
    simulation.positions[index * 3] =
      schoolIndex === 0 ? 1 : schoolIndex === 1 ? -1 : 0;
    simulation.positions[index * 3 + 1] = 0;
    simulation.positions[index * 3 + 2] = 0;
    simulation.velocities[index * 3] = 0;
    simulation.velocities[index * 3 + 1] = 0;
    simulation.velocities[index * 3 + 2] =
      simulation.config.schools[schoolIndex].cruiseSpeed;
  }
  simulation._advance(1 / 60);
  const predator = simulation.schoolRanges[1].start;
  assert.ok(Math.abs(simulation.velocities[predator * 3]) < 1e-8);
  assert.equal(simulation.predationCounts[predator], 0);
  assert.equal(simulation.pursuitTargets[predator], -1);
  assert.equal(simulation.threatCounts[0], 0);
  assert.equal('schoolCenters' in simulation, false);
});

test('burst target prefers the nearest prey', () => {
  const simulation = smallSimulation();
  const forwardPrey = 0;
  const nearerSidePrey = 1;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions.fill(0);
  simulation.velocities.fill(0);
  simulation.velocities[predator * 3] = 1;
  simulation._directedRelation(predator, nearerSidePrey, 0, 0.01, 0, 0.01, 0.0001);
  simulation._directedRelation(predator, forwardPrey, 0.02, 0, 0, 0.02, 0.0004);
  assert.equal(simulation.pursuitTargets[predator], nearerSidePrey);
  assert.equal(simulation.locomotionStates[predator], 0);
  assert.equal('stamina' in simulation, false);
  assert.equal('stamina' in simulation.fish(predator), false);
});

test('within the tie band the better-aligned prey wins', () => {
  const simulation = smallSimulation();
  const forwardPrey = 0;
  const sidePrey = 1;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions.fill(0);
  simulation.velocities.fill(0);
  simulation.velocities[predator * 3] = 1;
  // side prey is 5% nearer: inside the 10% band, so heading decides
  simulation._directedRelation(predator, sidePrey, 0, 0.019, 0, 0.019, 0.019 ** 2);
  simulation._directedRelation(predator, forwardPrey, 0.02, 0, 0, 0.02, 0.02 ** 2);
  assert.equal(simulation.pursuitTargets[predator], forwardPrey);
});

test('a locked target is dropped the moment it leaves burst range', () => {
  const simulation = smallSimulation();
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  const radius = burstRadiusOf(simulation, predator);
  simulation.positions.fill(0);
  place(simulation, prey, radius * 0.5);
  simulation.pursuitTargets[predator] = prey;
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.lockedTargets[predator], prey);

  place(simulation, prey, radius * 1.2);
  simulation.pursuitTargets[predator] = -1;
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.lockedTargets[predator], -1);
  assert.equal(simulation.pursuitTargets[predator], -1);
});

test('while chasing, only a clearly nearer prey steals the lock', () => {
  const simulation = smallSimulation();
  const current = 0;
  const rival = 1;
  const predator = simulation.schoolRanges[1].start;
  const radius = burstRadiusOf(simulation, predator);
  simulation.positions.fill(0);
  place(simulation, current, radius * 0.6);
  simulation.pursuitTargets[predator] = current;
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.lockedTargets[predator], current);

  // 5% nearer: inside the tie band, keep chasing the current one
  place(simulation, rival, 0, radius * 0.57);
  simulation.pursuitTargets[predator] = rival;
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.lockedTargets[predator], current);

  // clearly nearer: switch
  place(simulation, rival, 0, radius * 0.3);
  simulation.pursuitTargets[predator] = rival;
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.lockedTargets[predator], rival);
});

test('a chase that stops closing in is abandoned and the prey stays excluded until it leaves range', () => {
  const simulation = smallSimulation();
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  const radius = burstRadiusOf(simulation, predator);
  const giveUp = simulation.config.relations.giveUpSeconds;
  simulation.positions.fill(0);
  place(simulation, prey, radius * 0.5);
  simulation.pursuitTargets[predator] = prey;
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.lockedTargets[predator], prey);

  // distance never improves; just inside the window: still chasing
  simulation.pursuitTargets[predator] = prey;
  simulation._resolveLock(predator, giveUp * 0.9);
  assert.equal(simulation.lockedTargets[predator], prey);

  // window exceeded: abandoned and excluded
  simulation.pursuitTargets[predator] = prey;
  simulation._resolveLock(predator, giveUp * 0.2);
  assert.equal(simulation.lockedTargets[predator], -1);
  assert.equal(simulation.excludedTargets[predator], prey);

  // selection skips the excluded prey even though it is the nearest
  simulation.targetAlignment.fill(-Infinity);
  simulation.targetDistance2.fill(Infinity);
  simulation.pursuitTargets.fill(-1);
  simulation.velocities.fill(0);
  simulation.velocities[predator * 3] = 1;
  const d = radius * 0.5;
  simulation._directedRelation(predator, prey, d, 0, 0, d, d * d);
  assert.equal(simulation.pursuitTargets[predator], -1);

  // once it leaves range, the exclusion lifts
  place(simulation, prey, radius * 1.5);
  simulation._resolveLock(predator, 1 / 60);
  assert.equal(simulation.excludedTargets[predator], -1);
});

test('predation mode captures at visual distance and death stays permanent', () => {
  const simulation = smallSimulation('steady', 1001, true);
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions.fill(0);
  simulation.pursuitTargets[predator] = prey;
  simulation._capture(1 / 60);
  assert.equal(simulation.alive[prey], 0);
  // The capture is recorded for the renderer instead of drawn here.
  assert.ok(
    simulation.events.some(
      (event) => event.kind === 'capture' && event.vx !== undefined
    )
  );
  assert.equal('pendingRespawns' in simulation, false);
  simulation.elapsed += 30;
  simulation._capture(30);
  assert.equal(simulation.alive[prey], 0);
});

test('seeded initial simulation state is reproducible', () => {
  const a = smallSimulation('steady', 9981);
  const b = smallSimulation('steady', 9981);
  const c = smallSimulation('steady', 9982);
  assert.deepEqual([...a.positions], [...b.positions]);
  assert.deepEqual([...a.velocities], [...b.velocities]);
  assert.notDeepEqual([...a.positions], [...c.positions]);
});

test('random spawn scatters fish across the tank instead of school clusters', () => {
  const simulation = smallSimulation('steady', 4242);
  // Default production mode is pods; this test isolates pure random scatter.
  simulation.config.runtime.spawnMode = 'random';
  simulation.reset(4242);
  assert.equal(simulation.config.runtime.spawnMode, 'random');
  const halfW = simulation.config.tank.width / 2;
  const xs = [];
  for (let i = 0; i < simulation.count; i += 1) {
    xs.push(simulation.positions[i * 3]);
  }
  const spread = Math.max(...xs) - Math.min(...xs);
  assert.ok(spread > halfW, `expected wide random spread, got ${spread}`);

  const clustered = smallSimulation('steady', 4242);
  clustered.config.runtime.spawnMode = 'cluster';
  clustered.reset(4242);
  const school = clustered.config.schools[0];
  const centerX = school.spawnRegion.centerX * clustered.config.tank.width;
  let maxDist = 0;
  const range = clustered.schoolRanges[0];
  for (let i = range.start; i < range.end; i += 1) {
    const dx = clustered.positions[i * 3] - centerX;
    const dy = clustered.positions[i * 3 + 1];
    const dz = clustered.positions[i * 3 + 2];
    maxDist = Math.max(maxDist, Math.hypot(dx, dy, dz));
  }
  assert.ok(
    maxDist <= school.spawnRegion.radius + 1e-6,
    `cluster spawn escaped radius: ${maxDist}`
  );
});

test('ecology capture restores predator energy', () => {
  const simulation = smallSimulation('ecology');
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions.fill(0);
  simulation.energy[predator] = 0.1;
  simulation.pursuitTargets[predator] = prey;
  simulation._updateChaseTelemetry(1 / 60);
  simulation.elapsed = 1;
  simulation._capture(1 / 60);
  assert.equal(simulation.alive[prey], 0);
  assert.ok(simulation.energy[predator] > 0.1);
  const pair = simulation
    .metrics()
    .predatorPairs.find(
      (item) => item.actor === 'blue' && item.target === 'gold'
    );
  assert.equal(pair.captures, 1);
  assert.equal(pair.chaseStarts, 1);
  assert.equal(pair.averageCaptureChaseSeconds, 1);
});

test('ecology starvation is real death and sole survivor is terminal', () => {
  const simulation = smallSimulation('ecology');
  simulation.config.plankton.enabled = false;
  simulation.energy[0] = 0.0001;
  simulation._updateEcology(1);
  assert.equal(simulation.alive[0], 0);
  assert.equal(simulation.deathCounts[0].starved, 1);

  for (let schoolIndex = 1; schoolIndex < 3; schoolIndex += 1) {
    const range = simulation.schoolRanges[schoolIndex];
    simulation.alive.fill(0, range.start, range.end);
  }
  simulation._updateEcology(0);
  assert.deepEqual(simulation.ecologyStatus, {
    state: 'winner',
    winnerIndex: 0,
  });
  const elapsed = simulation.elapsed;
  simulation._advance(1);
  assert.equal(simulation.elapsed, elapsed);
});


test('aquarium stamina drains without ecology winner freeze', () => {
  const simulation = smallSimulation('steady');
  simulation.config.ecology.enabled = true;
  simulation.config.plankton.enabled = false;
  simulation.energy[0] = 0.0001;
  simulation._updateEcology(1);
  assert.equal(simulation.alive[0], 0);
  assert.equal(simulation.deathCounts[0].starved, 1);
  for (let schoolIndex = 1; schoolIndex < 3; schoolIndex += 1) {
    const range = simulation.schoolRanges[schoolIndex];
    simulation.alive.fill(0, range.start, range.end);
  }
  simulation._updateEcology(0);
  assert.equal(simulation.ecologyStatus.state, 'running');
  const elapsed = simulation.elapsed;
  simulation._advance(1 / 60);
  assert.ok(simulation.elapsed > elapsed);
});


test('low energy blocks burst sprint', () => {
  const simulation = smallSimulation('steady');
  simulation.config.ecology.enabled = true;
  simulation.config.ecology.minBurstEnergyRatio = 1 / 3;
  const predator = simulation.schoolRanges[1].start;
  const prey = 0;
  // The energy tank scales with body size, so the ratio is taken against this
  // fish's own capacity, not the base energyCapacity.
  const capacity = energyCapacityFor(
    simulation.config,
    simulation.config.schools[1]
  );
  simulation.pursuitTargets[predator] = prey;
  simulation.energy[predator] = capacity * 0.2;
  assert.equal(simulation._canBurst(predator), false);
  assert.equal(
    simulation._movementState(predator, prey, false),
    'cruise'
  );
  simulation.energy[predator] = capacity * 0.5;
  assert.equal(simulation._canBurst(predator), true);
  assert.equal(
    simulation._movementState(predator, prey, false),
    'burst'
  );
});

// No carrion-feeding test on purpose: carcasses are not food. Earlier they
// were, but they float up, get pinned at walls and were almost never reached;
// worse, dead fish feeding the living is positive feedback, so survivors of a
// die-off did better, the opposite of schools dying out together.

test('feeding recovery shares 40 percent with living schoolmates', () => {
  const simulation = smallSimulation('steady', 20260725);
  const schoolRange = simulation.schoolRanges[0];
  const eater = schoolRange.start;
  const peer = eater + 1;
  // Tests only the school-pool tier: the local tier is switched off, so 40% of
  // a meal goes to the school pool, split evenly among living members.
  simulation.config.ecology.energyShareLocal = 0;
  simulation.config.ecology.energyShareSchool = 0.4;
  simulation.config.ecology.planktonEnergy = 0.132;
  simulation.config.plankton.halfSaturationFraction = 0;
  simulation.config.ecology.grazeHungerRatio = 0.2;
  simulation.config.ecology.basalRate = 0;
  simulation.config.ecology.burstMetabolicRate = 0;
  simulation.config.schools[0].grazeRate = 1;
  simulation.energy.fill(1);
  simulation.energy[eater] = 0.1;
  simulation.energy[peer] = 0.3;
  simulation.rng.next = () => 0;

  const consumedBefore = simulation.planktonConsumed;
  simulation._updateEcology(0.25);

  // Use the amount actually taken. Earlier this assumed every Holling-II
  // request was fully met, which stopped being true once food became discrete
  // particles. The planktonConsumed delta is what this fish really ate.
  const intake = simulation.planktonConsumed - consumedBefore;
  assert.ok(intake > 0, 'the fish should actually have eaten something');
  const intakeFraction = intake / simulation.config.plankton.maxIntakePerFish;
  const gain = 0.132 * intakeFraction;
  const sharedPerFish =
    (gain * 0.4) / (schoolRange.end - schoolRange.start);
  assert.ok(
    Math.abs(
      simulation.energy[eater] -
        (0.1 + gain * 0.6 + sharedPerFish)
    ) < 1e-6
  );
  assert.ok(
    Math.abs(simulation.energy[peer] - (0.3 + sharedPerFish)) < 1e-6
  );
});

test('depleted particles give no free food and regrow by time, not frames', () => {
  const simulation = smallSimulation('steady', 20260726);
  const eater = simulation.schoolRanges[0].start;
  simulation.config.ecology.basalRate = 0;
  simulation.config.ecology.burstMetabolicRate = 0;
  simulation.config.ecology.grazeHungerRatio = 0.2;
  simulation.config.schools[0].grazeRate = 1;
  simulation.energy.fill(1);
  simulation.energy[eater] = 0.1;
  simulation.rng.next = () => 0;

  // Discrete use counts replaced the old seed-stock floor: a depleted particle
  // has 0 uses and needs no floor. The invariants to guard are now that an
  // empty particle cannot feed a fish, and that regrowth depends on elapsed
  // time, not frame count.
  const field = simulation.food;
  field.uses.fill(0);
  field.spentAt.fill(0);
  field.now = 0;
  field._dirty = true;
  const consumedBefore = simulation.planktonConsumed;

  // Total time stays far below regrowSeconds, so no food should appear.
  for (let frame = 0; frame < 120; frame += 1) {
    simulation._updateEcology(1 / 600);
  }
  assert.ok(Math.abs(simulation.energy[eater] - 0.1) < 1e-7);
  assert.equal(simulation.planktonConsumed, consumedBefore);
  assert.equal(field.remainingUses, 0);

  // Past the regrow time the particle returns, independent of step size: the
  // same simulated duration with a 10x finer step must give the same result.
  const coarse = simulation.food;
  coarse.now = 0;
  for (let frame = 0; frame < 20; frame += 1) {
    coarse.regrow(coarse.regrowSeconds / 10);
  }
  const afterCoarse = coarse.remainingUses;
  coarse.uses.fill(0);
  coarse.spentAt.fill(0);
  coarse.now = 0;
  for (let frame = 0; frame < 200; frame += 1) {
    coarse.regrow(coarse.regrowSeconds / 100);
  }
  assert.equal(coarse.remainingUses, afterCoarse, 'regrowth must not depend on step size');
  assert.ok(afterCoarse > 0, 'food should return after the regrow time');
});

test('chamber isolation makes two sub-tanks invisible to each other', () => {
  // Bounds alone are not enough: a box stops bodies but not sight. The
  // capture radius is wider than the gap and perception spans the tank, so
  // every cross-chamber relation has to be forced to ignore.
  const config = createDefaultConfig();
  config.runtime.randomizeSeed = false;
  config.runtime.seed = 1001;
  config.ecology.enabled = false;
  config.plankton.enabled = false;
  config.schools = config.schools.filter((school) => school.id !== 'red');
  for (const school of config.schools) {
    school.count = 12;
    school.targetNeighbors = Math.min(school.targetNeighbors, 11);
  }
  const gap = 0.1;
  const half = (config.tank.height - gap) / 2;
  for (const school of config.schools) {
    const top = school.id === 'blue';
    school.chamber = top ? 'top' : 'bottom';
    school.bounds = {
      centerY: (top ? 1 : -1) * ((gap + half) / 2),
      height: half,
    };
  }
  const simulation = new ExperimentSimulation({
    scene: null,
    config,
    distanceField: null,
  });

  const player = config.schools.findIndex((school) => school.id === 'blue');
  const other = config.schools.findIndex((school) => school.id !== 'blue');
  assert.equal(simulation.relationMatrix[player][other], 'ignore');
  assert.equal(simulation.relationMatrix[other][player], 'ignore');

  const before = config.schools.map((_, index) => simulation.aliveCount(index));
  for (let frame = 0; frame < 60 * 20; frame += 1) simulation._advance(1 / 60);

  // With isolation nobody can eat anybody, and no fish leaves its own box.
  config.schools.forEach((_, index) => {
    assert.equal(simulation.aliveCount(index), before[index]);
  });
  for (let index = 0; index < simulation.count; index += 1) {
    if (!simulation.alive[index]) continue;
    const bounds = simulation._schoolBounds[simulation.schoolIds[index]];
    const y = simulation.positions[index * 3 + 1];
    assert.ok(y >= bounds.center[1] - bounds.half[1] - 1e-6);
    assert.ok(y <= bounds.center[1] + bounds.half[1] + 1e-6);
  }
});

test('predation switch turns every size ratio into peers', () => {
  const relations = { ...createDefaultConfig().relations, enabled: false };
  for (const ratio of [0.4, 0.8, 1, 1.5, 2.25, 4]) {
    assert.equal(relationForRatio(ratio, relations), 'peer');
  }
  assert.equal(
    relationForRatio(1.5, { ...relations, enabled: true }),
    'pursuit'
  );
});

test('with predation switched off a predator touching its prey eats nothing', () => {
  const simulation = smallSimulation('steady', 1001, true);
  simulation.config.relations.enabled = false;
  const prey = 0;
  const predator = simulation.schoolRanges[1].start;
  simulation.positions.fill(0);
  simulation.pursuitTargets[predator] = prey;
  simulation._capture(1 / 60);
  assert.equal(simulation.alive[prey], 1);
});

test('a fish heading at a wall within look-ahead turns away; far from it, nothing', () => {
  const simulation = smallSimulation();
  const config = simulation.config;
  const clearanceAt = (point) => sceneClearance(point, config);
  simulation.distanceField = { clearance: clearanceAt };
  const wallX = config.tank.width / 2 - config.tank.wallMargin;
  const length = config.locomotion.avoidanceLookAhead;

  // 0.1 m from the wall, swimming straight at it.
  const near = [wallX - 0.1, 0, 0];
  const urgency = simulation._lookAhead(0, near, 0.23, 0, 0);
  assert.ok(Math.abs(urgency - (1 - 0.1 / length)) < 0.01);
  // First clear yaw direction points back from the wall, level.
  assert.ok(simulation.avoidanceDirections[0] < 1);
  assert.equal(simulation.avoidanceDirections[1], 0);
  assert.ok(Math.abs(simulation.avoidanceHits[0] - 0.1) < 0.01);

  // 1 m from the wall: nothing within look-ahead.
  assert.equal(simulation._lookAhead(0, [wallX - 1, 0, 0], 0.23, 0, 0), 0);
  assert.equal(simulation.avoidanceHits[0], Infinity);
  assert.equal(simulation.avoidanceDirections[0], 0);

  // Parallel to the wall, close to it: the way ahead is clear.
  assert.equal(simulation._lookAhead(0, [wallX - 0.05, 0, 0], 0, 0, 0.23), 0);
});

test('cohesion targets the weighted center of neighbors, fractions included', () => {
  const simulation = smallSimulation('steady', 20260917);
  simulation.config.schools[0].cohesionFov = 360;
  simulation.config.perception.cohesionFalloff = 'inverse';
  simulation.derived = deriveExperiment(simulation.config);
  const [a, b, c] = [0, 1, 2];
  place(simulation, a, 0.9, 0.2, 0.1);
  place(simulation, b, 1.0, 0.25, 0.1);
  place(simulation, c, 1.08, 0.2, 0.18);
  simulation._clearAccumulators();
  const radius = simulation.derived.schools[0].cohesionRadius;
  const soft2 = (radius * 0.15) ** 2;
  let weightSum = 0;
  const expected = [0, 0, 0];
  for (const j of [b, c]) {
    const d = [0, 1, 2].map(
      (k) => simulation.positions[j * 3 + k] - simulation.positions[a * 3 + k]
    );
    const distance2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    assert.ok(distance2 < radius ** 2, 'test fish must be neighbors');
    simulation._sameSchoolPair(a, j, ...d, distance2, false);
    const weight = 1 / (distance2 + soft2);
    weightSum += weight;
    for (let k = 0; k < 3; k += 1) {
      expected[k] += weight * simulation.positions[j * 3 + k];
    }
  }
  for (let k = 0; k < 3; k += 1) {
    const target = simulation.cohesionSums[a * 3 + k] / simulation.cohesionCounts[a];
    assert.ok(
      Math.abs(target - expected[k] / weightSum) < 1e-4,
      `axis ${k}: ${target} vs ${expected[k] / weightSum}`
    );
  }
});

test("the nearby share of a meal stays within the eater's species", () => {
  const simulation = smallSimulation('steady', 20260726);
  const eater = simulation.schoolRanges[0].start;
  const peer = eater + 1;
  const stranger = simulation.schoolRanges[1].start;
  simulation.config.ecology.energyShareLocal = 0.3;
  simulation.config.ecology.energyShareSchool = 0;
  simulation.config.ecology.energyShareRadius = 0.25;
  simulation.config.ecology.basalRate = 0;
  simulation.config.ecology.burstMetabolicRate = 0;
  simulation.config.ecology.grazeHungerRatio = 0.2;
  simulation.config.plankton.halfSaturationFraction = 0;
  simulation.config.schools[0].grazeRate = 1;
  simulation.config.schools[1].grazeRate = 0;
  simulation.energy.fill(0.5);
  simulation.energy[eater] = 0.1;
  const x = simulation.positions[eater * 3];
  const y = simulation.positions[eater * 3 + 1];
  const z = simulation.positions[eater * 3 + 2];
  place(simulation, peer, x + 0.05, y, z);
  place(simulation, stranger, x, y + 0.05, z);
  simulation.hash.build(simulation.positions, simulation.alive, simulation.count);
  simulation.rng.next = () => 0;

  const consumedBefore = simulation.planktonConsumed;
  simulation._updateEcology(0.25);

  assert.ok(simulation.planktonConsumed > consumedBefore, 'the eater should have eaten');
  assert.ok(simulation.energy[peer] > 0.5, 'a nearby schoolmate gets a share');
  assert.equal(simulation.energy[stranger], 0.5, 'a nearby fish of another species gets none');
});

test('desperation borrows only the sprint and repays it within debtSettleSeconds', async () => {
  const { metabolicRate } = await import('./experiment-model.js');
  const simulation = smallSimulation('steady', 20260918);
  const fish = simulation.schoolRanges[2].start;
  const school = simulation.config.schools[simulation.schoolIds[fish]];
  const ecology = simulation.config.ecology;
  ecology.desperation = true;
  ecology.desperationDebt = true;
  ecology.desperationCostShare = 0.5;
  ecology.debtSettleSeconds = 2;
  for (const s of simulation.config.schools) s.grazeRate = 0;
  simulation.desperation[fish] = 1;
  simulation.desperationArmed[fish] = 0;
  simulation.desperationUntil[fish] = 1e9;
  simulation.energy[fish] = 1;

  const dt = 0.1;
  const rest = metabolicRate(simulation.config, school, false) * dt;
  const sprint = metabolicRate(simulation.config, school, true) * dt - rest;
  simulation.locomotionStates.fill(0);
  simulation.locomotionStates[fish] = 1; // BURST
  simulation._updateEcology(dt);
  const firstDebt = simulation.debt[fish];
  assert.ok(Math.abs(firstDebt - (sprint * 0.5 - (sprint * 0.5 / 2) * dt)) < 1e-6, 'only half the sprint is borrowed');

  simulation.locomotionStates[fish] = 0;
  for (let t = 0; t < 2 + 1e-6; t += dt) simulation._updateEcology(dt);
  assert.ok(simulation.debt[fish] < 1e-6, 'the debt is gone after debtSettleSeconds');
});

test('a catch is split like a plankton meal, nearby share included', () => {
  const simulation = smallSimulation('steady', 20260919);
  const eater = simulation.schoolRanges[2].start;
  const mate = eater + 1;
  const ecology = simulation.config.ecology;
  ecology.energyShareLocal = 0.3;
  ecology.energyShareSchool = 0.2;
  ecology.energyShareRadius = 0.25;
  simulation.energy.fill(0);
  simulation.energyPools.fill(0);
  const x = simulation.positions[eater * 3];
  const y = simulation.positions[eater * 3 + 1];
  const z = simulation.positions[eater * 3 + 2];
  place(simulation, mate, x + 0.05, y, z);
  simulation.hash.build(simulation.positions, simulation.alive, simulation.count);

  simulation._shareMeal(eater, 1);

  assert.ok(Math.abs(simulation.energy[eater] - 0.5) < 1e-6);
  assert.ok(Math.abs(simulation.energy[mate] - 0.3) < 1e-6);
  assert.ok(Math.abs(simulation.energyPools[simulation.schoolIds[eater]] - 0.2) < 1e-6);
});

test('a plankton request under one bite still takes one bite', () => {
  const simulation = smallSimulation('steady', 20260920);
  const field = simulation.food;
  let particle = 0;
  while (particle < field.count && field.uses[particle] === 0) particle += 1;
  const o = particle * 3;
  const taken = field.take(field.positions[o], field.positions[o + 1], field.positions[o + 2], 0.4);
  assert.equal(taken, 1);
});

test('each rule reads only neighbors inside its own view cone', () => {
  const simulation = smallSimulation('steady', 20261201);
  const school = simulation.config.schools[0];
  Object.assign(school, { separationFov: 360, alignmentFov: 91, cohesionFov: 197 });
  simulation.derived = deriveExperiment(simulation.config);
  const [a, b] = [0, 1];
  // a heads +x; b is straight to its side (90 degrees off the heading).
  place(simulation, a, 0.9, 0.2, 0.1);
  place(simulation, b, 0.9, 0.25, 0.1);
  for (const index of [a, b]) {
    simulation.velocities[index * 3] = 0.2;
    simulation.velocities[index * 3 + 1] = 0;
    simulation.velocities[index * 3 + 2] = 0;
  }
  simulation._clearAccumulators();
  const d = [0, 1, 2].map((k) => simulation.positions[b * 3 + k] - simulation.positions[a * 3 + k]);
  const distance2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  simulation._sameSchoolPair(a, b, ...d, distance2, false);
  // 90 degrees is outside a 91-degree alignment cone (half 45.5) but inside
  // the 197-degree cohesion cone and the all-round separation.
  assert.equal(simulation.alignmentCounts[a], 0);
  assert.ok(simulation.cohesionCounts[a] > 0);
  assert.notEqual(simulation.separation[a * 3 + 1], 0);
});

test('a hunter does not sense prey outside its hunting cone', () => {
  const simulation = smallSimulation('steady', 20261202);
  const hunter = simulation.schoolIds.indexOf(2);
  const prey = simulation.schoolIds.indexOf(0);
  const hunterSchool = simulation.config.schools[2];
  hunterSchool.huntSenseRadius = 1;
  hunterSchool.lockRadius = 0.5;
  // The hunter heads +x; the prey sits right behind it.
  place(simulation, hunter, 1, 0, 0);
  place(simulation, prey, 0.8, 0, 0);
  simulation.velocities.set([0.2, 0, 0], hunter * 3);
  const sense = (fov) => {
    hunterSchool.huntFov = fov;
    simulation.derived = deriveExperiment(simulation.config);
    simulation.relationMatrix[2][0] = 'pursuit';
    simulation.derived.schools[2].hunts = true;
    senseOnly(simulation, [hunter, prey]);
    return simulation.predationCounts[hunter];
  };
  assert.equal(sense(360), 1);
  assert.equal(sense(200), 0);
});

test('the rules read only the nearest neighborLimit fish, ahead first', () => {
  const simulation = smallSimulation('steady', 20261203);
  simulation.config.perception.neighborLimit = 2;
  const school = simulation.config.schools[0];
  Object.assign(school, { separationFov: 360, alignmentFov: 360, cohesionFov: 360, cohesionRadius: 1 });
  simulation.derived = deriveExperiment(simulation.config);
  const range = simulation.schoolRanges[0];
  const [a, b, c, d] = [range.start, range.start + 1, range.start + 2, range.start + 3];
  // a heads +x. b is 0.10 ahead, c 0.09 behind (counts as 0.09 * sqrt 2 =
  // 0.127), d 0.15 ahead. Nearest two, ahead first: b, then c.
  place(simulation, a, 1, 0.2, 0.1);
  place(simulation, b, 1.1, 0.2, 0.1);
  place(simulation, c, 0.91, 0.2, 0.1);
  place(simulation, d, 1.15, 0.2, 0.1);
  for (let i = range.start; i < range.end; i += 1) {
    if (![a, b, c, d].includes(i)) place(simulation, i, -1 - i, -0.5, -0.3);
    simulation.velocities.set([0.2, 0, 0], i * 3);
  }
  simulation.hash.cellSize = 1;
  simulation.hash.build(simulation.positions, simulation.alive, simulation.count);
  simulation._rankNearest();
  assert.equal(simulation._isNearest(a, b), true);
  assert.equal(simulation._isNearest(a, c), true);
  assert.equal(simulation._isNearest(a, d), false);
  // No limit: everyone in range counts.
  simulation.config.perception.neighborLimit = 0;
  simulation._rankNearest();
  assert.equal(simulation._isNearest(a, d), true);
});

test('the panic rise filter is a triangular window that sums to 1', () => {
  const weights = Array.from(panicRiseWeights(0.117, 1 / 60), (w) => Math.round(w * 16));
  assert.deepEqual(weights, [1, 2, 3, 4, 3, 2, 1]);
  const sum = panicRiseWeights(0.3, 1 / 60).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6);
  assert.equal(panicRiseWeights(0, 1 / 60).length, 1);
});

test('panic wave: each hop spends distance from one budget, and only the more scared are followed', () => {
  const simulation = smallSimulation('steady', 20261202);
  simulation.config.relations.panicModel = 'wave';
  const [a, b, c] = [0, 1, 2];
  const reach = 1;
  simulation._clearAccumulators();
  simulation.panic.fill(0);
  simulation.panic[a] = 1;
  simulation.velocities.set([0.3, 0, 0], a * 3);
  simulation._receivePanic(b, a, 0.25, reach);
  assert.ok(Math.abs(simulation.socialPanic[b] - 0.75) < 1e-6);
  assert.ok(simulation.followStrength[b] > 0.99);
  assert.ok(simulation.followSums[b * 3] > 0);
  // b, now at 0.75, passes on 0.75 - 0.25 to c: 1 - (0.25 + 0.25) / reach.
  simulation.panic[b] = simulation.socialPanic[b];
  simulation._receivePanic(c, b, 0.25, reach);
  assert.ok(Math.abs(simulation.socialPanic[c] - 0.5) < 1e-6);
  // Back toward a, b gives less than a already has, and a does not follow b.
  simulation._receivePanic(a, b, 0.25, reach);
  assert.ok(simulation.socialPanic[a] < simulation.panic[a]);
  assert.equal(simulation.followStrength[a], 0);
  // Out of the sender's reach (reach x panic), nothing arrives.
  simulation._clearAccumulators();
  simulation._receivePanic(c, b, 0.8, reach);
  assert.equal(simulation.socialPanic[c], 0);
});

test('panic wave rises through the filter in its window and falls no faster than the fade', () => {
  const simulation = smallSimulation('steady', 20261202);
  Object.assign(simulation.config.relations, {
    panicModel: 'wave',
    panicDirectGain: 2,
    panicRiseTime: 7 / 60,
    panicFadeTime: 0.75,
  });
  simulation.config.runtime.fixedDt = 1 / 60;
  const fish = 0;
  const dt = 1 / 60;
  simulation.panic.fill(0);
  simulation.panicTaps.fill(0);
  const rise = [];
  for (let step = 0; step < 8; step += 1) {
    simulation.panicTapHead = (simulation.panicTapHead + 1) % 64;
    simulation.socialPanic[fish] = 0;
    simulation.threatLevel[fish] = 0.6; // x gain 2, capped at 1
    rise.push(simulation._updatePanicWave(fish, dt));
  }
  assert.ok(Math.abs(rise[0] - 1 / 16) < 1e-6);
  assert.ok(rise[6] > 0.999);
  assert.ok(rise[2] - rise[1] > rise[1] - rise[0], 'S-shaped: speeds up first');
  simulation.threatLevel[fish] = 0;
  simulation.panicTapHead = (simulation.panicTapHead + 1) % 64;
  const after = simulation._updatePanicWave(fish, dt);
  assert.ok(Math.abs(after - Math.exp(-dt / 0.75)) < 1e-6);
});

test('the panic wave is the default panic model', () => {
  assert.equal(createDefaultConfig().relations.panicModel, 'wave');
});

test('in the panic wave a scared fish runs past its normal top speed', () => {
  const run = (boost) => {
    const simulation = smallSimulation('steady', 20261203);
    Object.assign(simulation.config.relations, { panicModel: 'wave', panicSpeedBoost: boost });
    const fish = 0;
    const school = simulation.config.schools[simulation.schoolIds[fish]];
    let top = 0;
    // A hunter kept just behind the fish, so it flees; the rest stay far off.
    const hunter = simulation.schoolRanges[1].start;
    for (let i = 0; i < simulation.count; i += 1) {
      if (i !== fish && i !== hunter) simulation.alive[i] = 0;
    }
    for (let step = 0; step < 240; step += 1) {
      const [x, y, z] = simulation.positions.slice(fish * 3, fish * 3 + 3);
      simulation.positions.set([x - 0.12, y, z], hunter * 3);
      simulation.velocities.set([0, 0, 0], hunter * 3);
      simulation._advance(1 / 60);
      const speed = Math.hypot(...simulation.velocities.slice(fish * 3, fish * 3 + 3));
      top = Math.max(top, speed);
    }
    return { top, max: effectiveMaxSpeed(simulation.config, school) };
  };
  const calm = run(0);
  const boosted = run(0.5);
  assert.ok(calm.top <= calm.max + 1e-6, `${calm.top} within ${calm.max}`);
  assert.ok(boosted.top > calm.max * 1.05, `${boosted.top} above ${calm.max}`);
  assert.ok(boosted.top <= calm.max * 1.5 + 1e-6);
});

test('fish with an obstacle between them do not interact', () => {
  const run = (withPillar) => {
    const simulation = smallSimulation('steady', 20261204);
    simulation.config.obstacles = withPillar
      ? { enabled: true, pillar: { enabled: true, type: 'pillar', x: 0, z: 0, radius: 0.03 } }
      : { enabled: false };
    simulation.derived = deriveExperiment(simulation.config);
    const [a, b] = [0, 1];
    for (let i = 0; i < simulation.count; i += 1) simulation.alive[i] = i === a || i === b ? 1 : 0;
    place(simulation, a, -0.05, 0, 0);
    place(simulation, b, 0.05, 0, 0);
    simulation.velocities.set([0.2, 0, 0], a * 3);
    simulation.velocities.set([0.2, 0, 0], b * 3);
    simulation._refreshReach();
    simulation._clearAccumulators();
    simulation.hash.cellSize = simulation.derived.cellSize;
    simulation.hash.build(simulation.positions, simulation.alive, simulation.count);
    simulation._pairPasses(false);
    return simulation.cohesionCounts[a] + simulation.alignmentCounts[a] + simulation.sameNeighbors[a];
  };
  assert.ok(run(false) > 0, 'they see each other in open water');
  assert.equal(run(true), 0, 'a pillar between them hides each from the other');
});
