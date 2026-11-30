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

// Panel paths. An entry ending in `*` matches every path with that prefix.
const BASICS = [
  'runtime.timeScale',
  'runtime.seed',
  'runtime.randomizeSeed',
  'runtime.spawnMode',
  'perception.fovDegrees',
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
  'separationWeight',
  'alignmentWeight',
  'cohesionWeight',
  'targetNeighbors',
];
const SPECIES_FIELDS = ['name', 'color', 'size', 'cruiseSpeed', 'maxSpeed', 'turnSpeed'];
const ENERGY_FIELDS = ['grazeRate', 'metabolismMultiplier'];
// Per-species radii of hunting (tier 3) and panic (tier 4). The release
// radius and the heading signal radius wait for tier 6, which shows every
// field: one only stops a fish flickering at the edge, the other belongs to
// copying headings.
const HUNT_FIELDS = ['huntSenseRadius', 'lockRadius'];
const PANIC_FIELDS = ['threatRadius', 'startleRadius', 'alarmRadius', 'relayRadius'];


export const TIERS = [
  {
    number: 1,
    title: 'Reynolds flocking',
    configure(config) {
      keepSchools(config, ['gold']);
      withoutEcology(config);
      withoutPredation(config);
      withoutTraits(config);
      // Compact tank + forward cone + uniform cohesion + alignment > separation
      // so the school streams in waves instead of collapsing into static balls.
      Object.assign(config.tank, { width: 2, height: 1.2, depth: 0.8 });
      Object.assign(config.schools[0], {
        count: 500,
        cruiseSpeed: 0.23,
        maxSpeed: 0.46,
        turnSpeed: 2.8,
        separationRadius: 0.12,
        separationWeight: 0.85,
        alignmentRadius: 0.221,
        alignmentWeight: 1.25,
        cohesionRadius: 0.3,
        cohesionWeight: 0.4,
      });
      Object.assign(config.perception, {
        fovDegrees: 200,
        separationFalloff: 'inverse',
        cohesionFalloff: 'uniform',
      });
      Object.assign(config.locomotion, {
        maxForce: 5.2,
        avoidanceLookAhead: 0.23,
        avoidanceWeight: 1,
        avoidanceAngleStep: 18,
        maxPitchDegrees: 57,
      });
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
    },
    globals: [...BASICS, ...TRAITS, ...PREDATION, ...PANIC],
    hidden: [...DETAILS, ...PANIC_FINE],
    schoolFields: [...REYNOLDS_FIELDS, ...SPECIES_FIELDS, ...HUNT_FIELDS, ...PANIC_FIELDS],
    allowSchoolEditing: true,
  },
  {
    number: 5,
    title: 'Energy and plankton',
    configure(config) {
      withoutDetails(config);
    },
    globals: [...BASICS, ...TRAITS, ...PREDATION, ...PANIC, ...FOOD_WEB, ...ECOLOGY],
    hidden: [...DETAILS, ...PANIC_FINE, ...ECOLOGY_FINE],
    schoolFields: [
      ...REYNOLDS_FIELDS,
      ...SPECIES_FIELDS,
      ...HUNT_FIELDS,
      ...PANIC_FIELDS,
      ...ENERGY_FIELDS,
    ],
    allowSchoolEditing: true,
  },
  {
    number: 6,
    title: 'Full ecosystem',
    configure() {},
    // null = no filter: every parameter, and schools can be added or removed.
    globals: null,
    schoolFields: null,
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
      !matchesPath(tier.hidden ?? [], spec.path),
    schoolField: (field) =>
      tier.schoolFields === null || tier.schoolFields.includes(field),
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
