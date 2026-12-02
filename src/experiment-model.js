const EPSILON = 1e-9;

export class SeededRng {
  constructor(seed = 1) {
    this.setSeed(seed);
  }

  setSeed(seed) {
    const normalized = Number.isFinite(Number(seed)) ? Number(seed) : 1;
    this.seed = normalized >>> 0;
    this.state = this.seed || 0x6d2b79f5;
    return this;
  }

  next() {
    // Mulberry32: compact, stable across browsers and sufficient for simulation.
    let value = (this.state += 0x6d2b79f5);
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    value = ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    return value;
  }

  range(min, max) {
    return min + (max - min) * this.next();
  }

  integer(min, maxInclusive) {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  unitVector() {
    const z = this.range(-1, 1);
    const angle = this.range(0, Math.PI * 2);
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    return [radius * Math.cos(angle), radius * Math.sin(angle), z];
  }

  inUnitSphere() {
    const direction = this.unitVector();
    const radius = Math.cbrt(this.next());
    return direction.map((value) => value * radius);
  }
}
export function tankVolume(tank) {
  return tank.width * tank.height * tank.depth;
}

export function visualLength(size, visual) {
  return (visual.bodyLength + 2 * visual.bodyRadius) * size;
}

const unit = (value) => Math.min(1, Math.max(0, value));

/**
 * Cosine of half a view cone given as a full angle in degrees. A neighbor is
 * seen when the cosine between the heading and the direction to it is at
 * least this. 360 or more (or a missing value) sees all round: -Infinity.
 */
export function fovCos(degrees) {
  if (!Number.isFinite(degrees) || degrees >= 360) return -Infinity;
  return Math.cos((Math.max(0, degrees) * Math.PI) / 360);
}

export function deriveSchool(config, school) {
  const count = Math.max(1, Math.round(school.count));
  const desired = Math.min(
    Math.max(0, school.targetNeighbors),
    Math.max(0, count - 1)
  );
  const rawRadius =
    desired <= 0
      ? 0
      : Math.cbrt(
          (3 * desired * tankVolume(config.tank)) /
            (4 * Math.PI * count)
        );
  const length = visualLength(school.size, config.visual);
  // perception.radiusMode: the cohesion radius is either set directly or
  // computed from targetNeighbors (see the comment in experiment-config.js).
  const neighborRadius =
    config.perception.radiusMode === 'neighbors'
      ? Math.max(rawRadius, config.perception.minNeighborRadiusFactor * length)
      : Math.max(EPSILON, school.cohesionRadius);
  const alarmRadius = Math.max(EPSILON, school.alarmRadius);
  const threatRadius = Math.max(EPSILON, school.threatRadius);
  return {
    id: school.id,
    count,
    visualLength: length,
    rawRadius,
    neighborRadius,
    cohesionRadius: neighborRadius,
    alignmentRadius: Math.max(EPSILON, school.alignmentRadius),
    separationRadius: Math.max(EPSILON, school.separationRadius),
    alarmRadius: Math.max(EPSILON, school.alarmRadius),
    panicReach: Math.max(EPSILON, school.panicReach ?? school.alarmRadius),
    relayRadius: Math.max(0, school.relayRadius),
    threatRadius: Math.max(EPSILON, school.threatRadius),
    startleRadius: Math.max(0, school.startleRadius),
    releaseRadius: Math.max(0, school.releaseRadius),
    huntSenseRadius: Math.max(EPSILON, school.huntSenseRadius),
    lockRadius: Math.max(EPSILON, school.lockRadius),
    signalRadius: Math.max(EPSILON, school.signalRadius),
    // The engine compares levels that fall linearly from 1 at contact to 0 at
    // the outer radius, so each inner radius becomes the level at its edge.
    relayLevel: unit(1 - Math.max(0, school.relayRadius) / alarmRadius),
    startleLevel: unit(1 - Math.max(0, school.startleRadius) / threatRadius),
    releaseLevel: unit(1 - Math.max(0, school.releaseRadius) / threatRadius),
    // One view cone per mechanism, as cosine thresholds (see fovCos).
    separationCos: fovCos(school.separationFov),
    alignmentCos: fovCos(school.alignmentFov),
    cohesionCos: fovCos(school.cohesionFov),
    huntCos: fovCos(school.huntFov),
    panicCos: fovCos(school.panicFov),
  };
}

export function deriveExperiment(config) {
  const schools = config.schools.map((school) => deriveSchool(config, school));
  const relations = config.relations ?? {};
  const wave = relations.panicModel === 'wave';
  // Who hunts and who is hunted, with the relation's hysteresis included
  // (a hunt already on runs a little past the window).
  const hunts = schools.map(() => false);
  const hunted = schools.map(() => false);
  config.schools.forEach((actor, i) => {
    config.schools.forEach((target, j) => {
      if (i === j) return;
      if (relationForRatio(actor.size / target.size, relations, 'pursuit') === 'pursuit') {
        hunts[i] = true;
        hunted[j] = true;
      }
    });
  });
  // Each school's reach: the farthest any pair test involving one of its fish
  // needs, counting only the radii in use. Until 2026-12-02 one cell size for
  // the whole tank was the largest radius of any school, used or not: in
  // tier 5 it was Red's panic reach (1.41 m), though nothing hunts Red, and
  // every fish searched cells that wide. Pairs are now found per fish out to
  // its school's reach (SpatialHash3D.forEachPairWithin).
  //
  // The hunting sense radius is not in the reach: it is several times wider
  // than anything else, and a hunter searching that far pair by pair made
  // the step slower than the old wide cells. Sensing has its own pass
  // instead (SpatialHash3D.sumWithin), which uses per-cell sums. Until then
  // a hunter sensed prey only as far as the neighboring cells went, whatever
  // huntSenseRadius said.
  for (let i = 0; i < schools.length; i += 1) {
    const value = schools[i];
    const school = config.schools[i];
    let reach = Math.max(
      value.cohesionRadius,
      value.alignmentRadius,
      value.separationRadius,
      // Different species keep apart within this, the larger fish's size.
      (config.perception?.crossSeparationScale ?? 0) * school.size
    );
    if (hunts[i]) {
      reach = Math.max(reach, value.lockRadius);
      config.schools.forEach((prey, j) => {
        if (j !== i && hunted[j]) reach = Math.max(reach, captureRadius(config, school, prey));
      });
    }
    if (hunted[i]) {
      reach = Math.max(
        reach,
        value.threatRadius * (wave ? 1 + Math.max(0, relations.panicSensingBoost ?? 0) : 1),
        // The panic wave passes panic out to panicReach; the pulse model's
        // alarm and heading signal have their own radii.
        wave ? value.panicReach : Math.max(value.alarmRadius, value.signalRadius)
      );
    }
    value.reach = reach;
    value.hunts = hunts[i];
    value.hunted = hunted[i];
  }
  // Cells as small as the smallest reach, so a small fish searches little;
  // but not below an eighth of the largest, or a wide hunter would walk
  // thousands of cells.
  const reaches = schools.map((value) => value.reach);
  const cellSize =
    reaches.length > 0 ? Math.max(Math.min(...reaches), Math.max(...reaches) / 8, 0.05) : 1;
  const totalCount = schools.reduce((sum, item) => sum + item.count, 0);
  return { schools, cellSize, totalCount };
}

export function captureRadius(config, predatorSchool, preySchool) {
  return (
    config.capture.captureLengthFactor *
    (visualLength(predatorSchool.size, config.visual) +
      visualLength(preySchool.size, config.visual))
  );
}

export function sustainedSpeedScale(config, school) {
  if (!config.traits?.enabled) return 1;
  return Math.max(
    config.traits.minSustainedSpeedFactor,
    school.size ** -config.traits.sizeSpeedPenaltyExponent
  );
}

export function effectiveTurnSpeed(config, school) {
  if (!config.traits?.enabled) return school.turnSpeed;
  return (
    school.turnSpeed *
    Math.max(
      config.traits.minTurnFactor,
      school.size ** -config.traits.sizeTurnPenaltyExponent
    )
  );
}

// One top speed in every state. Sprinting and panic used to raise it (burstFactor
// 1.35, panicSpeedFactor 1.15), but steering aims at this speed, so no fish ever
// asked for more: changing either factor left a run bit-identical (measured
// 2026-11). Both were removed rather than made to work.
export function effectiveMaxSpeed(config, school) {
  return school.maxSpeed * sustainedSpeedScale(config, school);
}

/**
 * Energy capacity of this school, scaled by body size (ecology.capacitySizeExponent).
 * Paired with metabolicRate: one sets how much is stored, the other how fast it burns;
 * the difference between the two exponents sets the net effect of size on lifespan.
 */
export function energyCapacityFor(config, school) {
  const base = Math.max(0, config.ecology.energyCapacity);
  const exponent = config.ecology.capacitySizeExponent;
  if (!Number.isFinite(exponent)) return base;
  return base * Math.max(EPSILON, school.size) ** exponent;
}

export function metabolicRate(config, school, bursting = false) {
  const ecology = config.ecology;
  const multiplier = Math.max(0, school.metabolismMultiplier);
  const sizeScale = Math.max(
    EPSILON,
    school.size ** ecology.basalSizeExponent
  );
  // Multiply, not divide. Kleiber's law says energy use per unit body mass falls
  // with size, but absolute energy use rises: a large animal eats more per day.
  // This used to divide, which claimed large fish burn less per second and made them
  // more starvation-resistant, the opposite of the trait model (larger body -> lower
  // endurance): the trait coupling charged size an endurance cost on the input side
  // and metabolism refunded it on the output side. Multiplying makes "larger body,
  // lower endurance" hold physically rather than only in bookkeeping. The cost is that
  // large fish do starve sooner: at size 2.25 basal cost is 1.84x baseline instead of
  // the old 0.54x, a 3.4x swing in the expected direction.
  const basal = ecology.basalRate * sizeScale * multiplier;
  if (!bursting) return basal;
  const burstScale = ecology.burstSizeScaled === false ? 1 : sizeScale;
  return basal + ecology.burstMetabolicRate * burstScale * multiplier;
}

export function planktonIntake({
  available,
  maxIntake,
  halfSaturation,
}) {
  const stock = Math.max(0, available);
  const limit = Math.max(0, maxIntake);
  const half = Math.max(0, halfSaturation);
  if (stock <= EPSILON || limit <= EPSILON) return 0;
  // Michaelis-Menten / Holling-II resource response: abundant plankton
  // approaches the per-attempt ceiling, while sparse stock yields less food
  // without ever consuming the protected seed floor.
  const saturation = stock / (stock + half);
  return Math.min(stock, limit * saturation);
}

export function ecologyOutcome(aliveCounts) {
  const surviving = aliveCounts
    .map((count, index) => ({ count, index }))
    .filter((item) => item.count > 0);
  if (surviving.length === 0) {
    return { state: 'collapse', winnerIndex: null };
  }
  if (surviving.length === 1) {
    return { state: 'winner', winnerIndex: surviving[0].index };
  }
  return { state: 'running', winnerIndex: null };
}

export function relationForRatio(ratio, relations, previous = 'ignore') {
  const { k, hysteresis } = relations;
  if (!Number.isFinite(ratio) || ratio <= 0) return 'ignore';
  // Predation switched off: sizes still differ, but nobody hunts anybody.
  if (relations.enabled === false) return 'peer';
  // Upper bound of the prey size window: predators only take prey within a size
  // band (a whale does not chase a single krill). KMax <= 0 or unset falls back to
  // the plain threshold. When k x KMax equals the large/small size ratio, the
  // "can eat" and "can be eaten" ranges coincide exactly, so a school is either
  // inside the food chain (eats and is eaten) or outside it (safe but unfed).
  const kMax = relations.KMax > k ? relations.KMax : Infinity;
  const upper = kMax === Infinity ? Infinity : kMax + hysteresis;
  if (
    previous === 'pursuit' &&
    ratio >= Math.max(1, k - hysteresis) &&
    ratio <= upper
  ) {
    return 'pursuit';
  }
  if (
    previous === 'evade' &&
    ratio <= 1 / Math.max(1 + EPSILON, k - hysteresis) &&
    ratio >= 1 / upper
  ) {
    return 'evade';
  }
  if (ratio >= k && ratio <= kMax) return 'pursuit';
  if (ratio <= 1 / k && ratio >= 1 / kMax) return 'evade';
  if (ratio > 1 / k && ratio < k) return 'peer';
  return 'ignore';
}

export function relationBetween(
  actorSchool,
  targetSchool,
  relations,
  previous = 'ignore'
) {
  if (actorSchool.id === targetSchool.id) return 'peer';
  return relationForRatio(
    actorSchool.size / targetSchool.size,
    relations,
    previous
  );
}

export class RelationMatrix {
  constructor() {
    this.previous = new Map();
  }

  update(schools, relations) {
    const matrix = schools.map(() => schools.map(() => 'ignore'));
    for (let a = 0; a < schools.length; a += 1) {
      for (let b = 0; b < schools.length; b += 1) {
        const key = `${schools[a].id}>${schools[b].id}`;
        const value = relationBetween(
          schools[a],
          schools[b],
          relations,
          this.previous.get(key) ?? 'ignore'
        );
        matrix[a][b] = value;
        this.previous.set(key, value);
      }
    }
    return matrix;
  }

  reset() {
    this.previous.clear();
  }
}

/**
 * How many cells the flat grid may allocate before the map is used instead.
 * Four million cells is 16 MB of Int32 and only a configuration nobody runs
 * reaches it — a tank ten times wider on every side while the perception
 * radii shrink fivefold. The map has no bounds at all, so it is always there
 * to fall back on.
 */
const MAX_GRID_CELLS = 4_000_000;

/**
 * Which fish are near which fish.
 *
 * Fish are filed into cells of the side of the widest radius any pair test
 * uses, so every neighbour within that radius is in the fish's own cell or one
 * of the 26 around it. That part has not changed.
 *
 * What the fish are filed into has. Cells used to be a Map keyed by the string
 * `"3,-2,7"`: every one of the 27 lookups a fish makes built a string first,
 * which at 680 fish and two passes is some thirty-seven thousand strings per
 * step, all of them garbage immediately. Now the occupied cells are numbered
 * and the fish indices sit in one flat array, sorted by cell, with a second
 * array saying where each cell starts. Building it is a counting sort into
 * arrays that are kept between steps, so a step allocates nothing.
 *
 * A fish's cell is still floor(x / cellSize), on the same lattice as before —
 * the grid is only that lattice cropped to the box the fish occupy. So which
 * fish share a cell, and the order neighbours are handed back in, are
 * unchanged, and so is everything computed from them.
 */
export class SpatialHash3D {
  constructor(cellSize = 1) {
    this.cellSize = Math.max(EPSILON, cellSize);
    // Only the fallback fills this now.
    this.cells = new Map();
    this.positions = null;
    this.alive = null;
    this.count = 0;
    // The flat grid. `_grid` false means the last build used the map.
    this._grid = false;
    this._minX = 0;
    this._minY = 0;
    this._minZ = 0;
    this._nx = 0;
    this._ny = 0;
    this._nz = 0;
    this._cellCount = 0;
    this._start = new Int32Array(0);
    this._cursor = new Int32Array(0);
    this._items = new Int32Array(0);
  }

  key(ix, iy, iz) {
    return `${ix},${iy},${iz}`;
  }

  cellOf(x, y, z) {
    const scale = 1 / this.cellSize;
    return [
      Math.floor(x * scale),
      Math.floor(y * scale),
      Math.floor(z * scale),
    ];
  }

  build(positions, alive, count = alive.length) {
    this.positions = positions;
    this.alive = alive;
    this.count = count;
    const scale = 1 / this.cellSize;

    // The box of cells the living fish occupy. A coordinate that is not finite
    // has no cell, so that build goes to the map, which can key anything.
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let live = 0;
    for (let index = 0; index < count; index += 1) {
      if (!alive[index]) continue;
      const offset = index * 3;
      const x = positions[offset];
      const y = positions[offset + 1];
      const z = positions[offset + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        return this._buildMap(positions, alive, count);
      }
      const ix = Math.floor(x * scale);
      const iy = Math.floor(y * scale);
      const iz = Math.floor(z * scale);
      if (ix < minX) minX = ix;
      if (ix > maxX) maxX = ix;
      if (iy < minY) minY = iy;
      if (iy > maxY) maxY = iy;
      if (iz < minZ) minZ = iz;
      if (iz > maxZ) maxZ = iz;
      live += 1;
    }

    this._grid = true;
    this.cells.clear();
    if (live === 0) {
      this._cellCount = 0;
      this._nx = 0;
      this._ny = 0;
      this._nz = 0;
      return this;
    }

    const nx = maxX - minX + 1;
    const ny = maxY - minY + 1;
    const nz = maxZ - minZ + 1;
    const cells = nx * ny * nz;
    if (!Number.isFinite(cells) || cells > MAX_GRID_CELLS) {
      return this._buildMap(positions, alive, count);
    }

    this._minX = minX;
    this._minY = minY;
    this._minZ = minZ;
    this._nx = nx;
    this._ny = ny;
    this._nz = nz;
    this._cellCount = cells;

    if (this._start.length < cells + 1) {
      this._start = new Int32Array(cells + 1);
      this._cursor = new Int32Array(cells);
    } else {
      this._start.fill(0, 0, cells + 1);
    }
    if (this._items.length < live) this._items = new Int32Array(live);
    const start = this._start;
    const cursor = this._cursor;
    const items = this._items;

    // Counting sort: count each cell, turn the counts into starting offsets,
    // then place the fish. Ascending fish index throughout, which is the order
    // the map's buckets were filled in.
    for (let index = 0; index < count; index += 1) {
      if (!alive[index]) continue;
      const offset = index * 3;
      const cell =
        ((Math.floor(positions[offset] * scale) - minX) * ny +
          (Math.floor(positions[offset + 1] * scale) - minY)) *
          nz +
        (Math.floor(positions[offset + 2] * scale) - minZ);
      start[cell + 1] += 1;
    }
    for (let cell = 0; cell < cells; cell += 1) {
      start[cell + 1] += start[cell];
      cursor[cell] = start[cell];
    }
    for (let index = 0; index < count; index += 1) {
      if (!alive[index]) continue;
      const offset = index * 3;
      const cell =
        ((Math.floor(positions[offset] * scale) - minX) * ny +
          (Math.floor(positions[offset + 1] * scale) - minY)) *
          nz +
        (Math.floor(positions[offset + 2] * scale) - minZ);
      items[cursor[cell]] = index;
      cursor[cell] += 1;
    }
    return this;
  }

  /**
   * Per cell and school: how many fish and the sum of their positions, for
   * sumWithin. Call after build(); `schoolIds[i]` is fish i's school.
   */
  buildSchoolSums(schoolIds, schoolCount) {
    this.schoolIds = schoolIds;
    this._schoolCount = schoolCount;
    if (!this._grid) return this;
    const size = this._cellCount * schoolCount;
    if (!this._sumCount || this._sumCount.length < size) {
      this._sumCount = new Int32Array(size);
      this._sumPos = new Float64Array(size * 3);
    } else {
      this._sumCount.fill(0, 0, size);
      this._sumPos.fill(0, 0, size * 3);
    }
    const scale = 1 / this.cellSize;
    const positions = this.positions;
    for (let index = 0; index < this.count; index += 1) {
      if (!this.alive[index]) continue;
      const offset = index * 3;
      const cell =
        ((Math.floor(positions[offset] * scale) - this._minX) * this._ny +
          (Math.floor(positions[offset + 1] * scale) - this._minY)) *
          this._nz +
        (Math.floor(positions[offset + 2] * scale) - this._minZ);
      const slot = cell * schoolCount + schoolIds[index];
      this._sumCount[slot] += 1;
      this._sumPos[slot * 3] += positions[offset];
      this._sumPos[slot * 3 + 1] += positions[offset + 1];
      this._sumPos[slot * 3 + 2] += positions[offset + 2];
    }
    return this;
  }

  /**
   * Count and position sum of the fish within `radius` of (x, y, z) whose
   * school `wanted[school]` is true, into `out` = [count, sx, sy, sz]. With
   * `accept`, each fish must also pass accept(index). Exact: a cell wholly
   * inside the radius adds its per-school sums at once, a cell crossing the
   * edge is checked fish by fish, a cell wholly outside is skipped. With an
   * `accept`, a whole cell is added at once only if `wholeCell(cx, cy, cz,
   * halfDiagonal)` (its center and size) says every fish in it would pass.
   * Needs buildSchoolSums after build().
   */
  sumWithin(x, y, z, radius, wanted, accept, out, wholeCell = null) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    const r2 = radius * radius;
    const positions = this.positions;
    const schoolIds = this.schoolIds;
    const addFish = (other) => {
      if (!wanted[schoolIds[other]]) return;
      const o = other * 3;
      const dx = positions[o] - x;
      const dy = positions[o + 1] - y;
      const dz = positions[o + 2] - z;
      if (dx * dx + dy * dy + dz * dz > r2) return;
      if (accept && !accept(other)) return;
      out[0] += 1;
      out[1] += positions[o];
      out[2] += positions[o + 1];
      out[3] += positions[o + 2];
    };
    if (!this._grid) {
      for (let index = 0; index < this.count; index += 1) if (this.alive[index]) addFish(index);
      return out;
    }
    const size = this.cellSize;
    const scale = 1 / size;
    const rings = Math.max(1, Math.ceil(radius * scale));
    const cx = Math.floor(x * scale) - this._minX;
    const cy = Math.floor(y * scale) - this._minY;
    const cz = Math.floor(z * scale) - this._minZ;
    const schools = this._schoolCount;
    // Nearest and farthest squared distance from the point to a cell's box,
    // along one axis; cell `c` spans [(c + min) size, (c + min + 1) size).
    const span = (p, c, min) => {
      const lo = (c + min) * size;
      const hi = lo + size;
      const near = p < lo ? lo - p : p > hi ? p - hi : 0;
      const far = Math.max(Math.abs(p - lo), Math.abs(p - hi));
      return [near * near, far * far];
    };
    for (let ix = Math.max(0, cx - rings); ix <= Math.min(this._nx - 1, cx + rings); ix += 1) {
      const [nx2, fx2] = span(x, ix, this._minX);
      if (nx2 > r2) continue;
      for (let iy = Math.max(0, cy - rings); iy <= Math.min(this._ny - 1, cy + rings); iy += 1) {
        const [ny2, fy2] = span(y, iy, this._minY);
        if (nx2 + ny2 > r2) continue;
        const row = (ix * this._ny + iy) * this._nz;
        for (let iz = Math.max(0, cz - rings); iz <= Math.min(this._nz - 1, cz + rings); iz += 1) {
          const [nz2, fz2] = span(z, iz, this._minZ);
          if (nx2 + ny2 + nz2 > r2) continue;
          const cell = row + iz;
          if (
            fx2 + fy2 + fz2 <= r2 &&
            (!accept ||
              (wholeCell &&
                wholeCell(
                  (ix + this._minX + 0.5) * size,
                  (iy + this._minY + 0.5) * size,
                  (iz + this._minZ + 0.5) * size,
                  size * 0.8661
                )))
          ) {
            for (let school = 0; school < schools; school += 1) {
              if (!wanted[school]) continue;
              const slot = cell * schools + school;
              const n = this._sumCount[slot];
              if (n === 0) continue;
              out[0] += n;
              out[1] += this._sumPos[slot * 3];
              out[2] += this._sumPos[slot * 3 + 1];
              out[3] += this._sumPos[slot * 3 + 2];
            }
            continue;
          }
          const end = this._start[cell + 1];
          for (let i = this._start[cell]; i < end; i += 1) addFish(this._items[i]);
        }
      }
    }
    return out;
  }

  /** The old map, kept for the cases the grid cannot take. */
  _buildMap(positions, alive, count = alive.length) {
    this.positions = positions;
    this.alive = alive;
    this.count = count;
    this._grid = false;
    this.cells.clear();
    for (let index = 0; index < count; index += 1) {
      if (!alive[index]) continue;
      const offset = index * 3;
      const [ix, iy, iz] = this.cellOf(
        positions[offset],
        positions[offset + 1],
        positions[offset + 2]
      );
      const key = this.key(ix, iy, iz);
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = [];
        this.cells.set(key, bucket);
      }
      bucket.push(index);
    }
    return this;
  }

  /**
   * Every other fish in the cells around `index`: the 27 next to it, or, with
   * `reach` (meters), as many rings as cover that distance.
   */
  forEachCandidate(index, callback, reach = 0) {
    if (!this.alive[index]) return;
    const rings = Math.max(1, Math.ceil(reach / this.cellSize));
    if (!this._grid) return this._mapCandidates(index, callback, rings);
    const offset = index * 3;
    const scale = 1 / this.cellSize;
    const cx = Math.floor(this.positions[offset] * scale) - this._minX;
    const cy = Math.floor(this.positions[offset + 1] * scale) - this._minY;
    const cz = Math.floor(this.positions[offset + 2] * scale) - this._minZ;
    const nx = this._nx;
    const ny = this._ny;
    const nz = this._nz;
    const start = this._start;
    const items = this._items;
    // Cells outside the grid hold no fish, so skipping them is the same as the
    // map finding nothing there.
    for (let x = Math.max(0, cx - rings); x <= Math.min(nx - 1, cx + rings); x += 1) {
      for (let y = Math.max(0, cy - rings); y <= Math.min(ny - 1, cy + rings); y += 1) {
        const row = (x * ny + y) * nz;
        for (let z = Math.max(0, cz - rings); z <= Math.min(nz - 1, cz + rings); z += 1) {
          const cell = row + z;
          const end = start[cell + 1];
          for (let i = start[cell]; i < end; i += 1) {
            const other = items[i];
            if (other !== index) callback(other);
          }
        }
      }
    }
  }

  _mapCandidates(index, callback, rings = 1) {
    const offset = index * 3;
    const [cx, cy, cz] = this.cellOf(
      this.positions[offset],
      this.positions[offset + 1],
      this.positions[offset + 2]
    );
    for (let x = cx - rings; x <= cx + rings; x += 1) {
      for (let y = cy - rings; y <= cy + rings; y += 1) {
        for (let z = cz - rings; z <= cz + rings; z += 1) {
          const bucket = this.cells.get(this.key(x, y, z));
          if (!bucket) continue;
          for (const other of bucket) {
            if (other !== index) callback(other);
          }
        }
      }
    }
  }

  /**
   * Every pair once, the lower index first.
   *
   * The cell walk is written out again rather than calling forEachCandidate,
   * because this is the hottest loop in a step: going through it would build a
   * closure per fish and add a call per candidate, and there are some three
   * hundred thousand candidates in a step.
   */
  forEachPair(callback) {
    if (!this._grid) {
      for (let index = 0; index < this.count; index += 1) {
        if (!this.alive[index]) continue;
        this._mapCandidates(index, (other) => {
          if (other > index) callback(index, other);
        });
      }
      return;
    }
    const positions = this.positions;
    const alive = this.alive;
    const scale = 1 / this.cellSize;
    const nx = this._nx;
    const ny = this._ny;
    const nz = this._nz;
    const start = this._start;
    const items = this._items;
    for (let index = 0; index < this.count; index += 1) {
      if (!alive[index]) continue;
      const offset = index * 3;
      const cx = Math.floor(positions[offset] * scale) - this._minX;
      const cy = Math.floor(positions[offset + 1] * scale) - this._minY;
      const cz = Math.floor(positions[offset + 2] * scale) - this._minZ;
      for (let x = cx - 1; x <= cx + 1; x += 1) {
        if (x < 0 || x >= nx) continue;
        for (let y = cy - 1; y <= cy + 1; y += 1) {
          if (y < 0 || y >= ny) continue;
          const row = (x * ny + y) * nz;
          for (let z = cz - 1; z <= cz + 1; z += 1) {
            if (z < 0 || z >= nz) continue;
            const cell = row + z;
            const end = start[cell + 1];
            for (let i = start[cell]; i < end; i += 1) {
              const other = items[i];
              if (other > index) callback(index, other);
            }
          }
        }
      }
    }
  }

  /**
   * Every pair within reach, once, the lower index first. `reach[i]` is how
   * far fish i needs to look (its school's reach). Each fish searches as many
   * rings of cells as cover its own reach, and a pair is handed over by the
   * fish that reaches farther (the lower index on a tie), whose search covers
   * the pair whichever fish needs it. Small fish therefore search little,
   * however wide a hunter elsewhere in the tank looks.
   *
   * Pairs farther apart than either reach may still be handed over (cells
   * are cubes); every test checks its own distance.
   */
  forEachPairWithin(reach, callback) {
    if (!this._grid) {
      for (let index = 0; index < this.count; index += 1) {
        if (!this.alive[index]) continue;
        const own = reach[index];
        this._mapCandidates(
          index,
          (other) => {
            const theirs = reach[other];
            if (theirs > own || (theirs === own && other < index)) return;
            callback(Math.min(index, other), Math.max(index, other));
          },
          Math.max(1, Math.ceil(own / this.cellSize))
        );
      }
      return;
    }
    const positions = this.positions;
    const alive = this.alive;
    const scale = 1 / this.cellSize;
    const nx = this._nx;
    const ny = this._ny;
    const nz = this._nz;
    const start = this._start;
    const items = this._items;
    for (let index = 0; index < this.count; index += 1) {
      if (!alive[index]) continue;
      const own = reach[index];
      const rings = Math.max(1, Math.ceil(own * scale));
      const offset = index * 3;
      const cx = Math.floor(positions[offset] * scale) - this._minX;
      const cy = Math.floor(positions[offset + 1] * scale) - this._minY;
      const cz = Math.floor(positions[offset + 2] * scale) - this._minZ;
      const x1 = Math.min(nx - 1, cx + rings);
      const y1 = Math.min(ny - 1, cy + rings);
      const z1 = Math.min(nz - 1, cz + rings);
      for (let x = Math.max(0, cx - rings); x <= x1; x += 1) {
        for (let y = Math.max(0, cy - rings); y <= y1; y += 1) {
          const row = (x * ny + y) * nz;
          for (let z = Math.max(0, cz - rings); z <= z1; z += 1) {
            const cell = row + z;
            const end = start[cell + 1];
            for (let i = start[cell]; i < end; i += 1) {
              const other = items[i];
              if (other === index) continue;
              const theirs = reach[other];
              if (theirs > own || (theirs === own && other < index)) continue;
              if (other > index) callback(index, other);
              else callback(other, index);
            }
          }
        }
      }
    }
  }
}
