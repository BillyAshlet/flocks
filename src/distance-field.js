const EPSILON = 1e-8;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function length3(x, y, z) {
  return Math.hypot(x, y, z);
}

export function toObstacleLocal(point, obstacle) {
  let x = point[0] - obstacle.x;
  let y = point[1] - obstacle.y;
  let z = point[2] - obstacle.z;

  // Inverse XYZ Euler: undo Z, then Y, then X. The cosines and sines come
  // ready from enabledObstacleSpecs when the obstacle went through it.
  const t = obstacle.inverseTrig ?? inverseTrig(obstacle);
  let next = t[0] * x - t[1] * y;
  y = t[1] * x + t[0] * y;
  x = next;
  next = t[2] * x + t[3] * z;
  z = -t[3] * x + t[2] * z;
  x = next;
  next = t[4] * y - t[5] * z;
  z = t[5] * y + t[4] * z;
  y = next;
  return [x, y, z];
}

// Cosine and sine of the inverse rotations about Z, Y and X, in that order.
function inverseTrig(obstacle) {
  const z = -(obstacle.rotationZ ?? 0);
  const y = -(obstacle.rotationY ?? 0);
  const x = -(obstacle.rotationX ?? 0);
  return [Math.cos(z), Math.sin(z), Math.cos(y), Math.sin(y), Math.cos(x), Math.sin(x)];
}

export function signedDistanceBox(point, halfExtents) {
  const qx = Math.abs(point[0]) - halfExtents[0];
  const qy = Math.abs(point[1]) - halfExtents[1];
  const qz = Math.abs(point[2]) - halfExtents[2];
  const outside = length3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  const inside = Math.min(Math.max(qx, Math.max(qy, qz)), 0);
  return outside + inside;
}

export function signedDistanceCappedCylinderZ(point, radius, halfDepth) {
  const radial = Math.hypot(point[0], point[1]) - radius;
  const axial = Math.abs(point[2]) - halfDepth;
  return (
    Math.hypot(Math.max(radial, 0), Math.max(axial, 0)) +
    Math.min(Math.max(radial, axial), 0)
  );
}

export function obstacleSignedDistance(point, obstacle) {
  if (!obstacle.enabled) return Infinity;
  // A pillar stands from floor to ceiling: a vertical cylinder, so only the
  // horizontal distance to its axis counts. It has no rotation.
  if (obstacle.type === 'pillar') {
    return Math.hypot(point[0] - obstacle.x, point[2] - obstacle.z) - obstacle.radius;
  }
  const local = toObstacleLocal(point, obstacle);
  if (obstacle.type === 'ring') {
    const outer = signedDistanceBox(local, [
      obstacle.width / 2,
      obstacle.height / 2,
      obstacle.thickness / 2,
    ]);
    const holeRadius = obstacle.holeDiameter / 2;
    const hole = signedDistanceCappedCylinderZ(
      local,
      holeRadius,
      obstacle.thickness
    );
    const piercedPanel = Math.max(outer, -hole);

    // A shallow annular lip makes frameDepth an actual geometric control,
    // while preserving exactly the configured clear hole.
    const outerLip = signedDistanceCappedCylinderZ(
      local,
      holeRadius + obstacle.frameDepth,
      obstacle.thickness
    );
    const innerLip = signedDistanceCappedCylinderZ(
      local,
      holeRadius,
      obstacle.thickness * 1.25
    );
    return Math.min(piercedPanel, Math.max(outerLip, -innerLip));
  }
  return signedDistanceBox(local, [
    obstacle.width / 2,
    obstacle.height / 2,
    obstacle.depth / 2,
  ]);
}

export function tankWallClearance(point, tank) {
  return Math.min(
    tank.width / 2 - Math.abs(point[0]),
    tank.height / 2 - Math.abs(point[1]),
    tank.depth / 2 - Math.abs(point[2])
  );
}

export function enabledObstacleSpecs(config) {
  if (!config.obstacles.enabled) return [];
  return Object.entries(config.obstacles)
    .filter(
      ([key, value]) =>
        key !== 'enabled' &&
        value &&
        typeof value === 'object' &&
        value.enabled
    )
    .map(([id, value]) => ({ id, ...value, inverseTrig: inverseTrig(value) }));
}

export function sceneClearance(point, config, includeWalls = true) {
  return clearanceAmong(point, config.tank, enabledObstacleSpecs(config), includeWalls);
}

// sceneClearance with the obstacle list already made. The list is rebuilt from
// the config on every call of enabledObstacleSpecs, which made tier 6's
// look-ahead rays, sampling it thousands of times a step, cost about two
// thirds of the step (2026-12-02); the field keeps one list per config.
function clearanceAmong(point, tank, specs, includeWalls = true) {
  let distance = includeWalls ? tankWallClearance(point, tank) : Infinity;
  for (let k = 0; k < specs.length; k += 1) {
    distance = Math.min(distance, obstacleSignedDistance(point, specs[k]));
  }
  return distance;
}

function insideRingAabb(point, obstacle, margin) {
  if (!obstacle.enabled || obstacle.type !== 'ring') return false;
  const local = toObstacleLocal(point, obstacle);
  return (
    Math.abs(local[0]) <= obstacle.width / 2 + margin &&
    Math.abs(local[1]) <= obstacle.height / 2 + margin &&
    Math.abs(local[2]) <= obstacle.thickness / 2 + margin
  );
}

const RAY_POINT = [0, 0, 0];
const RAY_MAX_STEPS = 64;
const RAY_HIT_EPSILON = 1e-3;

/**
 * Distance along a ray to the first point whose clearance drops to `margin`,
 * found by sphere tracing: step forward by the current clearance, which can
 * never overshoot a surface. Works for the tank walls and for any obstacle in
 * the distance field alike.
 *
 * Returns Infinity when nothing is hit within `maxDistance`.
 */
export function castRay(clearanceAt, origin, direction, maxDistance, margin = 0) {
  let travelled = 0;
  for (let step = 0; step < RAY_MAX_STEPS; step += 1) {
    RAY_POINT[0] = origin[0] + direction[0] * travelled;
    RAY_POINT[1] = origin[1] + direction[1] * travelled;
    RAY_POINT[2] = origin[2] + direction[2] * travelled;
    const gap = clearanceAt(RAY_POINT) - margin;
    if (gap <= RAY_HIT_EPSILON) return travelled;
    travelled += gap;
    if (travelled > maxDistance) return Infinity;
  }
  // Grazing a surface in tiny steps without touching it counts as clear.
  return Infinity;
}

export class DistanceField3D {
  constructor(config) {
    this.rebuild(config);
  }

  // The enabled obstacles are listed once per config: a new config object
  // (applyConfig always sends one) lists them again.
  get config() {
    return this._config;
  }

  set config(config) {
    this._config = config;
    this.specs = enabledObstacleSpecs(config);
  }

  rebuild(config) {
    this.config = config;
    this.cellSize = config.distanceField.cellSize;
    this.padding = Math.max(
      1,
      Math.round(config.distanceField.paddingCells)
    );
    const tank = config.tank;
    this.origin = [
      -tank.width / 2 - this.padding * this.cellSize,
      -tank.height / 2 - this.padding * this.cellSize,
      -tank.depth / 2 - this.padding * this.cellSize,
    ];
    this.dimensions = [
      Math.ceil(tank.width / this.cellSize) + 1 + this.padding * 2,
      Math.ceil(tank.height / this.cellSize) + 1 + this.padding * 2,
      Math.ceil(tank.depth / this.cellSize) + 1 + this.padding * 2,
    ];
    const [nx, ny, nz] = this.dimensions;
    this.values = new Float32Array(nx * ny * nz);
    let offset = 0;
    for (let z = 0; z < nz; z += 1) {
      const pz = this.origin[2] + z * this.cellSize;
      for (let y = 0; y < ny; y += 1) {
        const py = this.origin[1] + y * this.cellSize;
        for (let x = 0; x < nx; x += 1) {
          const px = this.origin[0] + x * this.cellSize;
          this.values[offset] = clearanceAmong([px, py, pz], config.tank, this.specs);
          offset += 1;
        }
      }
    }
    return this;
  }

  index(x, y, z) {
    const [nx, ny] = this.dimensions;
    return x + nx * (y + ny * z);
  }

  valueAt(x, y, z) {
    const [nx, ny, nz] = this.dimensions;
    const ix = clamp(x, 0, nx - 1);
    const iy = clamp(y, 0, ny - 1);
    const iz = clamp(z, 0, nz - 1);
    return this.values[this.index(ix, iy, iz)];
  }

  sample(point) {
    const gridX = (point[0] - this.origin[0]) / this.cellSize;
    const gridY = (point[1] - this.origin[1]) / this.cellSize;
    const gridZ = (point[2] - this.origin[2]) / this.cellSize;
    const x0 = Math.floor(gridX);
    const y0 = Math.floor(gridY);
    const z0 = Math.floor(gridZ);
    const tx = clamp(gridX - x0, 0, 1);
    const ty = clamp(gridY - y0, 0, 1);
    const tz = clamp(gridZ - z0, 0, 1);
    const lerp = (a, b, t) => a + (b - a) * t;
    const c000 = this.valueAt(x0, y0, z0);
    const c100 = this.valueAt(x0 + 1, y0, z0);
    const c010 = this.valueAt(x0, y0 + 1, z0);
    const c110 = this.valueAt(x0 + 1, y0 + 1, z0);
    const c001 = this.valueAt(x0, y0, z0 + 1);
    const c101 = this.valueAt(x0 + 1, y0, z0 + 1);
    const c011 = this.valueAt(x0, y0 + 1, z0 + 1);
    const c111 = this.valueAt(x0 + 1, y0 + 1, z0 + 1);
    const c00 = lerp(c000, c100, tx);
    const c10 = lerp(c010, c110, tx);
    const c01 = lerp(c001, c101, tx);
    const c11 = lerp(c011, c111, tx);
    return lerp(lerp(c00, c10, ty), lerp(c01, c11, ty), tz);
  }

  // The grid value, refined analytically near surfaces and obstacles, where
  // trilinear interpolation of a signed distance is least accurate.
  clearance(point) {
    const specs = this.specs;
    const tank = this.config.tank;
    if (!this.config.distanceField.enabled) {
      return clearanceAmong(point, tank, specs);
    }
    const clearance = this.sample(point);
    const refineDistance = this.config.distanceField.analyticRefineDistance;
    if (Math.abs(clearance) < refineDistance) return clearanceAmong(point, tank, specs);
    for (let k = 0; k < specs.length; k += 1) {
      if (insideRingAabb(point, specs[k], refineDistance)) return clearanceAmong(point, tank, specs);
    }
    return clearance;
  }
}

/**
 * Line of sight. Obstacles block sight (Billy, 2026-12-02): two fish with an
 * obstacle between them do not see each other, so neither follows, hunts,
 * senses nor passes panic to the other. The tests are exact for the shapes
 * there are, and cheap, since they run for pairs of fish every step:
 *
 *   box     the segment against the box, in the box's own frame (slabs)
 *   ring    the same against the panel; the segment is clear if, where it
 *           crosses the panel, it stays inside the round hole. The distance
 *           from the hole's axis along a straight crossing is largest at
 *           one of its ends, so checking both ends is enough.
 *   pillar  the segment's horizontal distance to the axis against the radius
 *
 * prepareSightObstacles turns a config's obstacles into this form once.
 */
export function prepareSightObstacles(config) {
  return enabledObstacleSpecs(config).map((obstacle) => {
    if (obstacle.type === 'pillar') return { kind: 'pillar', x: obstacle.x, z: obstacle.z, r: obstacle.radius };
    const ring = obstacle.type === 'ring';
    const half = ring
      ? [obstacle.width / 2, obstacle.height / 2, obstacle.thickness * 1.25]
      : [obstacle.width / 2, obstacle.height / 2, obstacle.depth / 2];
    return {
      kind: ring ? 'ring' : 'box',
      obstacle,
      half,
      hole: ring ? obstacle.holeDiameter / 2 : 0,
      x: obstacle.x,
      y: obstacle.y,
      z: obstacle.z,
      bound: Math.hypot(half[0], half[1], half[2]),
    };
  });
}

const SIGHT_A = [0, 0, 0];
const SIGHT_B = [0, 0, 0];

// The part of the segment a + t (b - a), t in [0, 1], inside |p| <= half.
function slabSpan(a, b, half) {
  let t0 = 0;
  let t1 = 1;
  for (let axis = 0; axis < 3; axis += 1) {
    const d = b[axis] - a[axis];
    if (Math.abs(d) < EPSILON) {
      if (Math.abs(a[axis]) > half[axis]) return null;
      continue;
    }
    let near = (-half[axis] - a[axis]) / d;
    let far = (half[axis] - a[axis]) / d;
    if (near > far) [near, far] = [far, near];
    if (near > t0) t0 = near;
    if (far < t1) t1 = far;
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/** Whether any prepared obstacle blocks the segment from a to b. */
export function sightBlocked(ax, ay, az, bx, by, bz, prepared) {
  for (let k = 0; k < prepared.length; k += 1) {
    const o = prepared[k];
    if (o.kind === 'pillar') {
      if ((ax > o.x + o.r && bx > o.x + o.r) || (ax < o.x - o.r && bx < o.x - o.r)) continue;
      if ((az > o.z + o.r && bz > o.z + o.r) || (az < o.z - o.r && bz < o.z - o.r)) continue;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 > EPSILON ? clamp(((o.x - ax) * dx + (o.z - az) * dz) / len2, 0, 1) : 0;
      const px = ax + dx * t - o.x;
      const pz = az + dz * t - o.z;
      if (px * px + pz * pz < o.r * o.r) return true;
      continue;
    }
    // Quick rejects: both ends beyond the bounding sphere on one side of an
    // axis; then the segment never coming within the sphere.
    const b = o.bound;
    if (
      (ax > o.x + b && bx > o.x + b) ||
      (ax < o.x - b && bx < o.x - b) ||
      (ay > o.y + b && by > o.y + b) ||
      (ay < o.y - b && by < o.y - b) ||
      (az > o.z + b && bz > o.z + b) ||
      (az < o.z - b && bz < o.z - b)
    ) {
      continue;
    }
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz;
    const t = len2 > EPSILON ? clamp(((o.x - ax) * dx + (o.y - ay) * dy + (o.z - az) * dz) / len2, 0, 1) : 0;
    const cx = ax + dx * t - o.x;
    const cy = ay + dy * t - o.y;
    const cz = az + dz * t - o.z;
    if (cx * cx + cy * cy + cz * cz > b * b) continue;
    SIGHT_A[0] = ax;
    SIGHT_A[1] = ay;
    SIGHT_A[2] = az;
    SIGHT_B[0] = bx;
    SIGHT_B[1] = by;
    SIGHT_B[2] = bz;
    const la = toObstacleLocal(SIGHT_A, o.obstacle);
    const lb = toObstacleLocal(SIGHT_B, o.obstacle);
    const span = slabSpan(la, lb, o.half);
    if (!span) continue;
    if (o.kind === 'box') return true;
    const r2 = o.hole * o.hole;
    for (const s of span) {
      const x = la[0] + (lb[0] - la[0]) * s;
      const y = la[1] + (lb[1] - la[1]) * s;
      if (x * x + y * y > r2) return true;
    }
  }
  return false;
}

/**
 * Whether no prepared obstacle can block any segment from point p to any
 * point within `r` of q: no obstacle's bounding volume comes within r of the
 * segment p-q. Conservative (may say no when all is clear), never wrong when
 * it says yes. Lets a whole cell of fish count as seen at once.
 */
export function corridorClear(px, py, pz, qx, qy, qz, r, prepared) {
  const dx = qx - px;
  const dy = qy - py;
  const dz = qz - pz;
  for (let k = 0; k < prepared.length; k += 1) {
    const o = prepared[k];
    if (o.kind === 'pillar') {
      const len2 = dx * dx + dz * dz;
      const t = len2 > EPSILON ? clamp(((o.x - px) * dx + (o.z - pz) * dz) / len2, 0, 1) : 0;
      const ex = px + dx * t - o.x;
      const ez = pz + dz * t - o.z;
      const reach = o.r + r;
      if (ex * ex + ez * ez < reach * reach) return false;
      continue;
    }
    const len2 = dx * dx + dy * dy + dz * dz;
    const t = len2 > EPSILON ? clamp(((o.x - px) * dx + (o.y - py) * dy + (o.z - pz) * dz) / len2, 0, 1) : 0;
    const ex = px + dx * t - o.x;
    const ey = py + dy * t - o.y;
    const ez = pz + dz * t - o.z;
    const reach = o.bound + r;
    if (ex * ex + ey * ey + ez * ez < reach * reach) return false;
  }
  return true;
}
