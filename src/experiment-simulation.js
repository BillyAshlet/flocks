import { SpatialPlanktonField } from './plankton-field.js';
import {
  RelationMatrix,
  SeededRng,
  SpatialHash3D,
  captureRadius,
  deriveExperiment,
  ecologyOutcome,
  effectiveMaxSpeed,
  energyCapacityFor,
  effectiveTurnSpeed,
  metabolicRate,
  planktonIntake,
  relationBetween,
  sustainedSpeedScale,
  tankVolume,
} from './experiment-model.js';
import { castRay, corridorClear, prepareSightObstacles, sceneClearance, sightBlocked } from './distance-field.js';
import {
  LOCOMOTION_LABEL,
  fishOf,
  nearestAliveSameSchoolOf,
} from './simulation-view.js';

const EPSILON = 1e-8;
const EVENT_LIMIT = 512; // Unread visual events are dropped, never queued forever.
const CHAMBER_EASE_RATE = 4;
const CHAMBER_STOP_EPSILON = 0.02;
// Longest panic rise filter, in steps (about 1 s at 60 steps a second).
const PANIC_TAPS_MAX = 64;

/**
 * The panic wave's rise filter: a triangular FIR window (Bartlett) as long
 * as `seconds`, in steps of `dt`. Seven steps give 1 2 3 4 3 2 1 over 16.
 * The weights sum to 1, so the filter shapes how panic rises (an S-curve
 * that reaches the input in exactly that many steps) without changing where
 * it ends up.
 */
export function panicRiseWeights(seconds, dt) {
  const taps = clamp(
    Math.round(Math.max(0, seconds) / Math.max(dt, EPSILON)),
    1,
    PANIC_TAPS_MAX
  );
  const weights = new Float32Array(taps);
  let sum = 0;
  for (let k = 0; k < taps; k += 1) {
    weights[k] = Math.min(k + 1, taps - k);
    sum += weights[k];
  }
  for (let k = 0; k < taps; k += 1) weights[k] /= sum;
  return weights;
}
const LOCOMOTION = Object.freeze({
  CRUISE: 0,
  BURST: 1,
  EVADE: 2,
});

// ── Trait legibility: appearance only, never read by any rule ──
// The trait controller maps weights to multipliers with a flat middle, so a
// half-way drag moves a trait by only about 10%, which the eye cannot see.
// The constants below amplify the chosen traits visually; all rules keep
// using the real values. Each can be set to its "off" value.

// Hunger response: low energy slows fish and loosens the formation.
// Kept at 0 (off). Measured at strengths 1.0, 0.5 and 0.25, it made outcomes
// easier rather than harder, because it also slows predators so they stop
// catching prey. Even 0.25 reshuffled which trait choices survive, so there
// is no safe low setting; it perturbs a chaotic system rather than shifting
// difficulty. Enabling it changes behavior, not appearance: consider applying
// it to prey only, and recheck survival outcomes afterwards.
const HUNGER_RESPONSE_STRENGTH = 0;
const HUNGER_TIRED_AT = 0.55; // Energy ratio below which fish start to weaken.
const HUNGER_EXHAUSTED_AT = 0.15; // Energy ratio at which weakness is maximal.
const HUNGER_MIN_SPEED = 0.38;
const HUNGER_MIN_ALIGNMENT = 0.35;
const HUNGER_MIN_COHESION = 0.3;

// Energy ratio -> multipliers for speed, alignment and cohesion; null when unaffected.
function hungerResponse(ratio) {
  if (HUNGER_RESPONSE_STRENGTH === 0) return null;
  const q = clamp(ratio, 0, 1);
  if (q >= HUNGER_TIRED_AT) return null;
  const span = HUNGER_TIRED_AT - HUNGER_EXHAUSTED_AT;
  const t = span > EPSILON ? clamp((q - HUNGER_EXHAUSTED_AT) / span, 0, 1) : 0;
  const awake = t * t * (3 - 2 * t); // smoothstep
  const fade = HUNGER_RESPONSE_STRENGTH * (1 - awake);
  return {
    speed: 1 - fade * (1 - HUNGER_MIN_SPEED),
    alignment: 1 - fade * (1 - HUNGER_MIN_ALIGNMENT),
    cohesion: 1 - fade * (1 - HUNGER_MIN_COHESION),
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function approach(current, target, rate, dt) {
  const alpha = 1 - Math.exp(-Math.max(0, rate) * dt);
  return current + (target - current) * alpha;
}

function normalize3(x, y, z) {
  const magnitude = Math.hypot(x, y, z);
  if (magnitude <= EPSILON) return [0, 0, 0, 0];
  return [x / magnitude, y / magnitude, z / magnitude, magnitude];
}

// Reynolds-style steering: each rule becomes a desired velocity at maxSpeed,
// minus the current velocity, clamped to maxForce, and only then weighted.
// Earlier the rules summed raw magnitudes (cohesion ~ distance, alignment ~
// velocity difference, separation ~ 1/d^2). Those units differ, so the
// effective weight ratios drifted with density and distance; that was the
// root cause of the motion not looking like classic boids.
function steerToward(dx, dy, dz, vx, vy, vz, maxSpeed, maxForce, out) {
  const length = Math.hypot(dx, dy, dz);
  if (length <= EPSILON) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return out;
  }
  const scale = maxSpeed / length;
  let sx = dx * scale - vx;
  let sy = dy * scale - vy;
  let sz = dz * scale - vz;
  const magnitude = Math.hypot(sx, sy, sz);
  if (magnitude > maxForce) {
    const clamp = maxForce / magnitude;
    sx *= clamp;
    sy *= clamp;
    sz *= clamp;
  }
  out[0] = sx;
  out[1] = sy;
  out[2] = sz;
  return out;
}

const STEER_SCRATCH = new Float64Array(3);
// Upper bound of perception.neighborLimit (its panel slider stops at 30).
const NEAREST_CAPACITY = 30;
// A fish behind counts at this many times its squared distance when ranking
// nearest neighbors, as in Reynolds' evoflock (Boid.h).
const BEHIND_PENALTY = 2;

function add3(array, index, x, y, z) {
  const offset = index * 3;
  array[offset] += x;
  array[offset + 1] += y;
  array[offset + 2] += z;
}

function set3(array, index, x, y, z) {
  const offset = index * 3;
  array[offset] = x;
  array[offset + 1] = y;
  array[offset + 2] = z;
}

export class ExperimentSimulation {
  constructor({ scene, config, distanceField }) {
    this.scene = scene;
    this.config = config;
    this.distanceField = distanceField;
    this.relations = new RelationMatrix();
    this.hash = new SpatialHash3D(1);
    this.hiddenFish = -1;
    this.locomotionPreview = false;
    // Things worth drawing that happened this step; the renderer drains them.
    this.events = [];
    this.metricsState = {
      frameMs: 0,
      fps: 0,
      pairCount: 0,
      captures: 0,
    };
    this.rebuild(config);
  }

  dispose() {
    this.events.length = 0;
  }

  rebuild(config = this.config) {
    this.config = config;
    this.dispose();
    this.derived = deriveExperiment(config);
    this.count = this.derived.totalCount;
    this.positions = new Float32Array(this.count * 3);
    this.velocities = new Float32Array(this.count * 3);
    this.forces = new Float32Array(this.count * 3);
    this.separation = new Float32Array(this.count * 3);
    this.cohesionSums = new Float32Array(this.count * 3);
    this.predationSums = new Float32Array(this.count * 3);
    this.alignmentSums = new Float32Array(this.count * 3);
    this.evadeForces = new Float32Array(this.count * 3);
    // Per step, for steering and the visualizer: the direction a fish turns
    // to when its look-ahead ray hits something (zero when clear), and the
    // hit distance (Infinity when clear).
    this.avoidanceDirections = new Float32Array(this.count * 3);
    this.avoidanceHits = new Float32Array(this.count).fill(Infinity);
    this.schoolIds = new Uint16Array(this.count);
    // How far each fish's pair tests reach: its school's reach (deriveExperiment).
    this.fishReach = new Float32Array(this.count);
    this.alive = new Uint8Array(this.count);
    this.panic = new Float32Array(this.count);
    // Panic propagation: direct threat level, neighbor panic, neighbor escape direction.
    this.threatLevel = new Float32Array(this.count);
    this.neighborPanic = new Float32Array(this.count);
    // Emergency alignment channel: panicked headings stay out of the normal alignment average.
    this.emergencyAlign = new Float32Array(this.count * 3);
    this.emergencyUrgency = new Float32Array(this.count);
    // Target lock. Pick the nearest prey; candidates within targetTieTolerance
    // count as tied, and ties go to the one most in line with the heading.
    // A lock is dropped only when the target leaves lockRadius, when no new
    // closest distance is reached within giveUpSeconds (the target is then
    // excluded until it leaves range once), or when a clearly nearer fish
    // appears outside the tie band. The tie band also stops flip-flopping
    // between two equally distant fish.
    this.lockedTargets = new Int32Array(this.count).fill(-1);
    this.excludedTargets = new Int32Array(this.count).fill(-1);
    this.chaseBestDistance2 = new Float32Array(this.count).fill(Infinity);
    this.chaseStall = new Float32Array(this.count);
    // Pulse-and-latch panic. Continuous tracking never produces a startle, and
    // social spread without a refractory period echoes forever.
    this.alarm = new Float32Array(this.count);       // Discrete pulse, decays exponentially.
    this.heardSignal = new Float32Array(this.count); // Social signal received this step.
    this.panicHold = new Float32Array(this.count);   // Hold timer at full panic.
    this.refractory = new Float32Array(this.count);  // Refractory timer.
    this.directLatch = new Uint8Array(this.count);   // Direct-threat latch (hysteresis).
    // Panic wave (relations.panicModel 'wave'): the strongest panic a fish
    // receives from neighbors it sees this step, the summed headings of
    // neighbors more scared than it (weighted by how much more) and the
    // largest such difference, and a ring of past panic inputs per fish for
    // the rise filter.
    this.socialPanic = new Float32Array(this.count);
    this.followSums = new Float32Array(this.count * 3);
    this.followStrength = new Float32Array(this.count);
    this.panicTaps = new Float32Array(this.count * PANIC_TAPS_MAX);
    this.panicTapHead = 0;
    // Roll: the body banks into turns. Visual only.
    this.energy = new Float32Array(this.count);
    // One shared energy pool per school: part of each meal flows in and is split evenly each step.
    this.energyPools = new Float64Array(config.schools.length);
    // Scatter latch: set above panicScatterEnter, cleared only below
    // panicScatterExit. A single threshold jitters at the boundary.
    // Desperation states: armed is a latch that resets only after recovery.
    // armed=1 is normal; armed=0 before desperationUntil is a desperate sprint;
    // armed=0 after it is exhaustion.
    // Corpse: 1 = floating body (visible, grey, rising, edible); 0 = alive or eaten.
    this.scattering = new Uint8Array(this.count);
    this.desperation = new Uint8Array(this.count);
    this.desperationArmed = new Uint8Array(this.count);
    this.desperationUntil = new Float32Array(this.count);
    this.debt = new Float32Array(this.count);
    // Debt paid per second: remaining debt spread evenly over debtSettleSeconds
    // from the latest deferral.
    this.debtRate = new Float32Array(this.count);
    this.corpse = new Uint8Array(this.count);
    // Seconds since death; drives color fade, belly-up roll and rise.
    this.corpseAge = new Float32Array(this.count);
    // Last written brightness multiplier, to skip unchanged setColorAt calls.
    this.locomotionStates = new Uint8Array(this.count);
    this.wanderPhases = new Float32Array(this.count);
    this.wanderRates = new Float32Array(this.count);
    this.sameNeighbors = new Uint16Array(this.count);
    // Each fish's nearest same-school neighbors (perception.neighborLimit),
    // rebuilt every step before the rules run: indices and their ranking
    // scores, nearest first.
    this.nearestCapacity = NEAREST_CAPACITY;
    this.nearestIds = new Int32Array(this.count * NEAREST_CAPACITY);
    this.nearestScores = new Float32Array(this.count * NEAREST_CAPACITY);
    this.nearestCounts = new Uint8Array(this.count);
    // Float, not an integer count: with inverse falloff each neighbor adds a
    // fractional weight. As a Uint16Array the fractions were dropped, so the
    // cohesion target (sum of weighted positions / sum of weights) was
    // divided by too small a number and pushed away from the tank center;
    // schools crept into the corners.
    this.cohesionCounts = new Float32Array(this.count);
    this.predationCounts = new Uint16Array(this.count);
    this.alignmentCounts = new Uint16Array(this.count);
    this.threatCounts = new Uint16Array(this.count);
    this.pursuitTargets = new Int32Array(this.count);
    this.lastPursuitTargets = new Int32Array(this.count);
    this.chaseStartTimes = new Float64Array(this.count);
    this.targetAlignment = new Float32Array(this.count);
    this.targetDistance2 = new Float32Array(this.count);
    this.schoolRanges = [];
    let cursor = 0;
    for (
      let schoolIndex = 0;
      schoolIndex < config.schools.length;
      schoolIndex += 1
    ) {
      const start = cursor;
      cursor += this.derived.schools[schoolIndex].count;
      this.schoolRanges.push({ start, end: cursor });
      this.schoolIds.fill(schoolIndex, start, cursor);
    }
    this.reset(config.runtime.seed);
  }

  reset(seed = undefined) {
    // A fresh random seed per run by default. The simulation is deterministic,
    // so a fixed seed gives identical spawn positions, velocities and wander
    // phases, and every run plays out exactly the same.
    if (seed === undefined) {
      seed = this.config.runtime.randomizeSeed
        ? (Math.random() * 0xffffffff) >>> 0
        : this.config.runtime.seed;
    }
    this.rng = new SeededRng(seed);
    this.seed = Number(seed);
    this.config.runtime.seed = this.seed;
    this.elapsed = 0;
    this.relations.reset();
    this.relationMatrix = this.relations.update(
      this.config.schools,
      this.config.relations
    );
    this._isolateChambers();
    this.metricsState.pairCount = 0;
    this.metricsState.captures = 0;
    this.chaseTelemetry = new Map();
    this.deathCounts = this.config.schools.map(() => ({
      captured: 0,
      starved: 0,
    }));
    // Spatial food field: particles have positions, deplete locally and regrow in place.
    this.food = new SpatialPlanktonField(
      this.config,
      this.config.runtime.seed
    );
    this.planktonConsumed = 0;
    this.ecologyStatus = { state: 'running', winnerIndex: null };
    this.events.length = 0;
    this.alive.fill(1);
    this.panic.fill(0);
    this.lockedTargets.fill(-1);
    this.excludedTargets.fill(-1);
    this.chaseBestDistance2.fill(Infinity);
    this.chaseStall.fill(0);
    this.alarm.fill(0);
    this.heardSignal.fill(0);
    this.panicHold.fill(0);
    this.refractory.fill(0);
    this.directLatch.fill(0);
    this.panicTaps.fill(0);
    this.socialPanic.fill(0);
    this.followSums.fill(0);
    this.followStrength.fill(0);
    // Initial energy needs per-fish jitter. Earlier every fish in a school
    // started with the same energy, and metabolism is deterministic
    // (basalRate x size^0.75), so the first wave starved in the same second.
    {
      const jitter = Math.max(0, this.config.ecology.initialEnergyJitter ?? 0);
      const ratio = this.config.ecology.initialEnergyRatio;
      for (let index = 0; index < this.count; index += 1) {
        // Capacity scales with body size, so use this fish's own school.
        const capacity = energyCapacityFor(
          this.config,
          this.config.schools[this.schoolIds[index]]
        );
        const factor = jitter > 0 ? 1 + this.rng.range(-jitter, jitter) : 1;
        this.energy[index] = Math.min(
          capacity,
          Math.max(0, capacity * ratio * factor)
        );
      }
    }
    this.energyPools.fill(0);
    this.scattering.fill(0);
    this.desperation.fill(0);
    this.desperationArmed.fill(1);
    this.desperationUntil.fill(0);
    this.debt.fill(0);
    this.debtRate.fill(0);
    this.corpse.fill(0);
    this.corpseAge.fill(0);
    this.locomotionStates.fill(LOCOMOTION.CRUISE);
    this.pursuitTargets.fill(-1);
    this.targetAlignment.fill(-Infinity);
    this.targetDistance2.fill(Infinity);
    this.lastPursuitTargets.fill(-1);
    this.chaseStartTimes.fill(-1);
    this.hiddenFish = -1;

    for (
      let schoolIndex = 0;
      schoolIndex < this.config.schools.length;
      schoolIndex += 1
    ) {
      const school = this.config.schools[schoolIndex];
      const range = this.schoolRanges[schoolIndex];
      const rawMode = this.config.runtime.spawnMode;
      const spawnMode =
        rawMode === 'cluster' || rawMode === 'pods' ? rawMode : 'random';
      const center = [
        school.spawnRegion.centerX * this.config.tank.width,
        school.spawnRegion.centerY * this.config.tank.height,
        school.spawnRegion.centerZ * this.config.tank.depth,
      ];
      const heading = normalize3(
        school.initialHeading.x,
        school.initialHeading.y,
        school.initialHeading.z
      );
      const wall = this.config.tank.wallMargin;
      const half = [
        this.config.tank.width / 2 - wall,
        this.config.tank.height / 2 - wall,
        this.config.tank.depth / 2 - wall,
      ];

      // Pod spawning (fission-fusion): a school starts as several separate
      // pods. Merging and splitting need no extra logic: with spacing inside
      // a pod below cohesionRadius and between pods above it, boids keep
      // pods apart, merge them on contact and regroup after scattering.
      let podCenters = null;
      let podRadius = 0;
      if (spawnMode === 'pods') {
        const desired = Math.max(1, Math.round(school.podCount ?? 1));
        const count = Math.max(1, range.end - range.start);
        const pods = Math.min(desired, count);
        // Pod radius must follow the fish count per pod, not cohesionRadius:
        //   mean spacing = podRadius * (4*pi/(3m))^(1/3) ~ k * separationRadius
        //   => podRadius = k * sepR * (3m/(4*pi))^(1/3)
        // Too small and the pod explodes on spawn; too large and neighboring
        // pods overlap cohesionRadius and merge immediately.
        const perPod = count / pods;
        podRadius =
          (this.config.perception.podSpacingFactor ?? 1.5) *
          this.derived.schools[schoolIndex].separationRadius *
          Math.cbrt((3 * perPod) / (4 * Math.PI));
        podCenters = [];
        for (let p = 0; p < pods; p += 1) {
          let best = null;
          let bestScore = -Infinity;
          // Best of several candidates: farthest from existing pods.
          for (let attempt = 0; attempt < 12; attempt += 1) {
            const candidate = [
              this.rng.range(-half[0] + podRadius, half[0] - podRadius),
              this.rng.range(-half[1] + podRadius, half[1] - podRadius),
              this.rng.range(-half[2] + podRadius, half[2] - podRadius),
            ];
            let nearest = Infinity;
            for (const existing of podCenters) {
              const dx = candidate[0] - existing[0];
              const dy = candidate[1] - existing[1];
              const dz = candidate[2] - existing[2];
              nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
            }
            if (nearest > bestScore) {
              bestScore = nearest;
              best = candidate;
            }
          }
          podCenters.push(best);
        }
      }

      for (let index = range.start; index < range.end; index += 1) {
        const podCenter = podCenters
          ? podCenters[(index - range.start) % podCenters.length]
          : null;
        let spawn =
          spawnMode === 'cluster'
            ? center.slice()
            : podCenter
            ? podCenter.slice()
            : [
                this.rng.range(-half[0], half[0]),
                this.rng.range(-half[1], half[1]),
                this.rng.range(-half[2], half[2]),
              ];
        for (
          let attempt = 0;
          attempt < this.config.runtime.initialSpawnAttempts;
          attempt += 1
        ) {
          let candidate;
          if (spawnMode === 'cluster' || podCenter) {
            const point = this.rng.inUnitSphere();
            const origin = podCenter ?? center;
            const radius = podCenter ? podRadius : school.spawnRegion.radius;
            candidate = [
              clamp(origin[0] + point[0] * radius, -half[0], half[0]),
              clamp(origin[1] + point[1] * radius, -half[1], half[1]),
              clamp(origin[2] + point[2] * radius, -half[2], half[2]),
            ];
          } else {
            candidate = [
              this.rng.range(-half[0], half[0]),
              this.rng.range(-half[1], half[1]),
              this.rng.range(-half[2], half[2]),
            ];
          }
          spawn = candidate;
          if (
            sceneClearance(candidate, this.config) >
            this.derived.schools[schoolIndex].visualLength / 2
          ) {
            break;
          }
        }
        set3(
          this.positions,
          index,
          spawn[0],
          spawn[1],
          spawn[2]
        );
        let direction;
        if (spawnMode === 'cluster') {
          const jitter = this.rng.unitVector();
          // Too little spread sends the school off in formation into a wall.
          const spread = this.config.perception.spawnHeadingJitter ?? 0.6;
          direction = normalize3(
            heading[0] + jitter[0] * spread,
            heading[1] + jitter[1] * spread,
            heading[2] + jitter[2] * spread
          );
        } else {
          direction = this.rng.unitVector();
        }
        set3(
          this.velocities,
          index,
          direction[0] * school.cruiseSpeed,
          direction[1] * school.cruiseSpeed,
          direction[2] * school.cruiseSpeed
        );
        this.wanderPhases[index] = this.rng.range(0, Math.PI * 2);
        // Earlier the rate came from index % 13, only 13 distinct values, and
        // the school showed visibly synchronized wander. Now it is continuous.
        this.wanderRates[index] = this.rng.range(0.55, 0.95);
      }
    }
    this.hash.cellSize = Math.max(EPSILON, this.derived.cellSize);
    this._refreshReach();
    return this;
  }

  setConfig(config, mode = 'live') {
    this.config = config;
    this.derived = deriveExperiment(config);
    this.hash.cellSize = Math.max(EPSILON, this.derived.cellSize);
    this._refreshReach();
    this.relationMatrix = this.relations.update(
      config.schools,
      config.relations
    );
    this._isolateChambers();
    if (mode !== 'live') {
      this.reset(config.runtime.seed);
    } else {
    }
  }

  setLocomotionPreview(enabled) {
    const next = Boolean(enabled);
    if (next === this.locomotionPreview) return;
    this.locomotionPreview = next;
    if (!next) return;
    this._clearGameplayInteractionState();
  }


  _clearGameplayInteractionState() {
    // The locomotion preview is clean and non-scoring. Clearing every interaction
    // latch here guarantees a previous scene can never leak panic or pursuit
    // state into the selection screen.
    this.panic.fill(0);
    this.threatLevel.fill(0);
    this.neighborPanic.fill(0);
    this.emergencyAlign.fill(0);
    this.emergencyUrgency.fill(0);
    this.evadeForces.fill(0);
    this.lockedTargets.fill(-1);
    this.excludedTargets.fill(-1);
    this.chaseBestDistance2.fill(Infinity);
    this.chaseStall.fill(0);
    this.alarm.fill(0);
    this.heardSignal.fill(0);
    this.panicHold.fill(0);
    this.refractory.fill(0);
    this.directLatch.fill(0);
    this.panicTaps.fill(0);
    this.socialPanic.fill(0);
    this.followSums.fill(0);
    this.followStrength.fill(0);
    this.pursuitTargets.fill(-1);
    this.lastPursuitTargets.fill(-1);
    this.chaseStartTimes.fill(-1);
    this.locomotionStates.fill(LOCOMOTION.CRUISE);
  }

  beginGameplayFromPreview() {
    const visibleMotion = {
      positions: this.positions.slice(),
      velocities: this.velocities.slice(),
    };
    this.locomotionPreview = false;
    // Reset from the submitted config so relation hysteresis,
    // energy and the future ecology RNG exactly match direct balance trials.
    // Restore only visible kinematics afterward; no frame is rendered between
    // reset and restore, so Start remains spatially continuous.
    this.reset(this.config.runtime.seed);
    this.positions.set(visibleMotion.positions);
    this.velocities.set(visibleMotion.velocities);
  }

  /**
   * Record something worth drawing, as plain numbers so the list can be sent
   * to another thread. `offset` is where it happens; `actorOffset`, for a
   * capture, is the predator, whose velocity and position aim the effect.
   * The cap keeps a headless run from queueing events nobody drains.
   */
  _record(kind, offset, actorOffset = -1) {
    if (this.events.length >= EVENT_LIMIT) return;
    const event = {
      kind,
      x: this.positions[offset],
      y: this.positions[offset + 1],
      z: this.positions[offset + 2],
    };
    if (actorOffset >= 0) {
      event.vx = this.velocities[actorOffset];
      event.vy = this.velocities[actorOffset + 1];
      event.vz = this.velocities[actorOffset + 2];
      event.ax = this.positions[actorOffset];
      event.ay = this.positions[actorOffset + 1];
      event.az = this.positions[actorOffset + 2];
    }
    this.events.push(event);
  }

  _clearAccumulators() {
    this.forces.fill(0);
    this.separation.fill(0);
    this.cohesionSums.fill(0);
    this.predationSums.fill(0);
    this.alignmentSums.fill(0);
    this.evadeForces.fill(0);
    this.sameNeighbors.fill(0);
    this.cohesionCounts.fill(0);
    this.predationCounts.fill(0);
    this.alignmentCounts.fill(0);
    this.threatCounts.fill(0);
    this.threatLevel.fill(0);
    this.neighborPanic.fill(0);
    this.heardSignal.fill(0);
    this.emergencyAlign.fill(0);
    this.emergencyUrgency.fill(0);
    this.socialPanic.fill(0);
    this.followSums.fill(0);
    this.followStrength.fill(0);
    this.pursuitTargets.fill(-1);
    this.targetAlignment.fill(-Infinity);
    this.targetDistance2.fill(Infinity);
    this.metricsState.pairCount = 0;
  }

  _telemetryFor(actorSchool, targetSchool) {
    const key = `${actorSchool}>${targetSchool}`;
    let record = this.chaseTelemetry.get(key);
    if (!record) {
      record = {
        starts: 0,
        pursuitFrames: 0,
        captures: 0,
        abandoned: 0,
        active: 0,
        completedDuration: 0,
        capturedDuration: 0,
        burstSeconds: 0,
      };
      this.chaseTelemetry.set(key, record);
    }
    return record;
  }

  _finishChase(predator, prey, captured) {
    if (prey < 0 || this.chaseStartTimes[predator] < 0) return;
    const actorSchool = this.schoolIds[predator];
    const targetSchool = this.schoolIds[prey];
    const record = this._telemetryFor(actorSchool, targetSchool);
    const duration = Math.max(
      0,
      this.elapsed - this.chaseStartTimes[predator]
    );
    record.completedDuration += duration;
    if (captured) {
      record.captures += 1;
      record.capturedDuration += duration;
    } else {
      record.abandoned += 1;
    }
    this.lastPursuitTargets[predator] = -1;
    this.chaseStartTimes[predator] = -1;
  }

  _updateChaseTelemetry(dt) {
    for (const record of this.chaseTelemetry.values()) record.active = 0;
    for (let predator = 0; predator < this.count; predator += 1) {
      if (!this.alive[predator]) {
        this._finishChase(
          predator,
          this.lastPursuitTargets[predator],
          false
        );
        continue;
      }
      const next = this.pursuitTargets[predator];
      const previous = this.lastPursuitTargets[predator];
      if (next !== previous) {
        this._finishChase(predator, previous, false);
        if (next >= 0 && this.alive[next]) {
          const actorSchool = this.schoolIds[predator];
          const targetSchool = this.schoolIds[next];
          const record = this._telemetryFor(actorSchool, targetSchool);
          record.starts += 1;
          this.lastPursuitTargets[predator] = next;
          this.chaseStartTimes[predator] = this.elapsed;
        }
      }
      const activeTarget = this.lastPursuitTargets[predator];
      if (activeTarget < 0 || !this.alive[activeTarget]) continue;
      const record = this._telemetryFor(
        this.schoolIds[predator],
        this.schoolIds[activeTarget]
      );
      record.active += 1;
      record.pursuitFrames += 1;
      if (this.locomotionStates[predator] === LOCOMOTION.BURST) {
        record.burstSeconds += dt;
      }
    }
  }

  _sameSchoolPair(
    i,
    j,
    dx,
    dy,
    dz,
    distance2,
    interactionsEnabled = true
  ) {
    const schoolIndex = this.schoolIds[i];
    const derived = this.derived.schools[schoolIndex];
    const perception = this.config.perception;
    const relations = this.config.relations;

    // View cones, one per mechanism (separation, alignment, cohesion, and the
    // panic channel), each from the school's own angle. Until 2026-12 one
    // global cone gated alignment, cohesion and panic, and separation saw all
    // round. A forward cone breaks pair symmetry, so heading information has
    // to propagate fish by fish instead of syncing instantly; this is the main
    // thing that makes it read as a school, not a particle blob.
    // facingI is the cosine between i's heading and the direction to j;
    // facingJ the same from j. Both fish are in one school, so share cones.
    let facingI = 1;
    let facingJ = 1;
    const anyCone =
      derived.separationCos > -Infinity ||
      derived.alignmentCos > -Infinity ||
      derived.cohesionCos > -Infinity ||
      derived.panicCos > -Infinity;
    if (anyCone) {
      const inverse = 1 / Math.sqrt(Math.max(distance2, EPSILON));
      const io = i * 3;
      const jo = j * 3;
      const hi = normalize3(
        this.velocities[io],
        this.velocities[io + 1],
        this.velocities[io + 2]
      );
      const hj = normalize3(
        this.velocities[jo],
        this.velocities[jo + 1],
        this.velocities[jo + 2]
      );
      facingI = (dx * hi[0] + dy * hi[1] + dz * hi[2]) * inverse;
      facingJ = (-dx * hj[0] - dy * hj[1] - dz * hj[2]) * inverse;
    }
    // The three rules read only each fish's nearest neighbors
    // (perception.neighborLimit; see _rankNearest). Panic does not: it
    // travels by its own radii and cone.
    const nearIJ = this._isNearest(i, j);
    const nearJI = this._isNearest(j, i);
    const sepIJ = nearIJ && facingI >= derived.separationCos;
    const sepJI = nearJI && facingJ >= derived.separationCos;
    const aliIJ = nearIJ && facingI >= derived.alignmentCos;
    const aliJI = nearJI && facingJ >= derived.alignmentCos;
    const cohIJ = nearIJ && facingI >= derived.cohesionCos;
    const cohJI = nearJI && facingJ >= derived.cohesionCos;
    const panicIJ = facingI >= derived.panicCos;
    const panicJI = facingJ >= derived.panicCos;

    // Emergency alignment: panicked headings travel on a separate channel.
    const signalRadius = derived.signalRadius;
    const signalRadius2 = signalRadius * signalRadius;
    // The panic wave (relations.panicModel 'wave') replaces both pulse-model
    // channels, emergency alignment and the alarm pulse.
    const wave = relations.panicModel === 'wave';
    const emergencyOn = !wave && relations.emergencyAlignment !== false;
    const emitEmergency = (receiver, sender, canSee) => {
      if (!emergencyOn || !canSee || distance2 >= signalRadius2) return false;
      const urgency = this.panic[sender];
      if (urgency < relations.signalThreshold) return false;
      const distance = Math.sqrt(Math.max(distance2, EPSILON));
      const proximity = 1 - distance / signalRadius;
      const boost = relations.alignmentSourceBoost;
      const weight = proximity * urgency * (1 + boost * urgency * urgency);
      if (weight <= 1e-6) return false;
      const so = sender * 3;
      const heading = normalize3(
        this.velocities[so],
        this.velocities[so + 1],
        this.velocities[so + 2]
      );
      add3(
        this.emergencyAlign,
        receiver,
        heading[0] * weight,
        heading[1] * weight,
        heading[2] * weight
      );
      const urgencySignal = proximity * urgency;
      if (urgencySignal > this.emergencyUrgency[receiver]) {
        this.emergencyUrgency[receiver] = urgencySignal;
      }
      return true;
    };
    const emergencyIJ = interactionsEnabled
      ? emitEmergency(i, j, panicIJ)
      : false;
    const emergencyJI = interactionsEnabled
      ? emitEmergency(j, i, panicJI)
      : false;

    // Startle wave: the alarm pulse and panic level spread along neighbor
    // chains (reading last step's values), out to the alarm radius. It also
    // respects the panic view cone, so the wave is directional instead of
    // spreading everywhere at once. The escape direction does not spread: fish
    // that never saw the predator turn with the school through alignment.
    if (wave) {
      if (interactionsEnabled) {
        const distance = Math.sqrt(Math.max(distance2, EPSILON));
        if (panicIJ) this._receivePanic(i, j, distance, derived.panicReach);
        if (panicJI) this._receivePanic(j, i, distance, derived.panicReach);
      }
    } else if (distance2 <= derived.alarmRadius ** 2) {
      if (interactionsEnabled && panicIJ) {
        // The social signal carries the alarm pulse, not the panic value: the
        // pulse decays to zero, while a continuous value would echo forever.
        const signal =
          this.alarm[j] * (1 - Math.sqrt(distance2) / derived.alarmRadius);
        if (signal > this.heardSignal[i]) this.heardSignal[i] = signal;
        if (this.panic[j] > this.neighborPanic[i]) {
          this.neighborPanic[i] = this.panic[j];
        }
      }
      if (interactionsEnabled && panicJI) {
        const signalBack =
          this.alarm[i] * (1 - Math.sqrt(distance2) / derived.alarmRadius);
        if (signalBack > this.heardSignal[j]) this.heardSignal[j] = signalBack;
        if (this.panic[i] > this.neighborPanic[j]) {
          this.neighborPanic[j] = this.panic[i];
        }
      }
    }

    if (distance2 <= derived.cohesionRadius ** 2) {
      this.sameNeighbors[i] += 1;
      this.sameNeighbors[j] += 1;
      // Cohesion weight: 'inverse' weights by 1/(d^2 + soft^2), a cheap
      // approximation of topological interaction (Ballerini et al.: starlings
      // track about 7 nearest neighbors regardless of distance). Each fish is
      // dominated by its own pod, so a distant pod cannot pull it over and
      // pods persist instead of merging on first contact.
      let cohW = 1;
      if (perception.cohesionFalloff === 'inverse') {
        const soft = derived.cohesionRadius * 0.15;
        cohW = 1 / (distance2 + soft * soft);
      }
      if (cohIJ) {
        this.cohesionCounts[i] += cohW;
        add3(
          this.cohesionSums,
          i,
          this.positions[j * 3] * cohW,
          this.positions[j * 3 + 1] * cohW,
          this.positions[j * 3 + 2] * cohW
        );
      }
      if (cohJI) {
        this.cohesionCounts[j] += cohW;
        add3(
          this.cohesionSums,
          j,
          this.positions[i * 3] * cohW,
          this.positions[i * 3 + 1] * cohW,
          this.positions[i * 3 + 2] * cohW
        );
      }
    }
    if (distance2 <= derived.alignmentRadius ** 2) {
      if (aliIJ && !emergencyIJ) {
        this.alignmentCounts[i] += 1;
        add3(
          this.alignmentSums,
          i,
          this.velocities[j * 3],
          this.velocities[j * 3 + 1],
          this.velocities[j * 3 + 2]
        );
      }
      if (aliJI && !emergencyJI) {
        this.alignmentCounts[j] += 1;
        add3(
          this.alignmentSums,
          j,
          this.velocities[i * 3],
          this.velocities[i * 3 + 1],
          this.velocities[i * 3 + 2]
        );
      }
    }
    if (distance2 <= derived.separationRadius ** 2) {
      // Identical positions produce 0 * Infinity = NaN; skip or floor distance.
      if (distance2 <= EPSILON) {
        // Deterministic tiny push so overlapping agents do not poison forces.
        const push = 1 / EPSILON;
        add3(this.separation, i, -push, 0, 0);
        add3(this.separation, j, push, 0, 0);
      } else {
        const distance = Math.sqrt(distance2);
        const radius = derived.separationRadius;
        // Default is inverse: close-range repulsion is much stronger than
        // linear, so schools pack tightly without interpenetrating.
        let scale;
        if (perception.separationFalloff === 'linear') {
          scale = (radius - distance) / (radius * distance);
        } else if (perception.separationFalloff === 'invlog') {
          scale = Math.log(radius / distance) / distance;
        } else {
          scale = 1 / distance2;
        }
        // Each fish pushes away only from a neighbor inside its separation
        // cone. Reynolds' cone is 270 degrees, so a fish right behind is not
        // pushed away from; the one behind still sees the one ahead.
        if (sepIJ) add3(this.separation, i, -dx * scale, -dy * scale, -dz * scale);
        if (sepJI) add3(this.separation, j, dx * scale, dy * scale, dz * scale);
      }
    }
  }

  /**
   * Panic wave: what `receiver` takes from a neighbor it sees. A sender with
   * panic p reaches out to reach x p, so a scared fish is felt farther away
   * and the most scared one sets the limit. Inside that circle the receiver
   * gets p minus distance / reach: every hop spends distance from the same
   * budget, so a fish never gets more than its sender and the wave cannot
   * echo back or grow. The receiver keeps the strongest one, not a sum, so
   * several mildly scared neighbors do not add up to a scare.
   * A receiver less scared than the sender also turns to the sender's
   * heading, weighted by how much more scared the sender is. Heading only,
   * not position: the sender is often between the receiver and the hunter.
   */
  _receivePanic(receiver, sender, distance, reach) {
    const p = this.panic[sender];
    if (!(p > 0) || !(reach > 0) || distance >= reach * p) return;
    const received = p - distance / reach;
    if (received > this.socialPanic[receiver]) this.socialPanic[receiver] = received;
    const lead = p - this.panic[receiver];
    if (lead <= 0) return;
    const so = sender * 3;
    const heading = normalize3(
      this.velocities[so],
      this.velocities[so + 1],
      this.velocities[so + 2]
    );
    add3(this.followSums, receiver, heading[0] * lead, heading[1] * lead, heading[2] * lead);
    if (lead > this.followStrength[receiver]) this.followStrength[receiver] = lead;
  }

  _crossSchoolPair(
    i,
    j,
    dx,
    dy,
    dz,
    distance2,
    interactionsEnabled = true
  ) {
    const schoolI = this.schoolIds[i];
    const schoolJ = this.schoolIds[j];
    const configSchoolI = this.config.schools[schoolI];
    const configSchoolJ = this.config.schools[schoolJ];
    const distance = Math.sqrt(Math.max(EPSILON, distance2));
    const crossRadius =
      this.config.perception.crossSeparationScale *
      Math.max(configSchoolI.size, configSchoolJ.size);
    if (distance < crossRadius) {
      const strength = 1 - distance / crossRadius;
      const scale = strength / distance;
      add3(this.separation, i, -dx * scale, -dy * scale, -dz * scale);
      add3(this.separation, j, dx * scale, dy * scale, dz * scale);
    }

    if (interactionsEnabled) {
      this._directedRelation(i, j, dx, dy, dz, distance, distance2);
      this._directedRelation(j, i, -dx, -dy, -dz, distance, distance2);
    }
  }

  _directedRelation(
    actor,
    target,
    dx,
    dy,
    dz,
    distance,
    distance2
  ) {
    const actorSchool = this.schoolIds[actor];
    const targetSchool = this.schoolIds[target];
    const relation = this.relationMatrix[actorSchool][targetSchool];
    if (relation !== 'pursuit') return;
    const actorRadii = this.derived.schools[actorSchool];
    // The hunter's view cone gates both sensing and lock-on; outside it the
    // prey is not hunted. The prey's own detection of the hunter, below, is
    // not gated by it. dx points from the hunter to the prey.
    let hunterSees = true;
    if (actorRadii.huntCos > -Infinity) {
      const ao = actor * 3;
      const h = normalize3(
        this.velocities[ao],
        this.velocities[ao + 1],
        this.velocities[ao + 2]
      );
      const facing = (dx * h[0] + dy * h[1] + dz * h[2]) / Math.max(distance, EPSILON);
      hunterSees = facing >= actorRadii.huntCos;
    }
    // Long-range sensing (the prey centroid) is its own pass, _sensePrey:
    // the sense radius is too wide for the pair walk.

    const lockRadius = actorRadii.lockRadius;
    if (hunterSees && distance2 <= lockRadius * lockRadius) {
      const actorOffset = actor * 3;
      const speed = normalize3(
        this.velocities[actorOffset],
        this.velocities[actorOffset + 1],
        this.velocities[actorOffset + 2]
      );
      const inverseDistance = 1 / Math.max(distance, EPSILON);
      const alignment =
        speed[0] * dx * inverseDistance +
        speed[1] * dy * inverseDistance +
        speed[2] * dz * inverseDistance;
      // A target given up on is not eligible again until it leaves range.
      if (
        target !== this.excludedTargets[actor] &&
        this._preferCandidate(
          distance2,
          alignment,
          this.targetDistance2[actor],
          this.targetAlignment[actor]
        )
      ) {
        this.pursuitTargets[actor] = target;
        this.targetAlignment[actor] = alignment;
        this.targetDistance2[actor] = distance2;
      }
    }

    // directThreat belongs to the prey and is proximity-driven. It does
    // not care whether this predator won target selection or is cooling down.
    // In the panic wave a scared fish senses a hunter a little farther away.
    const relations = this.config.relations;
    const preyDetection =
      this.derived.schools[targetSchool].threatRadius *
      (relations.panicModel === 'wave'
        ? 1 + (relations.panicSensingBoost ?? 0) * this.panic[target]
        : 1);
    if (distance2 <= preyDetection * preyDetection) {
      this.threatCounts[target] += 1;
      // Distance falloff: without it, every fish in a small tank would sit
      // at full panic permanently.
      const proximity = 1 - distance / Math.max(preyDetection, EPSILON);
      if (proximity > this.threatLevel[target]) {
        this.threatLevel[target] = proximity;
      }
      // Flee from the predator's predicted position, not its current one.
      const lead = this.config.relations.escapePredictionTime;
      const ao = actor * 3;
      // dx points from predator to prey, so the vector from the predator's
      // position after vel * lead to the prey is dx - vel * lead.
      const px = dx - this.velocities[ao] * lead;
      const py = dy - this.velocities[ao + 1] * lead;
      const pz = dz - this.velocities[ao + 2] * lead;
      const inverse = 1 / Math.max(Math.hypot(px, py, pz), EPSILON);
      const awayX = px * inverse;
      const awayY = py * inverse;
      const awayZ = pz * inverse;
      const velocityOffset = target * 3;
      const lateral = normalize3(
        this.velocities[velocityOffset + 1] * awayZ -
          this.velocities[velocityOffset + 2] * awayY,
        this.velocities[velocityOffset + 2] * awayX -
          this.velocities[velocityOffset] * awayZ,
        this.velocities[velocityOffset] * awayY -
          this.velocities[velocityOffset + 1] * awayX
      );
      add3(
        this.evadeForces,
        target,
        awayX +
          lateral[0] * this.config.relations.evadeLateralWeight,
        awayY +
          lateral[1] * this.config.relations.evadeLateralWeight,
        awayZ +
          lateral[2] * this.config.relations.evadeLateralWeight
      );
    }
  }

  /**
   * Fills each fish's list of its nearest same-school neighbors, at most
   * perception.neighborLimit of them, from fish within its school's widest
   * rule radius. A fish behind counts at BEHIND_PENALTY times its squared
   * distance, so nearer fish ahead win (as in Reynolds' evoflock).
   */
  _rankNearest() {
    const limit = Math.min(
      this.nearestCapacity,
      Math.max(0, Math.round(this.config.perception.neighborLimit ?? 0))
    );
    this.nearestLimit = limit;
    if (limit <= 0) return;
    this.nearestCounts.fill(0);
    const reach2 = this.derived.schools.map((school) => {
      const reach = Math.max(school.separationRadius, school.alignmentRadius, school.cohesionRadius);
      return reach * reach;
    });
    const score = (i, dx, dy, dz, distance2) => {
      const o = i * 3;
      const ahead =
        dx * this.velocities[o] + dy * this.velocities[o + 1] + dz * this.velocities[o + 2];
      return ahead > 0 ? distance2 : distance2 * BEHIND_PENALTY;
    };
    this.hash.forEachPairWithin(this.fishReach, (i, j) => {
      if (this.schoolIds[i] !== this.schoolIds[j]) return;
      const io = i * 3;
      const jo = j * 3;
      const dx = this.positions[jo] - this.positions[io];
      const dy = this.positions[jo + 1] - this.positions[io + 1];
      const dz = this.positions[jo + 2] - this.positions[io + 2];
      const distance2 = dx * dx + dy * dy + dz * dz;
      if (distance2 > reach2[this.schoolIds[i]]) return;
      // Sight last: it is the dearest test, and most pairs are gone by now.
      if (this._blocked(i, j)) return;
      this._offerNearest(i, j, score(i, dx, dy, dz, distance2), limit);
      this._offerNearest(j, i, score(j, -dx, -dy, -dz, distance2), limit);
    });
  }

  // Keeps fish's list sorted by score, at most `limit` long.
  _offerNearest(fish, other, value, limit) {
    const base = fish * this.nearestCapacity;
    let count = this.nearestCounts[fish];
    if (count >= limit) {
      if (value >= this.nearestScores[base + count - 1]) return;
      count -= 1;
    }
    let slot = count;
    while (slot > 0 && this.nearestScores[base + slot - 1] > value) {
      this.nearestScores[base + slot] = this.nearestScores[base + slot - 1];
      this.nearestIds[base + slot] = this.nearestIds[base + slot - 1];
      slot -= 1;
    }
    this.nearestScores[base + slot] = value;
    this.nearestIds[base + slot] = other;
    this.nearestCounts[fish] = count + 1;
  }

  /** Whether `other` is among `fish`'s nearest neighbors (always, with no limit). */
  _isNearest(fish, other) {
    if (!(this.nearestLimit > 0)) return true;
    const base = fish * this.nearestCapacity;
    const count = this.nearestCounts[fish];
    for (let k = 0; k < count; k += 1) {
      if (this.nearestIds[base + k] === other) return true;
    }
    return false;
  }

  /**
   * Long range: each hunter steers toward the centroid of the prey it senses,
   * within its huntSenseRadius and hunting view cone. The sense radius is
   * several times the lock radius, so predators close in smoothly from afar
   * instead of darting only once they are near. Uses the hash's per-cell
   * sums, so a wide radius costs little (SpatialHash3D.sumWithin).
   */
  _sensePrey() {
    const schools = this.derived.schools;
    const schoolCount = schools.length;
    if (!schools.some((school) => school.hunts)) return;
    this.hash.buildSchoolSums(this.schoolIds, schoolCount);
    const out = this._senseOut ?? (this._senseOut = new Float64Array(4));
    const wanted = new Uint8Array(schoolCount);
    for (let actor = 0; actor < this.count; actor += 1) {
      if (!this.alive[actor]) continue;
      const actorSchool = this.schoolIds[actor];
      const radii = schools[actorSchool];
      if (!radii.hunts) continue;
      let any = false;
      for (let school = 0; school < schoolCount; school += 1) {
        wanted[school] = this.relationMatrix[actorSchool][school] === 'pursuit' ? 1 : 0;
        if (wanted[school]) any = true;
      }
      if (!any) continue;
      const ao = actor * 3;
      const x = this.positions[ao];
      const y = this.positions[ao + 1];
      const z = this.positions[ao + 2];
      // The hunter's view cone gates sensing, as it gates lock-on, and so
      // do obstacles. Only obstacles within the sense radius can hide prey
      // from this hunter.
      let accept = null;
      const cone = radii.huntCos > -Infinity;
      const near = this._obstaclesNear(x, y, z, radii.huntSenseRadius);
      const walls = near.length > 0;
      if (cone || walls) {
        const h = cone
          ? normalize3(this.velocities[ao], this.velocities[ao + 1], this.velocities[ao + 2])
          : null;
        accept = (other) => {
          if (cone) {
            const o = other * 3;
            const dx = this.positions[o] - x;
            const dy = this.positions[o + 1] - y;
            const dz = this.positions[o + 2] - z;
            const d = Math.max(Math.hypot(dx, dy, dz), EPSILON);
            if ((dx * h[0] + dy * h[1] + dz * h[2]) / d < radii.huntCos) return false;
          }
          if (!walls) return true;
          const o = other * 3;
          return !sightBlocked(x, y, z, this.positions[o], this.positions[o + 1], this.positions[o + 2], near);
        };
      }
      // Without a cone, a cell that nothing can hide from the hunter counts
      // whole; only cells partly behind an obstacle go fish by fish.
      const wholeCell =
        !cone && walls
          ? (cx, cy, cz, half) => corridorClear(x, y, z, cx, cy, cz, half, near)
          : null;
      this.hash.sumWithin(x, y, z, radii.huntSenseRadius, wanted, accept, out, wholeCell);
      if (out[0] === 0) continue;
      add3(this.predationSums, actor, out[1], out[2], out[3]);
      this.predationCounts[actor] += out[0];
    }
  }

  // Each fish's reach, from its school's (deriveExperiment). Read by the
  // pair loops and set whenever the derived values are.
  _refreshReach() {
    if (!this.fishReach || this.fishReach.length !== this.count) {
      this.fishReach = new Float32Array(this.count);
    }
    const schools = this.derived?.schools ?? [];
    for (let index = 0; index < this.count; index += 1) {
      this.fishReach[index] = schools[this.schoolIds[index]]?.reach ?? 0;
    }
    // The obstacles that block sight, ready for _blocked.
    this.sightObstacles = prepareSightObstacles(this.config);
  }

  // The prepared obstacles whose bounds come within `radius` of a point.
  _obstaclesNear(x, y, z, radius) {
    const list = this._nearObstacles ?? (this._nearObstacles = []);
    list.length = 0;
    for (const o of this.sightObstacles) {
      const dx = o.x - x;
      const dz = o.z - z;
      const dy = o.kind === 'pillar' ? 0 : o.y - y;
      const reach = radius + (o.kind === 'pillar' ? o.r : o.bound);
      if (dx * dx + dy * dy + dz * dz <= reach * reach) list.push(o);
    }
    return list;
  }

  /**
   * Whether an obstacle stands between fish i and j. Obstacles block sight
   * (2026-12-02): such a pair does not interact at all, neither the three
   * rules, nor hunting, sensing, panic or capture.
   */
  _blocked(i, j) {
    if (this.sightObstacles.length === 0) return false;
    const io = i * 3;
    const jo = j * 3;
    const p = this.positions;
    return sightBlocked(p[io], p[io + 1], p[io + 2], p[jo], p[jo + 1], p[jo + 2], this.sightObstacles);
  }

  _pairPasses(interactionsEnabled = true) {
    this._rankNearest();
    // One walk over the pairs for both kinds. Same-school and cross-school
    // pairs used to be two walks of the whole grid; neither reads what the
    // other writes this step.
    this.hash.forEachPairWithin(this.fishReach, (i, j) => {
      this.metricsState.pairCount += 1;
      const io = i * 3;
      const jo = j * 3;
      const dx = this.positions[jo] - this.positions[io];
      const dy = this.positions[jo + 1] - this.positions[io + 1];
      const dz = this.positions[jo + 2] - this.positions[io + 2];
      const distance2 = dx * dx + dy * dy + dz * dz;
      // Beyond both reaches nothing between the two does anything (the cells
      // are cubes, so such pairs are handed over too); and sight, the dearest
      // test, comes after that.
      const reach = Math.max(this.fishReach[i], this.fishReach[j]);
      if (distance2 > reach * reach) return;
      if (this._blocked(i, j)) return;
      if (this.schoolIds[i] === this.schoolIds[j]) {
        this._sameSchoolPair(
          i,
          j,
          dx,
          dy,
          dz,
          distance2,
          interactionsEnabled
        );
        return;
      }
      this._crossSchoolPair(
        i,
        j,
        dx,
        dy,
        dz,
        distance2,
        interactionsEnabled
      );
    });
    if (interactionsEnabled) this._sensePrey();
  }

  /**
   * Wall and obstacle avoidance, after the steer-to-avoid idea in Reynolds' 1987
   * paper; the step-by-step search is this project's own.
   *
   * Cast a ray along the heading. If a surface is closer than the look-ahead
   * distance, turn the heading left and right (yaw) in angle steps until a
   * ray is clear; failing that, try pitching up or down; failing that, head
   * for the tank centre. Fish prefer turning to climbing.
   *
   * Leaves the chosen direction in avoidanceDirections and the hit distance
   * in avoidanceHits. Returns urgency: 0 when the way ahead is clear, rising
   * to 1 as the surface gets closer.
   */
  _lookAhead(index, point, vx, vy, vz) {
    const offset = index * 3;
    const locomotion = this.config.locomotion;
    const length = locomotion.avoidanceLookAhead;
    const margin = this.config.tank.wallMargin;
    this.avoidanceDirections[offset] = 0;
    this.avoidanceDirections[offset + 1] = 0;
    this.avoidanceDirections[offset + 2] = 0;
    this.avoidanceHits[index] = Infinity;
    const speed = Math.hypot(vx, vy, vz);
    if (length <= 0 || speed <= EPSILON) return 0;

    const field = this.distanceField;
    const clearanceAt = field?.clearance
      ? (candidate) => field.clearance(candidate)
      : (candidate) => sceneClearance(candidate, this.config);
    const heading = [vx / speed, vy / speed, vz / speed];
    const hit = castRay(clearanceAt, point, heading, length, margin);
    if (hit === Infinity) return 0;
    this.avoidanceHits[index] = hit;
    const clear = (direction) =>
      castRay(clearanceAt, point, direction, length, margin) === Infinity;

    const candidate = [0, 0, 0];
    let found = false;
    // Yaw sweep around the vertical axis, alternating left and right.
    const stepRadians = (locomotion.avoidanceAngleStep * Math.PI) / 180;
    const tries = Math.ceil(Math.PI / stepRadians);
    for (let k = 1; k <= tries && !found; k += 1) {
      for (const side of [1, -1]) {
        const angle = side * k * stepRadians;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        candidate[0] = heading[0] * cos + heading[2] * sin;
        candidate[1] = heading[1];
        candidate[2] = -heading[0] * sin + heading[2] * cos;
        if (clear(candidate)) {
          found = true;
          break;
        }
      }
    }
    // Pitch fallback, about the horizontal axis perpendicular to the heading
    // (floor or ceiling ahead).
    if (!found) {
      const axisLength = Math.hypot(heading[2], heading[0]);
      if (axisLength > EPSILON) {
        const ax = heading[2] / axisLength;
        const az = -heading[0] / axisLength;
        for (const angle of [0.6, -0.6, 1.1, -1.1]) {
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          // Rodrigues' rotation; the axis is perpendicular to the heading.
          candidate[0] = heading[0] * cos - az * heading[1] * sin;
          candidate[1] = heading[1] * cos + (az * heading[0] - ax * heading[2]) * sin;
          candidate[2] = heading[2] * cos + ax * heading[1] * sin;
          if (clear(candidate)) {
            found = true;
            break;
          }
        }
      }
    }
    if (!found) {
      candidate[0] = -point[0];
      candidate[1] = -point[1];
      candidate[2] = -point[2];
    }
    const norm = Math.hypot(candidate[0], candidate[1], candidate[2]);
    if (norm <= EPSILON) return 0;
    this.avoidanceDirections[offset] = candidate[0] / norm;
    this.avoidanceDirections[offset + 1] = candidate[1] / norm;
    this.avoidanceDirections[offset + 2] = candidate[2] / norm;
    return 1 - hit / length;
  }

  _energyRatio(index) {
    const capacity = Math.max(
      EPSILON,
      energyCapacityFor(this.config, this.config.schools[this.schoolIds[index]])
    );
    return this.energy[index] / capacity;
  }

  _canBurst(index) {
    if (!this.config.ecology?.enabled) return true;
    // A desperate fish ignores the energy threshold. This is the main reason
    // desperation exists: earlier a fish below 1/3 energy never lunged again,
    // so "too weak to sprint -> cannot catch -> hungrier" was a deadlock.
    if (this.desperation[index]) return true;
    const minRatio = Number.isFinite(this.config.ecology.minBurstEnergyRatio)
      ? this.config.ecology.minBurstEnergyRatio
      : 1 / 3;
    return this._energyRatio(index) >= minRatio;
  }

  /**
   * Desperation boosts pursuit speed only; exhaustion slows the fish everywhere.
   *
   * The boost must be limited to BURST. Otherwise fleeing fish speed up too,
   * prey and predator accelerate together, and the net effect is that large
   * fish can no longer catch small ones, the opposite of the intent.
   * Exhaustion is real weakness, so it applies in every state.
   */
  _desperationSpeedScale(index, state) {
    if (!this.config.ecology?.enabled) return 1;
    if (this.desperation[index]) {
      return state === 'burst'
        ? Math.max(1, this.config.ecology.desperationSpeedBoost ?? 1)
        : 1;
    }
    // Not armed and outside the desperation window: used up and not yet
    // recovered, i.e. exhausted.
    if (!this.desperationArmed[index]) {
      return Math.max(
        0.05,
        this.config.ecology.desperationExhaustedSpeed ?? 1
      );
    }
    return 1;
  }

  _movementState(index, target, threatened) {
    const state =
      target >= 0 && this.alive[target] && this._canBurst(index)
        ? 'burst'
        : threatened
          ? 'evade'
          : 'cruise';
    this.locomotionStates[index] =
      state === 'burst'
        ? LOCOMOTION.BURST
        : state === 'evade'
          ? LOCOMOTION.EVADE
          : LOCOMOTION.CRUISE;
    return state;
  }

  // Candidate comparison: nearest first. Distances within targetTieTolerance
  // of the farther one count as tied; ties go to the better aligned
  // candidate, then to the nearer one.
  _preferCandidate(distance2, alignment, bestDistance2, bestAlignment) {
    if (!(bestDistance2 < Infinity)) return true;
    if (!this._withinTieBand(distance2, bestDistance2)) {
      return distance2 < bestDistance2;
    }
    if (alignment !== bestAlignment) return alignment > bestAlignment;
    return distance2 < bestDistance2;
  }

  _withinTieBand(distanceA2, distanceB2) {
    const a = Math.sqrt(distanceA2);
    const b = Math.sqrt(distanceB2);
    return (
      Math.abs(a - b) <=
      this.config.relations.targetTieTolerance * Math.max(a, b)
    );
  }

  _distance2(a, b) {
    const ao = a * 3;
    const bo = b * 3;
    const dx = this.positions[bo] - this.positions[ao];
    const dy = this.positions[bo + 1] - this.positions[ao + 1];
    const dz = this.positions[bo + 2] - this.positions[ao + 2];
    return dx * dx + dy * dy + dz * dz;
  }

  _resolveLock(index, dt) {
    const relations = this.config.relations;
    const lockRadius = this.derived.schools[this.schoolIds[index]].lockRadius;
    const range2 = lockRadius * lockRadius;

    // A given-up target stops being excluded once it dies or leaves range.
    const excluded = this.excludedTargets[index];
    if (
      excluded >= 0 &&
      (!this.alive[excluded] || this._distance2(index, excluded) > range2)
    ) {
      this.excludedTargets[index] = -1;
    }

    const previous = this.lockedTargets[index];
    let next = -1;
    let previousDistance2 = Infinity;
    if (previous >= 0 && this.alive[previous]) {
      previousDistance2 = this._distance2(index, previous);
      // Leaving the lock radius drops the lock.
      if (previousDistance2 <= range2) {
        // Give up if no new closest distance is reached within giveUpSeconds.
        if (previousDistance2 < this.chaseBestDistance2[index]) {
          this.chaseBestDistance2[index] = previousDistance2;
          this.chaseStall[index] = 0;
          next = previous;
        } else {
          this.chaseStall[index] += dt;
          if (this.chaseStall[index] >= relations.giveUpSeconds) {
            this.excludedTargets[index] = previous;
          } else {
            next = previous;
          }
        }
      }
    }

    // Best candidate this step (_directedRelation already picked nearest first
    // and skipped the excluded target). With no lock, take it; with a lock,
    // switch only if it is clearly nearer, outside the tie band.
    const fresh = this.pursuitTargets[index];
    if (
      fresh >= 0 &&
      fresh !== next &&
      this.alive[fresh] &&
      fresh !== this.excludedTargets[index]
    ) {
      const freshDistance2 = this._distance2(index, fresh);
      if (
        next < 0 ||
        (freshDistance2 < previousDistance2 &&
          !this._withinTieBand(freshDistance2, previousDistance2))
      ) {
        next = fresh;
      }
    }

    if (next !== previous) {
      this.chaseBestDistance2[index] =
        next >= 0 ? this._distance2(index, next) : Infinity;
      this.chaseStall[index] = 0;
    }
    this.lockedTargets[index] = next;
    this.pursuitTargets[index] = next;
  }

  /**
   * Panic wave, one fish, one step. The input is the larger of two things:
   * the direct part, a hunter within the threat radius (0 at its edge, 1 at
   * contact) times a high gain and capped at 1, and the strongest panic
   * received from neighbors it sees. Panic rises through a triangular FIR
   * (panicRiseWeights), so each hop takes panicRiseTime and the wave moves
   * at a speed you can watch, and it falls no faster than an exponential
   * with time constant panicFadeTime, so it lingers after the hunter leaves.
   * A linear filter falls as fast as it rises; the max with the slow fade is
   * what makes it rise fast and fall slowly.
   */
  _updatePanicWave(index, dt) {
    const relations = this.config.relations;
    const direct = Math.min(
      1,
      Math.max(0, relations.panicDirectGain ?? 0) * this.threatLevel[index]
    );
    const input = Math.max(direct, this.socialPanic[index]);
    const weights = this._panicWeights();
    const base = index * PANIC_TAPS_MAX;
    const head = this.panicTapHead;
    this.panicTaps[base + head] = input;
    let filtered = 0;
    for (let k = 0; k < weights.length; k += 1) {
      filtered +=
        weights[k] *
        this.panicTaps[base + ((head - k + PANIC_TAPS_MAX) % PANIC_TAPS_MAX)];
    }
    const fade = Math.exp(-dt / Math.max(relations.panicFadeTime ?? 0, EPSILON));
    const panic = clamp(Math.max(filtered, this.panic[index] * fade), 0, 1);
    this.panic[index] = panic;
    return panic;
  }

  /** The rise filter's weights, rebuilt only when its length changes. */
  _panicWeights() {
    const seconds = this.config.relations.panicRiseTime ?? 0;
    const dt = this.config.runtime.fixedDt ?? 1 / 60;
    if (this._panicWeightsKey !== `${seconds}:${dt}`) {
      this._panicWeightsKey = `${seconds}:${dt}`;
      this._panicWeightsCache = panicRiseWeights(seconds, dt);
    }
    return this._panicWeightsCache;
  }

  /**
   * Panic wave: a scared fish's top speed, as a factor, 1 + boost x panic.
   * Small fish are many and a hunter's lunge is short, so prey that run
   * faster when scared make hunting cost the hunter more tries.
   */
  _panicSpeedScale(index) {
    const relations = this.config.relations;
    if (relations.panicModel !== 'wave') return 1;
    return 1 + Math.max(0, relations.panicSpeedBoost ?? 0) * this.panic[index];
  }

  _steerFish(index, dt, interactionsEnabled = true) {
    if (this._isFrozen(index)) return;
    if (!this.alive[index]) return;
    if (interactionsEnabled) this._resolveLock(index, dt);
    const offset = index * 3;
    const schoolIndex = this.schoolIds[index];
    const school = this.config.schools[schoolIndex];
    const cohesionCount = this.cohesionCounts[index];
    const alignmentCount = this.alignmentCounts[index];

    // Panic comes first because it scales alignment and cohesion. It combines
    // what the fish sees itself (continuous, distance-scaled) with what it
    // inherits from neighbors (the startle wave).
    const relations = this.config.relations;
    // The direct threat uses hysteresis: it latches when the hunter comes
    // within the startle radius and releases only beyond the release radius.
    const radii = this.derived.schools[schoolIndex];
    const wave = relations.panicModel === 'wave';
    let panic = 0;
    if (interactionsEnabled && wave) {
      panic = this._updatePanicWave(index, dt);
    } else if (interactionsEnabled) {
      const threat = this.threatLevel[index];
      const wasLatched = this.directLatch[index] === 1;
      if (!wasLatched && threat >= radii.startleLevel) {
        this.directLatch[index] = 1;
      } else if (wasLatched && threat < radii.releaseLevel) {
        this.directLatch[index] = 0;
      }
      const latched = this.directLatch[index] === 1;
      const enteredDirect = latched && !wasLatched;

      this.panicHold[index] = Math.max(0, this.panicHold[index] - dt);
      this.refractory[index] = Math.max(0, this.refractory[index] - dt);

      // Social trigger: the heard pulse is strong enough, the fish is not
      // latched by a direct threat, and it is not refractory. The refractory
      // period is essential; without it the pulse reflects around the school
      // forever.
      let emitPulse = enteredDirect;
      if (
        !latched &&
        this.heardSignal[index] >= radii.relayLevel &&
        this.refractory[index] <= 0
      ) {
        emitPulse = true;
        this.refractory[index] = relations.refractoryTime;
      }
      if (emitPulse) this.panicHold[index] = relations.holdTime;
      if (enteredDirect) {
        this.refractory[index] = Math.max(
          this.refractory[index],
          relations.refractoryTime
        );
      }

      // During a startle panic is pinned at full, which is what makes fish scatter.
      const panicTarget = Math.max(
        latched ? threat : 0,
        this.panicHold[index] > 0 ? 1 : 0
      );
      const rising = panicTarget > this.panic[index];
      this.panic[index] = approach(
        this.panic[index],
        panicTarget,
        rising ? relations.panicRiseRate : relations.panicDecayRate,
        dt
      );
      this.alarm[index] = emitPulse
        ? 1
        : this.alarm[index] *
          Math.exp(-dt / Math.max(relations.signalDecayTime, 1e-6));
      panic = this.panic[index];
    }
    // Scatter latch: enter above panicScatterEnter, leave only below
    // panicScatterExit. A single threshold flickers at the boundary.
    if (interactionsEnabled && !wave && relations.scatterLatch !== false) {
      const enter = relations.panicScatterEnter ?? 1;
      const exit = relations.panicScatterExit ?? 0;
      if (this.scattering[index]) {
        if (panic <= exit) this.scattering[index] = 0;
      } else if (panic >= enter) {
        this.scattering[index] = 1;
      }
    } else {
      this.scattering[index] = 0;
    }

    // Under threat cohesion drops (flash expansion). Synchrony comes from the
    // separate emergency alignment channel below, not from a larger
    // alignmentWeight. While bursting, social weights are suppressed instead
    // of multiplying the pursuit force by 10: the predator breaks away to
    // lunge, but the total force stays in range, motion stays smooth, and it
    // rejoins the school afterwards.
    const lockedOn =
      interactionsEnabled &&
      this.pursuitTargets[index] >= 0 && this.alive[this.pursuitTargets[index]];
    const socialScale = lockedOn
      ? this.config.locomotion.burstSocialSuppression
      : 1;
    // Body size deliberately does not make fish more solitary. A size-to-
    // sociality exponent was removed: it was a third size coupling, while size
    // should only trade against speed and stamina. Every hidden coupling adds
    // a balance dimension whose source nobody can trace.
    // Hunger loosens the school: alignment and cohesion fade as energy drops.
    const hunger = hungerResponse(this._energyRatio(index));
    // While scattering, cohesion goes to zero rather than being scaled by
    // cohesionDrop; that is what makes every fish flee on its own.
    const cohesionWeight =
      school.cohesionWeight *
      (this.scattering[index]
        ? 0
        : wave
          ? 1
          : Math.max(0, 1 - panic * relations.cohesionDrop)) *
      socialScale *
      (hunger ? hunger.cohesion : 1);
    // Receiver gain: a fish listens harder to its neighbors when they are
    // panicked and it is panicked too (neighbor panic x own panic), which lets
    // the wave push through layer by layer. This only strengthens alignment
    // steering; it does not raise panic, so it cannot feed itself.
    const receiverBoost = interactionsEnabled && !wave && relations.emergencyAlignment !== false
      ? Math.min(
          1 + relations.alignmentReceiverBoost * this.neighborPanic[index] * panic,
          relations.alignmentReceiverMax
        )
      : 1;
    const alignmentWeight =
      school.alignmentWeight *
      receiverBoost *
      socialScale *
      (hunger ? hunger.alignment : 1);

    const vx = this.velocities[offset];
    const vy = this.velocities[offset + 1];
    const vz = this.velocities[offset + 2];
    // The size-scaled top speed, the same one that caps actual speed. Earlier
    // steering aimed at the base maxSpeed while speed was capped lower, so a
    // large fish steered as if it could go faster than it can.
    // In the panic wave a scared fish is also faster (_panicSpeedScale), and
    // the steering aims at that raised speed too. The earlier prey speed
    // boost (panicSpeedFactor, removed 2026-11-07) raised only the cap while
    // steering still aimed at the normal top speed, so it never took effect.
    const ruleMaxSpeed = effectiveMaxSpeed(this.config, school) * this._panicSpeedScale(index);
    const ruleMaxForce = this.config.locomotion.maxForce;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    const applyRule = (dxr, dyr, dzr, weight) => {
      if (weight === 0) return;
      steerToward(
        dxr,
        dyr,
        dzr,
        vx,
        vy,
        vz,
        ruleMaxSpeed,
        ruleMaxForce,
        STEER_SCRATCH
      );
      fx += STEER_SCRATCH[0] * weight;
      fy += STEER_SCRATCH[1] * weight;
      fz += STEER_SCRATCH[2] * weight;
    };

    // Separation uses a higher safetySpeed under panic, so fleeing fish give
    // way to each other more strongly.
    // The panic wave leaves safetySpeed alone and raises the separation weight
    // instead: 1 + K x panic^n, so the most scared fish burst apart and the
    // effect falls off steeply away from them.
    const safetySpeed = ruleMaxSpeed * (wave ? 1 : 1 + 0.25 * panic);
    const separationWeight = wave
      ? school.separationWeight *
        (1 +
          (relations.panicSeparationBoost ?? 0) *
            panic ** (relations.panicSeparationPower ?? 2))
      : school.separationWeight;
    steerToward(
      this.separation[offset],
      this.separation[offset + 1],
      this.separation[offset + 2],
      vx,
      vy,
      vz,
      safetySpeed,
      ruleMaxForce,
      STEER_SCRATCH
    );
    fx += STEER_SCRATCH[0] * separationWeight;
    fy += STEER_SCRATCH[1] * separationWeight;
    fz += STEER_SCRATCH[2] * separationWeight;
    if (cohesionCount > 0) {
      applyRule(
        this.cohesionSums[offset] / cohesionCount - this.positions[offset],
        this.cohesionSums[offset + 1] / cohesionCount -
          this.positions[offset + 1],
        this.cohesionSums[offset + 2] / cohesionCount -
          this.positions[offset + 2],
        cohesionWeight
      );
    }
    if (alignmentCount > 0) {
      applyRule(
        this.alignmentSums[offset] / alignmentCount,
        this.alignmentSums[offset + 1] / alignmentCount,
        this.alignmentSums[offset + 2] / alignmentCount,
        alignmentWeight
      );
    }

    // Escape direction. Design rule: only fish that directly perceive a
    // predator get a geometric escape vector. Socially panicked fish know only
    // their neighbors' headings, not the predator's position; anything else
    // would be omniscience. They turn with the school through alignment.
    const ex = this.evadeForces[offset];
    const ey = this.evadeForces[offset + 1];
    const ez = this.evadeForces[offset + 2];
    const escapeMagnitude = Math.hypot(ex, ey, ez);
    const inverseEscape = escapeMagnitude > EPSILON ? 1 / escapeMagnitude : 0;
    // Emergency alignment: one fish that sees danger outweighs the average of
    // twenty calm neighbors. This is what actually carries the startle wave.
    // It is off while scattering; otherwise it keeps pulling fish that want to
    // split back onto one heading, and they never flee separately.
    if (
      interactionsEnabled &&
      this.emergencyUrgency[index] > 0 &&
      !this.scattering[index]
    ) {
      const emergency = normalize3(
        this.emergencyAlign[offset],
        this.emergencyAlign[offset + 1],
        this.emergencyAlign[offset + 2]
      );
      applyRule(
        emergency[0],
        emergency[1],
        emergency[2],
        relations.emergencyAlignmentWeight * this.emergencyUrgency[index]
      );
    }

    // Escape strength follows how close the nearest predator is (directThreat:
    // 1 at contact, 0 at the edge of threatRadius), amplified by the fish's own
    // panic. The amplifier is 1 + k * panic rather than k * panic, so a fish
    // that sees a predator before its panic latches still moves away.
    const directThreat = interactionsEnabled
      ? this.threatLevel[index]
      : 0;
    const threatened =
      interactionsEnabled && panic > relations.panicMinTrigger;
    if (directThreat > 0) {
      applyRule(
        ex * inverseEscape,
        ey * inverseEscape,
        ez * inverseEscape,
        relations.evadeWeight *
          directThreat *
          (wave ? 1 : 1 + (relations.evadePanicBoost ?? 0) * panic)
      );
    }
    // Panic wave: turn to the heading of neighbors more scared than this
    // fish (see _receivePanic). Only fish that sense the hunter themselves
    // flee from it; the rest run the way the scared ones run.
    if (wave && interactionsEnabled && this.followStrength[index] > 0) {
      applyRule(
        this.followSums[offset],
        this.followSums[offset + 1],
        this.followSums[offset + 2],
        (relations.panicFollowWeight ?? 0) * this.followStrength[index]
      );
    }

    const localPredationCount = interactionsEnabled
      ? this.predationCounts[index]
      : 0;
    // Hunting steer has two mutually exclusive states:
    //   locked  a target is locked -> steer toward that fish only
    //   scan    no lock            -> steer toward the centroid of prey in
    //                                 sensing range (long-range approach)
    // Earlier both forces were applied together. When the locked prey sat at
    // the edge of its school, the centroid force pulled toward the school
    // center and the lunge pulled toward the one fish; at 1.05 : 2.2 the
    // centroid force was strong enough to bend the lunge but not to dominate,
    // so the sum cut diagonally into the empty space between them. That was
    // the odd turning during hunts.
    // A lock ends scanning whether or not the fish can burst. Capture has no
    // burst requirement (a locked target inside capture radius is eaten even
    // by a fish too weak to sprint), so keeping the centroid force on low
    // energy tied two independent things together. Once the target is chosen,
    // pulling toward the prey school's centroid only drags the predator away
    // from it.
    // Both states use the same pursuitWeight; only the direction changes. The
    // burst force is added on top when energy allows and is not part of this
    // choice.
    const lockedTarget = interactionsEnabled ? this.pursuitTargets[index] : -1;
    const hasLock = lockedTarget >= 0 && this.alive[lockedTarget];
    const bursting = hasLock && this._canBurst(index);
    const huntState = hasLock ? 'locked' : localPredationCount > 0 ? 'scan' : null;
    if (huntState) {
      let hx;
      let hy;
      let hz;
      if (huntState === 'locked') {
        const lo = lockedTarget * 3;
        hx = this.positions[lo] - this.positions[offset];
        hy = this.positions[lo + 1] - this.positions[offset + 1];
        hz = this.positions[lo + 2] - this.positions[offset + 2];
      } else {
        hx = this.predationSums[offset] / localPredationCount - this.positions[offset];
        hy =
          this.predationSums[offset + 1] / localPredationCount -
          this.positions[offset + 1];
        hz =
          this.predationSums[offset + 2] / localPredationCount -
          this.positions[offset + 2];
      }
      applyRule(
        hx,
        hy,
        hz,
        // A desperate fish also pursues harder. Speed alone gives a fast fish
        // that does not turn toward its prey, which just darts around.
        this.config.relations.pursuitWeight *
          (this.desperation[index]
            ? Math.max(1, this.config.ecology?.desperationPursuitBoost ?? 1)
            : 1)
      );
    }

    const target = lockedTarget;
    if (bursting) {
      const targetOffset = target * 3;
      // Use the distance to the locked fish. targetDistance2 belongs to this
      // step's best candidate, which can be a different fish; earlier this read
      // it and computed the lead on the wrong fish.
      const distance = Math.sqrt(this._distance2(index, target));
      // Time to cover the distance at the hunter's own (size-scaled) top
      // speed, the same speed its steering aims at. Until 2026-12-01 this
      // divided by the base maxSpeed, so a large hunter's lead was computed
      // for a speed it does not swim at.
      const lookAhead = Math.min(
        this.config.locomotion.interceptLookAhead,
        distance / Math.max(EPSILON, effectiveMaxSpeed(this.config, school))
      );
      const ix =
        this.positions[targetOffset] +
        this.velocities[targetOffset] * lookAhead;
      const iy =
        this.positions[targetOffset + 1] +
        this.velocities[targetOffset + 1] * lookAhead;
      const iz =
        this.positions[targetOffset + 2] +
        this.velocities[targetOffset + 2] * lookAhead;
      const pursuit = normalize3(
        ix - this.positions[offset],
        iy - this.positions[offset + 1],
        iz - this.positions[offset + 2]
      );
      // Burst pursuit also goes through normalized steering. Earlier it was a
      // raw force x10, more than twice all other rules combined, with no
      // velocity subtraction and no maxForce clamp: a locked fish effectively
      // left its school, which made multi-school scenes look like colliding ions.
      applyRule(
        pursuit[0],
        pursuit[1],
        pursuit[2],
        this.config.relations.burstWeight
      );
    }

    // Foraging steer, only when actually hungry (see ecology.seekHungerRatio
    // in experiment-config.js). The direction is the 1/d-weighted centroid of
    // particles in sensing range, not the nearest particle, which makes a fish
    // fixate and jitter when only one is left. With no particle in range there
    // is no force: the fish does not know where to go and does not pretend to.
    if (this.config.ecology?.enabled && this.config.plankton?.enabled) {
      const seekGate =
        energyCapacityFor(this.config, school) *
        (this.config.ecology.seekHungerRatio ?? 0.5);
      const energy = this.energy[index];
      if (energy < seekGate && seekGate > EPSILON) {
        // Urgency runs from 0 at the threshold to 1 at empty; hungrier fish turn harder.
        const urgency = Math.min(1, Math.max(0, 1 - energy / seekGate));
        const toFood = this.food.directionAt(
          this.positions[offset],
          this.positions[offset + 1],
          this.positions[offset + 2]
        );
        if (toFood) {
          // A hunter locked on prey cannot graze, so plankton pulls it only as
          // weakly as its own school does. At full weight a hungry hunter was
          // dragged mid-chase toward food it was not allowed to eat.
          applyRule(
            toFood[0],
            toFood[1],
            toFood[2],
            this.config.locomotion.forageWeight * urgency * socialScale
          );
        }
      }
    }

    const point = [
      this.positions[offset],
      this.positions[offset + 1],
      this.positions[offset + 2],
    ];
    const avoidanceUrgency = this._lookAhead(index, point, vx, vy, vz);
    if (avoidanceUrgency > 0) {
      applyRule(
        this.avoidanceDirections[offset],
        this.avoidanceDirections[offset + 1],
        this.avoidanceDirections[offset + 2],
        this.config.locomotion.avoidanceWeight * (1 + avoidanceUrgency * 2)
      );
    }

    this.wanderPhases[index] += dt * this.wanderRates[index];
    const phase = this.wanderPhases[index];
    fx += Math.sin(phase * 1.31) * this.config.locomotion.wanderWeight;
    fy += Math.sin(phase * 1.73 + 2.1) * this.config.locomotion.wanderWeight;
    fz += Math.cos(phase * 1.17) * this.config.locomotion.wanderWeight;

    const force = normalize3(fx, fy, fz);
    // Bursting gets a modest extra force budget. Earlier the budget was
    // multiplied by burstWeight (10), which raised the clamp from 5.2 to 52
    // and effectively removed it.
    const forceBudget =
      target >= 0 && this.alive[target]
        ? this.config.locomotion.maxForce *
          this.config.locomotion.burstForceBudget
        : this.config.locomotion.maxForce;
    const forceMagnitude = Math.min(
      forceBudget,
      force[3]
    );
    const oldVx = this.velocities[offset];
    const oldVy = this.velocities[offset + 1];
    const oldVz = this.velocities[offset + 2];
    let nextVx = oldVx + force[0] * forceMagnitude * dt;
    let nextVy = oldVy + force[1] * forceMagnitude * dt;
    let nextVz = oldVz + force[2] * forceMagnitude * dt;
    const nextDirection = normalize3(nextVx, nextVy, nextVz);
    const oldDirection = normalize3(oldVx, oldVy, oldVz);
    const dot = clamp(
      oldDirection[0] * nextDirection[0] +
        oldDirection[1] * nextDirection[1] +
        oldDirection[2] * nextDirection[2],
      -1,
      1
    );
    const angle = Math.acos(dot);
    // A locked hunter turns at its normal rate. It used to turn at 0.4 of it
    // (burstTurnFactor, removed 2026-12-01; see experiment-config.js).
    const turnSpeed =
      effectiveTurnSpeed(this.config, school) *
      (this.config.relations.panicModel === 'wave'
        ? 1
        : 1 + this.panic[index] * this.config.relations.panicTurnBoost);
    const turnAlpha =
      angle <= EPSILON
        ? 1
        : Math.min(1, (turnSpeed * dt) / angle);
    let turned = normalize3(
      oldDirection[0] * (1 - turnAlpha) + nextDirection[0] * turnAlpha,
      oldDirection[1] * (1 - turnAlpha) + nextDirection[1] * turnAlpha,
      oldDirection[2] * (1 - turnAlpha) + nextDirection[2] * turnAlpha
    );
    // Pitch clamp: fish do not climb or dive vertically like submarines.
    // Without it, fleeing fish would shoot straight up and down.
    const maxPitch = (this.config.locomotion.maxPitchDegrees * Math.PI) / 180;
    const horizontal = Math.hypot(turned[0], turned[2]);
    const pitch = Math.atan2(turned[1], Math.max(horizontal, EPSILON));
    if (Math.abs(pitch) > maxPitch) {
      turned = normalize3(
        turned[0],
        Math.max(horizontal, EPSILON) * Math.tan(Math.sign(pitch) * maxPitch),
        turned[2]
      );
    }
    let desiredSpeed = nextDirection[3];
    const cruiseSpeed =
      school.cruiseSpeed * sustainedSpeedScale(this.config, school);
    if (desiredSpeed < cruiseSpeed) {
      desiredSpeed = approach(desiredSpeed, cruiseSpeed, 3, dt);
    }
    const state = this._movementState(index, target, threatened);
    const maxSpeed = effectiveMaxSpeed(this.config, school) * this._panicSpeedScale(index);
    desiredSpeed = Math.min(maxSpeed, desiredSpeed);
    const hungerSpeed = hungerResponse(this._energyRatio(index));
    if (hungerSpeed) desiredSpeed *= hungerSpeed.speed;
    desiredSpeed *= this._desperationSpeedScale(index, state);
    nextVx = turned[0] * desiredSpeed;
    nextVy = turned[1] * desiredSpeed;
    nextVz = turned[2] * desiredSpeed;
    set3(this.velocities, index, nextVx, nextVy, nextVz);
  }

  /**
   * Schools in different chambers do not exist for each other: every relation
   * between them becomes ignore.
   *
   * Separate bounds are not enough, because a box stops bodies but not sight.
   * Measured with a 0.10 m gap between sub-tanks, the 0.33 m capture radius
   * reached across the divider (2 captures in 30 s); even with a 1.0 m gap
   * the 1.18 m sensing radius still covered the full tank height, panic still
   * reached 0.895 and pursuits still started. Widening the gap does not fix it.
   *
   * The relation matrix is the cheapest cut: predation, evasion, panic and
   * target locking all read it, so one ignore makes the two sides mutually
   * invisible, which is what two tanks really means. Social forces
   * (alignment, cohesion) only act within a school and are unaffected.
   */
  _isolateChambers() {
    const schools = this.config.schools;
    if (!schools.some((school) => school.chamber !== undefined)) return;
    for (let a = 0; a < schools.length; a += 1) {
      for (let b = 0; b < schools.length; b += 1) {
        if (a === b) continue;
        if (schools[a].chamber === schools[b].chamber) continue;
        this.relationMatrix[a][b] = 'ignore';
      }
    }
  }

  /**
  /**
   * Freeze some chambers: fish there hold still and take no part in predation.
   *
   * With two tanks on screen, simultaneous chases on both sides are too much
   * to follow. Freezing is per chamber rather than a global pause: a global
   * pause stops both sides together, while a per-chamber freeze lets the
   * viewer watch one side at a time.
   *
   * This is runtime state rather than config, because changing config
   * triggers validation and a rebuild, and pausing should not rearrange fish.
   */
  setFrozenChambers(chambers = []) {
    const frozen = new Set(chambers);
    const count = this.config.schools.length;
    if (!this.chamberTargets || this.chamberTargets.length !== count) {
      this.chamberTargets = new Float32Array(count).fill(1);
      this.chamberScales = new Float32Array(count).fill(1);
    }
    this.config.schools.forEach((school, index) => {
      this.chamberTargets[index] =
        school.chamber !== undefined && frozen.has(school.chamber) ? 0 : 1;
    });
  }

  /**
   * Each chamber's time scale approaches its target exponentially instead of
   * jumping to 0 or 1.
   *
   * A hard freeze looks stuck; easing in and out looks like stopping. Below a
   * threshold the value snaps to 0: an exponential never reaches 0, so
   * without the snap fish would drift forever at an invisible speed and
   * capture checks would keep running.
   */
  _easeChamberScales(dt) {
    if (!this.chamberTargets) return;
    const k = 1 - Math.exp(-CHAMBER_EASE_RATE * dt);
    for (let i = 0; i < this.chamberTargets.length; i += 1) {
      const target = this.chamberTargets[i];
      let value = this.chamberScales[i] + (target - this.chamberScales[i]) * k;
      if (target === 0 && value < CHAMBER_STOP_EPSILON) value = 0;
      else if (target === 1 && value > 1 - CHAMBER_STOP_EPSILON) value = 1;
      this.chamberScales[i] = value;
    }
  }

  /** This fish's current time scale: 1 = normal, 0 = fully stopped. */
  _timeScaleFor(index) {
    return this.chamberScales?.[this.schoolIds[index]] ?? 1;
  }

  _isFrozen(index) {
    return this._timeScaleFor(index) === 0;
  }

  /**
   * Per-school activity bounds. A school without bounds uses the whole tank.
   *
   * The tank walls are a hard clamp (_integrate rewrites coordinates rather
   * than adding a force), so splitting that box per school is enough to show
   * two tanks with zero leakage, without actually creating a second tank.
   *
   * A partition obstacle would not work: obstacle avoidance is a soft
   * steering force, not a hard constraint, and a startled fish fleeing at
   * full speed can push straight through it. Two isolated environments cannot
   * be shown with a wall that leaks.
   */
  _refreshSchoolBounds() {
    const tank = this.config.tank;
    const margin = tank.wallMargin;
    this._schoolBounds = this.config.schools.map((school) => {
      const box = school.bounds;
      return {
        center: [box?.centerX ?? 0, box?.centerY ?? 0, box?.centerZ ?? 0],
        half: [
          Math.max(EPSILON, (box?.width ?? tank.width) / 2 - margin),
          Math.max(EPSILON, (box?.height ?? tank.height) / 2 - margin),
          Math.max(EPSILON, (box?.depth ?? tank.depth) / 2 - margin),
        ],
      };
    });
  }

  _integrate(index, dt) {
    if (!this.alive[index] || this._isFrozen(index)) return;
    const offset = index * 3;
    this.positions[offset] += this.velocities[offset] * dt;
    this.positions[offset + 1] += this.velocities[offset + 1] * dt;
    this.positions[offset + 2] += this.velocities[offset + 2] * dt;
    if (!this._schoolBounds) this._refreshSchoolBounds();
    const bounds = this._schoolBounds[this.schoolIds[index]];
    for (let axis = 0; axis < 3; axis += 1) {
      const low = bounds.center[axis] - bounds.half[axis];
      const high = bounds.center[axis] + bounds.half[axis];
      if (this.positions[offset + axis] < low) {
        this.positions[offset + axis] = low;
        this.velocities[offset + axis] = Math.abs(
          this.velocities[offset + axis]
        );
      } else if (this.positions[offset + axis] > high) {
        this.positions[offset + axis] = high;
        this.velocities[offset + axis] = -Math.abs(
          this.velocities[offset + axis]
        );
      }
    }
  }

  /**
   * Transitional. External code (metrics, the panel, tests, fingerprint
   * tooling) still reads and writes a tank-wide plankton total. This accessor
   * should go together with the move to spatial plankton, after which a total
   * is no longer a meaningful quantity.
   */
  get planktonLevel() {
    return this.food.level;
  }

  set planktonLevel(value) {
    this.food.level = value;
  }

  /**
   * Number of living fish in a school, looked up by school id. Callers that
   * poll every frame should use this rather than metrics(), which also
   * computes predator pairs, telemetry and closure times. Returns 0 when the
   * school is not found (the config can briefly disagree during a switch).
   *
   * It must not be named aliveCount: the class already has an aliveCount that
   * takes an index. The later definition would silently override the earlier
   * one, the id would be used as an index into schoolRanges, and it would
   * crash on range.start.
   */
  aliveCountFor(schoolId) {
    const index = this.config.schools.findIndex(
      (school) => school.id === schoolId
    );
    if (index < 0 || !this.schoolRanges?.[index]) return 0;
    return this._activeSchoolCount(index);
  }

  _activeSchoolCount(schoolIndex) {
    const range = this.schoolRanges[schoolIndex];
    let count = 0;
    for (let index = range.start; index < range.end; index += 1) {
      count += this.alive[index];
    }
    return count;
  }

  /** Corpses rise slowly to the surface and stay there. */
  _floatCorpses(dt) {
    // Rising is an acceleration, not a fixed rate. Earlier riseSpeed * t was
    // added as a velocity offset, with the fade progress t hand-building a
    // "barely moves right after death" ease-in. With buoyant acceleration that
    // ease-in comes for free, since velocity grows from 0 on its own. Together
    // with the existing drag it gives a terminal velocity of accel / drag: the
    // corpse speeds up, then drifts steadily, the real shape of buoyancy
    // against water resistance.
    const riseAccel = Math.max(
      0,
      this.config.ecology.corpseRiseAccel ?? 0.15
    );
    const drag = Math.max(0, this.config.ecology.corpseDrag ?? 2.4);
    const margin = this.config.tank.wallMargin;
    const half = [
      this.config.tank.width / 2 - margin,
      this.config.tank.height / 2 - margin,
      this.config.tank.depth / 2 - margin,
    ];
    for (let index = 0; index < this.count; index += 1) {
      if (!this.corpse[index]) continue;
      this.corpseAge[index] += dt;
      const offset = index * 3;
      // Leftover momentum decays exponentially, so the body glides and stops.
      const damping = Math.exp(-drag * dt);
      this.velocities[offset] *= damping;
      this.velocities[offset + 1] *= damping;
      this.velocities[offset + 2] *= damping;
      // Buoyancy adds a little upward velocity each step. Drag has already
      // been applied above, so the two converge to riseAccel / drag.
      this.velocities[offset + 1] += riseAccel * dt;
      this.positions[offset] += this.velocities[offset] * dt;
      this.positions[offset + 1] += this.velocities[offset + 1] * dt;
      this.positions[offset + 2] += this.velocities[offset + 2] * dt;
      for (let axis = 0; axis < 3; axis += 1) {
        const limit = half[axis];
        const value = this.positions[offset + axis];
        if (value > limit) this.positions[offset + axis] = limit;
        else if (value < -limit) this.positions[offset + axis] = -limit;
      }
    }
  }

  _killFish(index, reason) {
    if (!this.alive[index]) return false;
    this.alive[index] = 0;
    const schoolIndex = this.schoolIds[index];
    if (reason === 'captured') {
      this.deathCounts[schoolIndex].captured += 1;
    } else if (reason === 'starved') {
      this.deathCounts[schoolIndex].starved += 1;
      // The corpse is the fish model itself: it stays in place, turns grey and
      // slowly rises. Real dead fish mostly float on gas left in the swim bladder.
      this.corpse[index] = 1;
      this.corpseAge[index] = 0;
      // Velocity is not zeroed: the body glides on its momentum before
      // stopping, so death has a visible process.
    }
    return true;
  }

  _updateEcology(dt) {
    if (!this.config.ecology?.enabled) return;
    this.food.regrow(dt);
    // Each meal is split three ways: the fish itself, nearby fish, and the
    // whole school. See experiment-config.js.
    const planktonEnergy = Math.max(
      0,
      this.config.ecology.planktonEnergy ?? 0.132
    );

    const planktonOn = this.config.plankton.enabled && this.food.hasFood;

    for (let index = 0; index < this.count; index += 1) {
      if (!this.alive[index]) continue;
      const schoolIndex = this.schoolIds[index];
      const school = this.config.schools[schoolIndex];
      if (!(school.grazeRate > 0)) continue;
      // Grazing rate scales with body size. school.grazeRate is a multiplier;
      // the real rate also multiplies size^grazeSizeExponent. Larger fish
      // graze more (gill and mouth area), but not enough to cover their
      // size^0.75 metabolism, and the gap is what they have to hunt for.
      const grazeRate =
        school.grazeRate *
        Math.pow(
          Math.max(EPSILON, school.size),
          this.config.ecology.grazeSizeExponent ?? 0
        );
      // Hunting comes first: a fish locked on prey does not graze. Medium and
      // large schools are almost always hunting, so they graze least; the
      // small school never hunts (its size ratios fall on the evade side), so
      // it lives on plankton.
      if (this.pursuitTargets[index] >= 0) continue;
      // Capacity scales with body size, so the limit is per fish, not computed
      // once outside the loop.
      const capacityLimit = energyCapacityFor(this.config, school);
      // Hunger gate: a full fish does not eat. This is what keeps plankton
      // sustainable. Earlier, unconstrained grazing consumed 64/s against 18/s
      // of regrowth, emptied the stock within seconds, and at level 0 it never
      // recovered. Eating only below the threshold settles at about 4/s, a
      // 4.5x margin.
      const hungerGate =
        capacityLimit * (this.config.ecology.grazeHungerRatio ?? 0.8);
      if (this.energy[index] >= hungerGate) continue;
      const attemptChance = Math.min(1, grazeRate * dt * 4);
      if (this.rng.next() > attemptChance) continue;

      const offset = index * 3;
      let gain = 0;
      let ate = false;

      // Corpses are no longer food. They rise and get pinned against the
      // walls, and carrionRadius was only 0.08, so they were almost never
      // eaten: dead code with a config knob. More importantly, dead fish
      // feeding living ones is positive feedback: after one wave dies the rest
      // survive more easily, the opposite of schools dying off group by group.
      // The floating corpse visual stays, since a fish rising belly-up is the
      // only visible sign that one just died.
      if (planktonOn) {
        const maxIntake = Math.max(
          0,
          this.config.plankton.maxIntakePerFish
        );
        // Food available here, not tank-wide: bites within reach of this
        // position.
        const available = this.food.availableAt(
          this.positions[offset],
          this.positions[offset + 1],
          this.positions[offset + 2]
        );
        const requested = planktonIntake({
          available,
          maxIntake,
          // Half-saturation on the local scale. available is already the
          // stock within reach; a constant based on whole-tank capacity would
          // make the saturation term crush intake to zero.
          halfSaturation: this.food.halfSaturation,
        });
        // Energy follows what was actually taken, not what was requested.
        // Holling type II gives the desired intake, but particles are discrete
        // (whole bites only), so the actual amount is often smaller. Earlier
        // energy was granted on the request and take()'s return value was
        // discarded, so the reported intake and the fish's energy gain disagreed.
        const intake =
          requested > 0
            ? this.food.take(
                this.positions[offset],
                this.positions[offset + 1],
                this.positions[offset + 2],
                requested
              )
            : 0;
        if (intake > 0) {
          this.planktonConsumed += intake;
          // Full intake keeps the existing recovery; scarce food scales it down
          // with actual intake. Earlier the energy conversion knob was never
          // read here and only appeared in the panel.
          const intakeFraction =
            maxIntake > EPSILON ? intake / maxIntake : 0;
          // Not multiplied by grazeRate, which already sets how often a fish
          // eats; multiplying the gain too would square the same parameter.
          // Under the default config that gave a large fish with grazeRate
          // 0.01 one ten-thousandth of a small fish's plankton income, while
          // its drain was 1.8x. What a bite is worth should not depend on who
          // eats it.
          gain = planktonEnergy * intakeFraction;
          ate = true;
        }
      }

      if (!ate || gain <= 0) continue;
      this._shareMeal(index, gain);
      this._record('feed', offset);
    }

    // Distribute each school's pool evenly among its living fish. Energy above
    // capacity is discarded, not carried to the next step.
    const perFishShare = this.energyPools.map((pool, schoolIndex) => {
      if (!(pool > 0)) return 0;
      const alive = this._activeSchoolCount(schoolIndex);
      return alive > 0 ? pool / alive : 0;
    });
    this.energyPools.fill(0);
    for (let index = 0; index < this.count; index += 1) {
      if (!this.alive[index]) continue;
      const schoolIndex = this.schoolIds[index];
      const bonus = perFishShare[schoolIndex];
      if (bonus > 0) {
        this.energy[index] = Math.min(
          energyCapacityFor(this.config, this.config.schools[schoolIndex]),
          this.energy[index] + bonus
        );
      }
    }

    const eco = this.config.ecology;
    // Detail switches (tier 6). Without desperation a starving fish never
    // enters the sprint; without debt the sprint pays its whole cost at once.
    const desperationOn = eco.desperation !== false;
    const costShare =
      eco.desperationDebt === false ? 1 : clamp(eco.desperationCostShare ?? 1, 0, 1);
    const settleSeconds = Math.max(0.01, eco.debtSettleSeconds ?? 10);

    const starved = [];
    for (let index = 0; index < this.count; index += 1) {
      if (!this.alive[index]) continue;
      const school = this.config.schools[this.schoolIds[index]];
      // Thresholds follow this fish's own capacity.
      const fishCapacity = energyCapacityFor(this.config, school);
      const enterAt = fishCapacity * (eco.desperationEnterRatio ?? 0);
      const recoverAt = fishCapacity * (eco.desperationRecoverRatio ?? 1);
      const sprinting = this.locomotionStates[index] === LOCOMOTION.BURST;
      const restDrain = metabolicRate(this.config, school, false) * dt;
      const sprintDrain = sprinting
        ? metabolicRate(this.config, school, true) * dt - restDrain
        : 0;
      let drain = restDrain + sprintDrain;

      // Desperation. The latch re-arms once energy reaches the recovery line,
      // which also ends exhaustion.
      if (this.energy[index] >= recoverAt) this.desperationArmed[index] = 1;
      if (this.desperation[index]) {
        // Timer expired without recovering: leave desperation and become
        // exhausted (armed stays 0, speed x desperationExhaustedSpeed).
        if (this.elapsed >= this.desperationUntil[index]) {
          this.desperation[index] = 0;
        }
      } else if (
        desperationOn &&
        this.desperationArmed[index] &&
        enterAt > EPSILON &&
        this.energy[index] < enterAt
      ) {
        this.desperation[index] = 1;
        this.desperationArmed[index] = 0;
        this.desperationUntil[index] =
          this.elapsed + Math.max(0, eco.desperationSeconds ?? 0);
      }

      // During desperation only part of the cost is paid now; the rest becomes
      // debt. Eating does not erase debt: it keeps draining energy and can
      // still kill at 0, so the fish dies of the bill coming due. That is what
      // an inherited cost looks like for a single fish.
      //
      // Only the sprint is borrowed: resting costs are always paid at once.
      // Earlier the deferred part was taken from all drain, resting included.
      if (this.desperation[index] && costShare < 1 && sprintDrain > 0) {
        const deferred = sprintDrain * (1 - costShare);
        this.debt[index] += deferred;
        this.debtRate[index] = this.debt[index] / settleSeconds;
        drain -= deferred;
      }
      // Paid back at a steady rate, so a debt is cleared debtSettleSeconds after
      // the last sprint that added to it. Earlier each step paid a fraction of
      // what remained, which never quite reached zero.
      if (this.debt[index] > 0) {
        const settle = Math.min(this.debt[index], this.debtRate[index] * dt);
        this.debt[index] -= settle;
        drain += settle;
      }

      // Subtraction needs no upper clamp (x - drain <= x <= capacity). Earlier
      // a Math.min copied from the energy-gain code sat here and never fired.
      this.energy[index] -= drain;
      if (this.energy[index] <= 0) starved.push(index);
    }
    for (const index of starved) this._killFish(index, 'starved');
    this._floatCorpses(dt);
    if (this.config.runtime.mode === 'ecology') {
      const aliveCounts = this.config.schools.map((_, schoolIndex) =>
        this._activeSchoolCount(schoolIndex)
      );
      this.ecologyStatus = ecologyOutcome(aliveCounts);
    }
  }

  /**
   * Prey at the mouth that is not the locked target: any fish this predator
   * hunts, and, while incidentalCapture is on, a fish too small to be worth
   * chasing (size ratio above KMax). Nearest wins.
   *
   * No lock and no chase, only "it is already at the mouth". The too-small
   * case fills a
   * real gap: a large fish's active prey is only the school with size ratio
   * in [k, KMax], and once metabolism scales with size that school alone
   * cannot feed it. A whale does not chase a single krill, but swallows krill
   * as it swims through a cloud.
   */
  _findIncidentalPrey(predator, incidentalOn = true) {
    const predatorSchool = this.schoolIds[predator];
    const predatorConf = this.config.schools[predatorSchool];
    const kMax = this.config.relations.KMax;
    if (!(kMax > 0)) return -1;
    // The hash is built in each _advance step. Tests call _capture directly
    // and skip the step, leaving it empty; no neighbors means nothing in reach.
    if (!this.hash?.positions) return -1;
    const po = predator * 3;
    let best = -1;
    let bestDistance2 = Infinity;
    const mouthReach = this.derived.schools[this.schoolIds[predator]]?.reach ?? 0;
    this.hash.forEachCandidate(predator, (other) => {
      if (other === predator || !this.alive[other]) return;
      const otherSchool = this.schoolIds[other];
      if (otherSchool === predatorSchool) return;
      const otherConf = this.config.schools[otherSchool];
      // Anything the mouth touches counts (2026-12-01). Normal prey used to be
      // eaten only when it was the locked target, so a hunter lunging through
      // a school ate nothing it brushed on the way. The lock decides where to
      // swim, not what can be eaten. Prey too small to be hunted is swallowed
      // only while incidentalCapture is on.
      const hunts =
        relationBetween(predatorConf, otherConf, this.config.relations) === 'pursuit';
      const tooSmall = predatorConf.size / otherConf.size > kMax;
      if (!hunts && !(tooSmall && incidentalOn)) return;
      const radius = captureRadius(this.config, predatorConf, otherConf);
      const oo = other * 3;
      const dx = this.positions[oo] - this.positions[po];
      const dy = this.positions[oo + 1] - this.positions[po + 1];
      const dz = this.positions[oo + 2] - this.positions[po + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > radius * radius || d2 >= bestDistance2) return;
      // Sight after distance: few candidates get this far.
      if (this._blocked(predator, other)) return;
      bestDistance2 = d2;
      best = other;
    }, mouthReach);
    return best;
  }

  // How a meal is split: the eater keeps what is not shared; the nearby share
  // goes on the spot to fish of the same species within energyShareRadius;
  // the school share goes to the pool, divided among the school next step.
  // With nobody near (or no neighbor lookup yet), the eater keeps the nearby
  // share: loners are not penalized. The nearby share once went to any fish
  // in the radius, so a predator beside grazing prey was fed by them.
  _shareMeal(index, gain) {
    const ecology = this.config.ecology;
    const schoolIndex = this.schoolIds[index];
    const capacity = energyCapacityFor(this.config, this.config.schools[schoolIndex]);
    const localShare = clamp(ecology.energyShareLocal ?? 0, 0, 1);
    const schoolShare = clamp(ecology.energyShareSchool ?? 0, 0, 1);
    const shareFraction = Math.min(1, localShare + schoolShare);
    this.energy[index] = Math.min(capacity, this.energy[index] + gain * (1 - shareFraction));
    this.energyPools[schoolIndex] += gain * schoolShare;
    if (localShare <= 0) return;
    const radius = Math.max(0, ecology.energyShareRadius ?? 0);
    const radius2 = radius * radius;
    const neighbours = [];
    if (radius2 > 0 && this.hash?.positions) {
      const offset = index * 3;
      this.hash.forEachCandidate(index, (other) => {
        if (other === index || !this.alive[other]) return;
        if (this.schoolIds[other] !== schoolIndex) return;
        const oo = other * 3;
        const dx = this.positions[oo] - this.positions[offset];
        const dy = this.positions[oo + 1] - this.positions[offset + 1];
        const dz = this.positions[oo + 2] - this.positions[offset + 2];
        if (dx * dx + dy * dy + dz * dz <= radius2) neighbours.push(other);
      }, radius);
    }
    if (neighbours.length === 0) {
      this.energy[index] = Math.min(capacity, this.energy[index] + gain * localShare);
      return;
    }
    const each = (gain * localShare) / neighbours.length;
    for (const other of neighbours) {
      this.energy[other] = Math.min(capacity, this.energy[other] + each);
    }
  }

  _capture(dt) {
    if (this.config.relations.enabled === false) return;
    const incidentalOn = this.config.capture.incidentalCapture !== false;
    for (let predator = 0; predator < this.count; predator += 1) {
      if (this._isFrozen(predator) || !this.alive[predator]) {
        continue;
      }
      // Priority: eat the locked target if it is in reach; only otherwise
      // check for anything else at the mouth. The first version looked for
      // incidental prey only when there was no lock, and it never fired,
      // because large fish are almost always locked on a medium fish. The
      // lock decides where to swim, not what the mouth touches.
      let prey = -1;
      let incidental = false;
      const locked = this.pursuitTargets[predator];
      if (locked >= 0 && this.alive[locked]) {
        const lo = locked * 3;
        const po0 = predator * 3;
        const r = captureRadius(
          this.config,
          this.config.schools[this.schoolIds[predator]],
          this.config.schools[this.schoolIds[locked]]
        );
        const dx = this.positions[lo] - this.positions[po0];
        const dy = this.positions[lo + 1] - this.positions[po0 + 1];
        const dz = this.positions[lo + 2] - this.positions[po0 + 2];
        if (dx * dx + dy * dy + dz * dz <= r * r) prey = locked;
      }
      if (prey < 0) {
        prey = this._findIncidentalPrey(predator, incidentalOn);
        incidental = prey >= 0;
      }
      if (prey < 0 || !this.alive[prey]) continue;
      const predatorSchool = this.schoolIds[predator];
      const preySchool = this.schoolIds[prey];
      if (
        !incidental &&
        relationBetween(
          this.config.schools[predatorSchool],
          this.config.schools[preySchool],
          this.config.relations
        ) !== 'pursuit'
      ) {
        continue;
      }
      const po = predator * 3;
      const qo = prey * 3;
      const distance = Math.hypot(
        this.positions[qo] - this.positions[po],
        this.positions[qo + 1] - this.positions[po + 1],
        this.positions[qo + 2] - this.positions[po + 2]
      );
      const radius = captureRadius(
        this.config,
        this.config.schools[predatorSchool],
        this.config.schools[preySchool]
      );
      if (distance > radius) continue;
      this._record('capture', qo, po);
      this._finishChase(predator, prey, true);
      this._killFish(prey, 'captured');
      this.metricsState.captures += 1;
      if (this.config.ecology?.enabled) {
        const captureGain =
          this.config.ecology.captureEnergyPerSize *
          this.config.schools[preySchool].size;
        // Split like any meal. The nearby share once went into the school pool
        // instead, so a catch fed the whole school but never the hunter's pod.
        this._shareMeal(predator, captureGain);
      }
    }
  }

  _advance(dt) {
    if (
      this.config.runtime.mode === 'ecology' &&
      this.ecologyStatus.state !== 'running'
    ) {
      return;
    }
    this.elapsed += dt;
    this.derived = deriveExperiment(this.config);
    this.hash.cellSize = Math.max(EPSILON, this.derived.cellSize);
    this._refreshReach();
    this._refreshSchoolBounds();
    this.relationMatrix = this.relations.update(
      this.config.schools,
      this.config.relations
    );
    this._isolateChambers();
    this._clearAccumulators();
    this.hash.build(this.positions, this.alive, this.count);
    this._easeChamberScales(dt);
    this._pairPasses();
    this.panicTapHead = (this.panicTapHead + 1) % PANIC_TAPS_MAX;
    for (let index = 0; index < this.count; index += 1) {
      this._steerFish(index, dt * this._timeScaleFor(index));
    }
    this._updateChaseTelemetry(dt);
    for (let index = 0; index < this.count; index += 1) {
      this._integrate(index, dt * this._timeScaleFor(index));
    }
    this._capture(dt);
    this._updateEcology(dt);
  }

  _advanceLocomotionPreview(dt) {
    this.derived = deriveExperiment(this.config);
    this.hash.cellSize = Math.max(EPSILON, this.derived.cellSize);
    this._refreshReach();
    this._refreshSchoolBounds();
    this.relationMatrix = this.relations.update(
      this.config.schools,
      this.config.relations
    );
    this._isolateChambers();
    this._clearAccumulators();
    this.hash.build(this.positions, this.alive, this.count);
    this._pairPasses(false);
    for (let index = 0; index < this.count; index += 1) {
      this._steerFish(index, dt, false);
    }
    for (let index = 0; index < this.count; index += 1) {
      this._integrate(index, dt);
    }
  }

  step(dt) {
    const start = performance.now();
    if (this.locomotionPreview) {
      this._advanceLocomotionPreview(dt);
    } else {
      this._advance(dt);
    }
    const frameMs = performance.now() - start;
    this.metricsState.frameMs = approach(
      this.metricsState.frameMs,
      frameMs,
      4,
      dt
    );
    this.metricsState.fps =
      this.metricsState.frameMs > 0
        ? Math.min(999, 1000 / this.metricsState.frameMs)
        : 0;
  }

  averageNeighbors(schoolIndex) {
    const range = this.schoolRanges[schoolIndex];
    let total = 0;
    let count = 0;
    for (let index = range.start; index < range.end; index += 1) {
      if (!this.alive[index]) continue;
      total += this.sameNeighbors[index];
      count += 1;
    }
    return count > 0 ? total / count : 0;
  }

  averageEnergy(schoolIndex) {
    const range = this.schoolRanges[schoolIndex];
    let total = 0;
    let count = 0;
    for (let index = range.start; index < range.end; index += 1) {
      if (!this.alive[index]) continue;
      total +=
        this.energy[index] /
        Math.max(
          EPSILON,
          energyCapacityFor(this.config, this.config.schools[schoolIndex])
        );
      count += 1;
    }
    return count > 0 ? total / count : 0;
  }

  aliveCount(schoolIndex) {
    return this._activeSchoolCount(schoolIndex);
  }

  fish(index) {
    return fishOf(this, index);
  }

  nearestAliveSameSchool(index) {
    return nearestAliveSameSchoolOf(this, index);
  }

  setHiddenFish(index = -1) {
    this.hiddenFish = index;
  }

  metrics() {
    const predatorPairs = [];
    for (let actor = 0; actor < this.config.schools.length; actor += 1) {
      for (let target = 0; target < this.config.schools.length; target += 1) {
        if (this.relationMatrix[actor][target] !== 'pursuit') continue;
        const actorSchool = this.config.schools[actor];
        const targetSchool = this.config.schools[target];
        const telemetry = this._telemetryFor(actor, target);
        const radius = captureRadius(
          this.config,
          actorSchool,
          targetSchool
        );
        // Both at their normal top speed. Sprinting does not raise it; in the
        // panic wave a scared prey is faster still (panicSpeedBoost).
        const pursuitSpeed = effectiveMaxSpeed(this.config, actorSchool);
        const evadeSpeed = effectiveMaxSpeed(this.config, targetSchool);
        const closingSpeed = pursuitSpeed - evadeSpeed;
        predatorPairs.push({
          actor: actorSchool.id,
          target: targetSchool.id,
          captureRadius: radius,
          pursuitSpeed,
          evadeSpeed,
          closingSpeed,
          nominalClosureSeconds:
            closingSpeed > EPSILON
              ? Math.max(
                  0,
                  this.derived.schools[actor].lockRadius - radius
                ) / closingSpeed
              : Infinity,
          chaseStarts: telemetry.starts,
          pursuitFrames: telemetry.pursuitFrames,
          activeChases: telemetry.active,
          captures: telemetry.captures,
          abandoned: telemetry.abandoned,
          conversion:
            telemetry.starts > 0
              ? telemetry.captures / telemetry.starts
              : 0,
          averageChaseSeconds:
            telemetry.captures + telemetry.abandoned > 0
              ? telemetry.completedDuration /
                (telemetry.captures + telemetry.abandoned)
              : 0,
          averageCaptureChaseSeconds:
            telemetry.captures > 0
              ? telemetry.capturedDuration / telemetry.captures
              : 0,
          burstSeconds: telemetry.burstSeconds,
        });
      }
    }
    const ecologyWinner =
      this.ecologyStatus.winnerIndex === null
        ? null
        : this.config.schools[this.ecologyStatus.winnerIndex];
    const warnings = [];
    if (predatorPairs.some((pair) => pair.closingSpeed <= 0)) {
      warnings.push('At least one predator pair has a nominal closing speed ≤ 0');
    }
    return {
      seed: this.seed,
      elapsed: this.elapsed,
      // Which branch the simulation runs. true = _advanceLocomotionPreview
      // (motion only; predation, ecology and time are skipped). Check this
      // first when fish swim but nothing happens: earlier, without it, an
      // elapsed stuck at 0 was misread as elapsed not being simulation time.
      locomotionPreview: this.locomotionPreview,
      project: this.config.runtime.project,
      mode: this.config.runtime.mode,
      population: this.config.schools.map((school, index) => ({
        id: school.id,
        name: school.name,
        color: school.color,
        size: school.size,
        alive: this.aliveCount(index),
        target: this.derived.schools[index].count,
        neighborRadius: this.derived.schools[index].neighborRadius,
        separationRadius:
          this.derived.schools[index].separationRadius,
        alignmentRadius:
          this.derived.schools[index].alignmentRadius,
        cohesionRadius:
          this.derived.schools[index].cohesionRadius,
        alarmRadius: this.derived.schools[index].alarmRadius,
        threatRadius: this.derived.schools[index].threatRadius,
        huntSenseRadius: this.derived.schools[index].huntSenseRadius,
        lockRadius: this.derived.schools[index].lockRadius,
        measuredNeighbors: this.averageNeighbors(index),
        averageEnergy: this.averageEnergy(index),
        deaths: { ...this.deathCounts[index] },
      })),
      relationMatrix: this.relationMatrix,
      pairCount: this.metricsState.pairCount,
      captures: this.metricsState.captures,
      simulationMs: this.metricsState.frameMs,
      simulationFps: this.metricsState.fps,
      renderFps: this.metricsState.renderFps ?? 0,
      predatorPairs,
      ecology: {
        state: this.ecologyStatus.state,
        winnerId: ecologyWinner?.id ?? null,
        winnerName: ecologyWinner?.name ?? null,
        plankton: {
          // Field name is historical: consumed = plankton bites eaten so far.
          level: 0,
          capacity: 0,
          fraction: 0,
          consumed: this.planktonConsumed,
        },
        deaths: this.deathCounts.map((entry, schoolIndex) => ({
          schoolId: this.config.schools[schoolIndex].id,
          ...entry,
        })),
      },
      tankVolume: tankVolume(this.config.tank),
      warnings,
    };
  }
}
