/**
 * Research tiers.
 *
 * Each tier adds one layer of rules on top of the tier before it. A tier is
 * a pure function from the default configuration to that tier's
 * configuration, plus the parameters the panel exposes at that tier.
 *
 * A tier switches off the systems it has not reached yet (ecology,
 * predation, panic). The finer mechanisms in withoutDetails stay off until
 * tier 6, where each has its own switch.
 */
import { createDefaultConfig } from './experiment-config.js';
import { speciesFromSize, suggestedCount } from './species.js';

export const TIER_COUNT = 6;

function keepSchools(config, ids) {
  config.schools = config.schools.filter((school) => ids.includes(school.id));
}

function withoutEcology(config) {
  config.ecology.enabled = false;
  config.plankton.enabled = false;
}

function withoutPredation(config) {
  config.relations.enabled = false;
}

// Prey ignore predators entirely: no escape force, and the panic latch never
// closes (a zero startle radius is reached only when a predator overlaps its
// prey exactly), nor is any pulse passed on.
function withoutPanic(config) {
  Object.assign(config.relations, {
    evadeWeight: 0,
    evadeLateralWeight: 0,
    signalThreshold: 1,
  });
  for (const school of config.schools) {
    school.startleRadius = 0;
    school.relayRadius = 0;
  }
  // And the panic wave: no direct panic, so nothing starts one.
  config.relations.panicDirectGain = 0;
}

// Finer mechanisms that arrive only in the final tier, where each has its
// own switch: emergency alignment (with its gains), the scatter latch, the
// last-ditch sprint and its debt.
function withoutDetails(config) {
  config.relations.emergencyAlignment = false;
  config.relations.scatterLatch = false;
  config.ecology.desperation = false;
  config.ecology.desperationDebt = false;
}

// Body size only sets how big a fish is drawn. Its cost in speed and turning
// arrives in tier 2 with the second species; size is on the tier 1 panel
// anyway, so it must not quietly slow the fish there.
function withoutTraits(config) {
  config.traits.enabled = false;
}

// Billy's tuned Gold (2026-11-30), shared by every tier. Forward cone +
// uniform cohesion + alignment > separation so the school streams in waves
// instead of collapsing into static balls; time runs at 0.9x.
// Tiers 1 to 4 also take the tank and head count it was tuned in: a larger
// tank (was 2 x 1.2 x 0.8) gives the waves room to stretch. Tiers 5 and 6
// keep their own big tank and counts, which have three species and plankton
// to hold (keepTank).
function withTunedGold(config, { keepTank = false } = {}) {
  const gold = config.schools.find((school) => school.id === 'gold');
  if (!keepTank) {
    // 5.1 x 3.05 x 1.9 set by Billy 2026-12-01 in the panel (was 3.3 x 1.9 x
    // 0.95): with the nearest-neighbor limit, schools split into groups that
    // need the room.
    Object.assign(config.tank, { width: 5.1, height: 3.05, depth: 1.9 });
    gold.count = 500;
  }
  config.runtime.timeScale = 0.9;
  Object.assign(gold, {
    cruiseSpeed: 0.23,
    maxSpeed: 0.46,
    turnSpeed: 2.8,
    separationRadius: 0.12,
    separationWeight: 0.85,
    alignmentRadius: 0.221,
    // 2.5 (was 1.25) and cohesionFov 120 below, Billy 2026-12-01, to make
    // schools longer: measured on Red alone in tier 3, the longest axis over
    // the second went from 1.69 to 1.98 and groups of 8+ from 2.0 to 3.0.
    alignmentWeight: 2.5,
    cohesionRadius: 0.3,
    cohesionWeight: 0.4,
  });
  // View cones: separation and alignment as in Reynolds' OpenSteer boids;
  // cohesion narrowed from its 197 to 120, so a fish moves toward the fish
  // ahead of it and schools string out. Panic keeps the 200 degrees the
  // single shared cone had when Gold was tuned. That cone was global, so
  // every school takes these, not only Gold.
  for (const school of config.schools) {
    Object.assign(school, {
      separationFov: 270,
      alignmentFov: 91,
      cohesionFov: 120,
      huntFov: 360,
      panicFov: 200,
    });
  }
  Object.assign(config.perception, {
    separationFalloff: 'inverse',
    cohesionFalloff: 'uniform',
  });
  Object.assign(config.locomotion, {
    maxForce: 5.2,
    avoidanceLookAhead: 0.23,
    avoidanceAngleStep: 18,
    avoidanceWeight: 1,
    maxPitchDegrees: 57,
  });
}

// Every other species is Gold at another body length, not tuned by hand
// (provisional, 2026-11-30). Radii are distances, so they grow with length;
// weights and the field of view are proportions and stay the same. Speeds and
// turning start from Gold's: the trait exponents (quarter-power scaling) turn
// them into the species' own.
function withSchoolsScaledFromGold(config) {
  const gold = config.schools.find((school) => school.id === 'gold');
  for (const school of config.schools) {
    if (school === gold) continue;
    const length = school.size / gold.size;
    const scaled = (radius) => Number((radius * length).toFixed(3));
    Object.assign(school, {
      separationRadius: scaled(gold.separationRadius),
      alignmentRadius: scaled(gold.alignmentRadius),
      cohesionRadius: scaled(gold.cohesionRadius),
      separationWeight: gold.separationWeight,
      alignmentWeight: gold.alignmentWeight,
      cohesionWeight: gold.cohesionWeight,
      separationFov: gold.separationFov,
      alignmentFov: gold.alignmentFov,
      cohesionFov: gold.cohesionFov,
      huntFov: gold.huntFov,
      panicFov: gold.panicFov,
      cruiseSpeed: gold.cruiseSpeed,
      maxSpeed: gold.maxSpeed,
      turnSpeed: gold.turnSpeed,
    });
  }
}

// Tiers 5 and 6: every species is Gold at its own body length, all radii
// included, and its head count follows Damuth's law in this tank (see
// species.js). Each keeps its id, name, color and where it spawns.
function withSpeciesFromSize(config) {
  const gold = config.schools.find((school) => school.id === 'gold');
  gold.count = suggestedCount(gold.size, config.tank);
  config.schools = config.schools.map((school) =>
    school === gold
      ? gold
      : speciesFromSize(gold, school.size, {
          id: school.id,
          name: school.name,
          color: school.color,
          count: suggestedCount(school.size, config.tank),
          spawnRegion: school.spawnRegion,
        })
  );
}

// Tier 6: a few simple solids in tier 5's 6 x 3.6 x 2.4 m tank. Two pillars
// from floor to ceiling, a stone on the floor and a ring to swim through. They block sight as well as
// swimming (distance-field.js: sightBlocked). The obstacles in the default
// config were laid out for the old 2 x 1.2 x 0.8 m tank.
function withObstacles(config) {
  const floor = -config.tank.height / 2;
  config.obstacles = {
    enabled: true,
    pillarA: { enabled: true, type: 'pillar', x: -1.35, z: -0.35, radius: 0.22 },
    pillarB: { enabled: true, type: 'pillar', x: 1.55, z: 0.45, radius: 0.18 },
    stone: {
      enabled: true,
      type: 'box',
      x: 0.25,
      y: floor + 0.3,
      z: 0.45,
      rotationX: 0,
      rotationY: 0.35,
      rotationZ: 0,
      width: 1.1,
      height: 0.6,
      depth: 0.7,
    },
    ring: {
      enabled: true,
      type: 'ring',
      x: -0.15,
      y: 0.45,
      z: -0.3,
      rotationX: 0,
      // Turned 0.9 rad from facing the camera, so it reads as a ring from
      // the front view and its hole still faces partly along the tank.
      rotationY: 0.9,
      rotationZ: 0,
      width: 1.3,
      height: 1.2,
      thickness: 0.1,
      holeDiameter: 0.8,
      frameDepth: 0.12,
    },
  };
}

/**
 * Moves obstacles laid out for tank `from` into `config.tank`: positions
 * scale with the tank, sizes stay, and a stone stays on the floor. Used when
 * tier 6 takes over a tank size changed in tier 5.
 */
export function fitObstaclesToTank(config, from) {
  const to = config.tank;
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  const sz = to.depth / from.depth;
  if (sx === 1 && sy === 1 && sz === 1) return config;
  for (const [key, obstacle] of Object.entries(config.obstacles ?? {})) {
    if (key === 'enabled' || !obstacle || typeof obstacle !== 'object') continue;
    obstacle.x = Number((obstacle.x * sx).toFixed(3));
    obstacle.z = Number((obstacle.z * sz).toFixed(3));
    if (obstacle.type === 'box') obstacle.y = -to.height / 2 + obstacle.height / 2;
    else if (Number.isFinite(obstacle.y)) obstacle.y = Number((obstacle.y * sy).toFixed(3));
  }
  return config;
}

// Panel paths. An entry ending in `*` matches every path with that prefix.
const BASICS = [
  'runtime.timeScale',
  'runtime.seed',
  'runtime.randomizeSeed',
  'runtime.spawnMode',
  'perception.neighborLimit',
  'perception.cohesionFalloff',
  'locomotion.avoidance*',
  // Tank size from tier 1: the page's radius formula uses the tank volume,
  // and a symbol on the page should open a slider the reader can move.
  'tank.width',
  'tank.height',
  'tank.depth',
];
const PREDATION = [
  'relations.k',
  'relations.hysteresis',
  'relations.pursuitWeight',
  'relations.burstWeight',
  'relations.giveUpSeconds',
  'relations.targetTieTolerance',
  'capture.*',
  'locomotion.burst*',
  'locomotion.interceptLookAhead',
];
const PANIC = [
  'relations.evade*',
  'relations.panic*',
  'relations.holdTime',
  'relations.refractoryTime',
  'relations.signal*',
  'relations.emergencyAlignmentWeight',
  'relations.alignmentSource*',
  'relations.alignmentReceiver*',
  'relations.escapePredictionTime',
  'relations.cohesionDrop',
];
// Panic knobs beyond the core five (flee strength, pulse threshold,
// refractory time, rise and decay). They tune how panic feels rather than what
// it is, so they wait for tier 6's finer mechanisms and tier 4 stays readable.
// The mechanisms themselves stay on at their defaults.
const PANIC_FINE = [
  'relations.evadePanicBoost',
  'relations.evadeLateralWeight',
  'relations.holdTime',
  'relations.signalDecayTime',
  'relations.escapePredictionTime',
  'relations.cohesionDrop',
  'relations.panicTurnBoost',
  'relations.panicMinTrigger',
];
// The pulse panic model's knobs (relations.panicModel 'pulse'). The wave
// replaced it on 2026-12-02 (see experiment-config.js); until the pulse code
// is deleted its knobs are hidden in every tier, tier 6 included, along with
// the switch back to it. Its per-species radii likewise.
const PULSE_ONLY = [
  'relations.panicModel',
  'relations.panicRiseRate',
  'relations.panicDecayRate',
  'relations.panicTurnBoost',
  'relations.panicMinTrigger',
  'relations.panicScatter*',
  'relations.scatterLatch',
  'relations.holdTime',
  'relations.refractoryTime',
  'relations.signalDecayTime',
  'relations.signalThreshold',
  'relations.cohesionDrop',
  'relations.evadePanicBoost',
  'relations.emergencyAlignment*',
  'relations.alignmentSource*',
  'relations.alignmentReceiver*',
];
const PULSE_ONLY_SCHOOL_FIELDS = [
  'startleRadius',
  'releaseRadius',
  'alarmRadius',
  'relayRadius',
  'signalRadius',
];
// Body size slows sustained speed and turning; arrives with species.
const TRAITS = ['traits.*'];
const ECOLOGY = ['ecology.*', 'plankton.*'];
// The prey size window. With only Gold and Red (tiers 3 and 4) it reads as
// a broken switch: KMax at or below k means "no upper edge", so dragging it
// turns hunting on, off, then on again. With three sizes it is what it is
// meant to be: the edge that decides whether the largest fish also eats the
// smallest (a web) or only the middle one (a chain).
const FOOD_WEB = ['relations.KMax'];
// Energy and plankton knobs beyond tier 5's core: living cost, hunting cost,
// how the store and those costs scale with size, what a catch and a plankton
// bite are worth, how a meal is shared, and how fast plankton regrows. The
// size scaling is core because the page's formulas are written in it, and a
// symbol on the page should be a slider the reader can move.
// The rest shape the numbers rather than the idea, so they wait for tier 6,
// like PANIC_FINE. Display-only paths (carcasses, particles) are not listed;
// they stay under Non-research settings.
const ECOLOGY_FINE = [
  'ecology.enabled',
  'ecology.seekHungerRatio',
  'ecology.initialEnergyRatio',
  'ecology.initialEnergyJitter',
  'ecology.energyShareRadius',
  'ecology.minBurstEnergyRatio',
  'ecology.burstSizeScaled',
  'ecology.grazeSizeExponent',
  'ecology.grazeHungerRatio',
  'plankton.enabled',
  'plankton.halfSaturationFraction',
  'plankton.forageRadius',
  'plankton.senseRadius',
  'plankton.usesPerParticle',
  'plankton.maxIntakePerFish',
];
// Parameters of withoutDetails' mechanisms; hidden until tier 6.
const DETAILS = [
  'relations.signalThreshold',
  'relations.emergencyAlignment*',
  'relations.alignmentSource*',
  'relations.alignmentReceiver*',
  'relations.scatterLatch',
  'relations.panicScatter*',
  'ecology.desperation*',
  'ecology.debtSettleSeconds',
];
// Tier 6 unhides everything, about sixty research knobs at once. Its core is
// the switch and main knobs of each mechanism it adds; the rest of what it
// adds is shown folded under More and not marked as new.
const FULL_CORE = [
  'relations.emergencyAlignment',
  'relations.emergencyAlignmentWeight',
  'schools.signalRadius',
  'relations.scatterLatch',
  'relations.panicScatterEnter',
  'ecology.desperation',
  'ecology.desperationEnterRatio',
  'ecology.desperationSpeedBoost',
  'ecology.desperationDebt',
  'ecology.debtSettleSeconds',
];

const REYNOLDS_FIELDS = [
  'count',
  'separationRadius',
  'alignmentRadius',
  'cohesionRadius',
  'separationFov',
  'alignmentFov',
  'cohesionFov',
  'separationWeight',
  'alignmentWeight',
  'cohesionWeight',
  'targetNeighbors',
];
const SPECIES_FIELDS = ['name', 'color', 'size', 'cruiseSpeed', 'maxSpeed', 'turnSpeed'];
const ENERGY_FIELDS = ['grazeRate', 'metabolismMultiplier'];
// Every energy knob, hidden in tier 6 while energy is off.
const ENERGY_PATHS = [...ECOLOGY];
// Per-species radii of hunting (tier 3) and panic (tier 4). The release
// radius and the heading signal radius wait for tier 6, which shows every
// field: one only stops a fish flickering at the edge, the other belongs to
// copying headings.
const HUNT_FIELDS = ['huntSenseRadius', 'lockRadius', 'huntFov'];
const PANIC_FIELDS = ['threatRadius', 'startleRadius', 'alarmRadius', 'relayRadius', 'panicReach', 'panicFov'];


export const TIERS = [
  {
    number: 1,
    title: 'Reynolds flocking',
    configure(config) {
      keepSchools(config, ['gold']);
      withoutEcology(config);
      withoutPredation(config);
      withoutTraits(config);
      withTunedGold(config);
    },
    globals: BASICS,
    schoolFields: [...REYNOLDS_FIELDS, 'size', 'cruiseSpeed', 'maxSpeed', 'turnSpeed'],
  },
  {
    number: 2,
    title: 'Species',
    configure(config) {
      keepSchools(config, ['gold', 'red']);
      withoutEcology(config);
      withoutPredation(config);
      withTunedGold(config);
      withSchoolsScaledFromGold(config);
    },
    globals: [...BASICS, ...TRAITS],
    schoolFields: [...REYNOLDS_FIELDS, ...SPECIES_FIELDS],
    // From the second species on, readers can add and remove schools.
    allowSchoolEditing: true,
    turnFigure: true,
  },
  {
    number: 3,
    title: 'Predation',
    configure(config) {
      keepSchools(config, ['gold', 'red']);
      withoutEcology(config);
      withoutPanic(config);
      withTunedGold(config);
      withSchoolsScaledFromGold(config);
    },
    globals: [...BASICS, ...TRAITS, ...PREDATION],
    schoolFields: [...REYNOLDS_FIELDS, ...SPECIES_FIELDS, ...HUNT_FIELDS],
    allowSchoolEditing: true,
  },
  {
    number: 4,
    title: 'Panic',
    configure(config) {
      keepSchools(config, ['gold', 'red']);
      withoutEcology(config);
      withoutDetails(config);
      withTunedGold(config);
      withSchoolsScaledFromGold(config);
    },
    globals: [...BASICS, ...TRAITS, ...PREDATION, ...PANIC],
    hidden: [...DETAILS, ...PANIC_FINE],
    schoolFields: [...REYNOLDS_FIELDS, ...SPECIES_FIELDS, ...HUNT_FIELDS, ...PANIC_FIELDS],
    allowSchoolEditing: true,
  },
  {
    number: 5,
    // Was "Energy and plankton" until 2026-12-02. Energy (stores, costs,
    // plankton, starving) is off and hidden in tiers 5 and 6 until it is
    // redone; the code stays (ecology.enabled).
    title: 'Many species',
    configure(config) {
      withoutEcology(config);
      withoutDetails(config);
      withTunedGold(config, { keepTank: true });
      withSpeciesFromSize(config);
    },
    globals: [...BASICS, ...TRAITS, ...PREDATION, ...PANIC, ...FOOD_WEB],
    hidden: [...DETAILS, ...PANIC_FINE],
    schoolFields: [...REYNOLDS_FIELDS, ...SPECIES_FIELDS, ...HUNT_FIELDS, ...PANIC_FIELDS],
    allowSchoolEditing: true,
  },
  {
    number: 6,
    // Was "Full ecosystem" until 2026-12-02: the finer mechanisms are hidden
    // (pulse panic, energy), and this tier is tier 5's species in a tank
    // with obstacles, the provisional last tier.
    title: 'Simulation',
    configure(config) {
      withoutEcology(config);
      withoutDetails(config);
      withTunedGold(config, { keepTank: true });
      withSpeciesFromSize(config);
      withObstacles(config);
    },
    // null = no filter: every parameter, and schools can be added or removed.
    // Energy is the exception while it is off (see tier 5).
    globals: null,
    hidden: ENERGY_PATHS,
    schoolFields: null,
    hiddenSchoolFields: ENERGY_FIELDS,
    core: FULL_CORE,
    allowSchoolEditing: true,
  },
];

export function tierByNumber(number) {
  return TIERS.find((tier) => tier.number === number) ?? null;
}

export function tierConfig(number) {
  const tier = tierByNumber(number);
  if (!tier) throw new Error(`Unknown tier: ${number}`);
  const config = createDefaultConfig();
  tier.configure(config);
  return config;
}

function matchesPath(patterns, path) {
  return patterns.some((pattern) =>
    pattern.endsWith('*')
      ? path.startsWith(pattern.slice(0, -1))
      : path === pattern
  );
}

function visibility(tier) {
  return {
    global: (spec) =>
      (tier.globals === null || matchesPath(tier.globals, spec.path)) &&
      !matchesPath(tier.hidden ?? [], spec.path) &&
      !matchesPath(PULSE_ONLY, spec.path),
    schoolField: (field) =>
      (tier.schoolFields === null || tier.schoolFields.includes(field)) &&
      !PULSE_ONLY_SCHOOL_FIELDS.includes(field) &&
      !(tier.hiddenSchoolFields ?? []).includes(field),
  };
}

export function tierPanelScope(number) {
  const tier = tierByNumber(number);
  if (!tier) throw new Error(`Unknown tier: ${number}`);
  const shown = visibility(tier);
  // "New" = shown here but not in the tier before. Tier 1 has nothing to
  // compare against, so nothing is marked there.
  const previous = tierByNumber(number - 1);
  const before = previous ? visibility(previous) : null;
  const isNew = (kind) => (item) =>
    before !== null && shown[kind](item) && !before[kind](item);
  // Without a `core` list everything a tier adds is core.
  const isCore = (path) => !tier.core || matchesPath(tier.core, path);
  const isNewGlobal = isNew('global');
  const isNewSchoolField = isNew('schoolField');
  return {
    eyebrow: `TIER ${tier.number}`,
    // Tier 1 has nothing before it, so nothing is "new"; its page introduces
    // every mechanism it shows.
    firstTier: before === null,
    showTurnFigure: tier.turnFigure ?? false,
    allowSchoolEditing: tier.allowSchoolEditing ?? false,
    isNewSchoolEditing:
      before !== null &&
      (tier.allowSchoolEditing ?? false) &&
      !(previous.allowSchoolEditing ?? false),
    showGlobal: shown.global,
    showSchoolField: shown.schoolField,
    isNewGlobal,
    isNewSchoolField,
    // What the panel marks as new: added here and part of the tier's core.
    isNewCoreGlobal: (spec) => isNewGlobal(spec) && isCore(spec.path),
    isNewCoreSchoolField: (field) =>
      isNewSchoolField(field) && isCore(`schools.${field}`),
    // Added here but not core: folded under More.
    isDetailGlobal: (spec) => isNewGlobal(spec) && !isCore(spec.path),
  };
}
