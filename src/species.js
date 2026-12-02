/**
 * Tier 5's species: every species is Gold at another body length, and body
 * length is the only thing a reader chooses (with how many fish). Everything
 * else follows from it:
 *
 *   radii        grow with length (a fish senses about as many body lengths
 *                whatever its size; tier 2's assumption), all of them: the
 *                three rules', hunting, panic
 *   weights,     proportions, so they stay Gold's
 *   view cones
 *   speed, turn  Gold's base values; the trait exponents (quarter-power
 *                scaling, tier 2) turn them into the species' own
 *
 * The suggested head count follows Damuth's law: population density goes as
 * body mass^(-3/4), so as length^(-9/4), times the tank's volume. It is a
 * guide drawn on the count slider; the reader can set any count.
 *
 * tiers.js: withSchoolsScaledFromGold scales only the three rule radii, for
 * tiers 2 to 4, where Blue and Red keep their own hunting and panic radii.
 */

export const RADIUS_FIELDS = [
  'separationRadius',
  'alignmentRadius',
  'cohesionRadius',
  'huntSenseRadius',
  'lockRadius',
  'threatRadius',
  'panicReach',
  'alarmRadius',
  'relayRadius',
  'startleRadius',
  'releaseRadius',
  'signalRadius',
];

// Copied from Gold unchanged.
const SHARED_FIELDS = [
  'separationWeight',
  'alignmentWeight',
  'cohesionWeight',
  'separationFov',
  'alignmentFov',
  'cohesionFov',
  'huntFov',
  'panicFov',
  'cruiseSpeed',
  'maxSpeed',
  'turnSpeed',
];

// Damuth's law in body length: density ~ mass^(-3/4) ~ length^(-9/4).
export const DAMUTH_LENGTH_EXPONENT = -9 / 4;
// The reference: Gold (size 1), 400 fish in tier 5's 6 x 3.6 x 2.4 m tank,
// the count it had before species were derived from size.
export const DAMUTH_REFERENCE = { size: 1, count: 400, volume: 6 * 3.6 * 2.4 };

export function tankVolume(tank) {
  return Math.max(0, tank.width) * Math.max(0, tank.height) * Math.max(0, tank.depth);
}

/** Damuth's suggested head count for a species of `size` in `tank`. */
export function suggestedCount(size, tank, reference = DAMUTH_REFERENCE) {
  const density = reference.count / reference.volume;
  const raw = density * (size / reference.size) ** DAMUTH_LENGTH_EXPONENT * tankVolume(tank);
  return Math.max(1, Math.round(raw));
}

const round3 = (value) => Number(value.toFixed(3));

/**
 * A species of `size` built from `gold` (a full school object). `identity`
 * sets id, name, color, count and, optionally, spawnRegion.
 */
export function speciesFromSize(gold, size, identity) {
  const length = size / gold.size;
  const species = structuredClone(gold);
  for (const field of RADIUS_FIELDS) {
    if (Number.isFinite(gold[field])) species[field] = round3(gold[field] * length);
  }
  for (const field of SHARED_FIELDS) species[field] = gold[field];
  Object.assign(species, identity, { size });
  species.targetNeighbors = Math.max(1, Math.min(8, (species.count ?? 2) - 1));
  return species;
}

// Colors for species a reader adds, after Gold, Blue and Red.
const PALETTE = ['#7e6db0', '#53a078', '#b16d8a', '#687e9f', '#a08a3c', '#3c8a8f'];

/**
 * A new species for a tank that already holds `schools`: one and a half
 * times the largest (so it hunts something), capped at 4 (the figure's
 * largest), or in the widest gap between sizes when that is taken. Count
 * from Damuth.
 */
export function addedSpecies(schools, tank) {
  const gold = schools.find((school) => school.id === 'gold') ?? schools[0];
  const sizes = schools.map((school) => school.size).sort((a, b) => a - b);
  let size = Math.min(4, Number((sizes.at(-1) * 1.5).toFixed(2)));
  if (sizes.includes(size)) {
    let widest = 0;
    for (let i = 1; i < sizes.length; i += 1) {
      const gap = sizes[i] / sizes[i - 1];
      if (gap > widest) {
        widest = gap;
        size = Number(Math.sqrt(sizes[i] * sizes[i - 1]).toFixed(2));
      }
    }
  }
  const ids = new Set(schools.map((school) => school.id));
  let number = 1;
  while (ids.has(`species-${number}`)) number += 1;
  const used = new Set(schools.map((school) => school.color));
  const color = PALETTE.find((value) => !used.has(value)) ?? PALETTE[number % PALETTE.length];
  return speciesFromSize(gold, size, {
    id: `species-${number}`,
    name: `Species ${number}`,
    color,
    count: suggestedCount(size, tank),
    spawnRegion: { ...gold.spawnRegion, centerX: 0, centerY: 0, centerZ: 0 },
  });
}
