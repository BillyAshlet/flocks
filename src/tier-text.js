/**
 * The paper column's text, one entry per tier: what was added, why, what to
 * watch, and the model.
 *
 * `added` and `watch` were written against each tier's configuration in
 * tiers.js. `why` is the author's; a tier without one shows a placeholder.
 * The model describes what the code computes, not textbook boids: when the
 * code changes, this has to change with it.
 *
 * Symbols tied to a slider are written with `sym(path, tex)`. The page colors
 * them by mechanism and clicking one opens that slider. A quantity this tier
 * does not let the reader change is written as its number instead.
 *
 * A paragraph or formula may be a function of the running config, for rules
 * with several forms (separation has three falloffs): the page redraws it
 * when the form changes. `live` lists values shown under a section, read
 * from the running simulation and lit up when they change.
 */

import {
  deriveSchool,
  effectiveMaxSpeed,
  effectiveTurnSpeed,
  energyCapacityFor,
  metabolicRate,
  sustainedSpeedScale,
} from './experiment-model.js';

/** A formula symbol linked to the panel parameter at `path`. */
export function sym(path, tex) {
  return `\\htmlData{param=${path}}{${tex}}`;
}

const K = sym('schools.*.targetNeighbors', 'k');
const N = sym('schools.*.count', 'N');
// Volume is width × height × depth; the symbol opens the tank folder.
const V = sym('tank.width', 'V');
// Each species' three radii. In 'neighbors' mode the cohesion radius is
// computed, so it is written plain (not a slider) there.
const RS = sym('schools.*.separationRadius', 'R_s');
const RA = sym('schools.*.alignmentRadius', 'R_a');
const RC_SET = sym('schools.*.cohesionRadius', 'R_c');
const fromNeighbors = (config) => config.perception.radiusMode === 'neighbors';
const rc = (config) => (fromNeighbors(config) ? 'R_c' : RC_SET);
// Weights are upright w: an italic w reads like omega.
const WS = sym('schools.*.separationWeight', '\\mathrm{w}_s');
const WA = sym('schools.*.alignmentWeight', '\\mathrm{w}_a');
const WC = sym('schools.*.cohesionWeight', '\\mathrm{w}_c');
// Each rule's own view cone, as a full angle.
const FS = sym('schools.*.separationFov', '\\varphi_s');
const FA = sym('schools.*.alignmentFov', '\\varphi_a');
const FC = sym('schools.*.cohesionFov', '\\varphi_c');
// How many nearest neighbors the three rules read (0 = everyone in range).
const M = sym('perception.neighborLimit', 'm');
const LOOK = sym('locomotion.avoidanceLookAhead', '\\ell');
const STEP = sym('locomotion.avoidanceAngleStep', '\\theta');
const WAV = sym('locomotion.avoidanceWeight', '\\mathrm{w}_{\\text{wall}}');

// Tier 2
const B = sym('schools.*.size', 'b');
const U0 = sym('schools.*.cruiseSpeed', 'u_0');
const V0 = sym('schools.*.maxSpeed', 'v_0');
const OMEGA0 = sym('schools.*.turnSpeed', '\\omega_0');
const ALPHA_V = sym('traits.sizeSpeedPenaltyExponent', '\\alpha_v');
const PHI_V = sym('traits.minSustainedSpeedFactor', '\\phi_v');
const ALPHA_W = sym('traits.sizeTurnPenaltyExponent', '\\alpha_\\omega');
const PHI_W = sym('traits.minTurnFactor', '\\phi_\\omega');
// Tier 3
const KREL = sym('relations.k', 'k_{\\text{hunt}}');
const RSENSE = sym('schools.*.huntSenseRadius', 'R_{\\text{sense}}');
const RLOCK = sym('schools.*.lockRadius', 'R_{\\text{lock}}');
// Hunting radii are read off the largest school, the one that hunts at
// tiers 3 and 4; the first school is the prey there.
const hunter = (config) =>
  deriveSchool(config, config.schools.reduce((a, b) => (b.size > a.size ? b : a)));
// Tier 5 size scaling of the energy store and of metabolism.
const E1 = sym('ecology.energyCapacity', 'E_1');
const ALPHA_E = sym('ecology.capacitySizeExponent', '\\alpha_E');
const ALPHA_MU = sym('ecology.basalSizeExponent', '\\alpha_\\mu');
const WP = sym('relations.pursuitWeight', '\\mathrm{w}_p');
const WB = sym('relations.burstWeight', '\\mathrm{w}_b');
const TLEAD = sym('locomotion.interceptLookAhead', 't_{\\text{lead}}');
// Tier 4
const ETA = sym('relations.signalThreshold', '\\eta');
const RTHREAT = sym('schools.*.threatRadius', 'R_{\\text{threat}}');
// The panic wave (relations.panicModel 'wave'), which replaced the alarm
// pulse on 2026-12-02. The pulse model's symbols (alarm, startle, relay
// radii, refractory time) went with its text.
const GAIN = sym('relations.panicDirectGain', 'G');
const SBOOST = sym('relations.panicSensingBoost', 's');
const RP = sym('schools.*.panicReach', 'R_{\\text{p}}');
const TRISE = sym('relations.panicRiseTime', 't_{\\text{rise}}');
const TFADE = sym('relations.panicFadeTime', 't_{\\text{fade}}');
const KSEP = sym('relations.panicSeparationBoost', 'K');
const NSEP = sym('relations.panicSeparationPower', 'n');
const WF = sym('relations.panicFollowWeight', '\\mathrm{w}_f');
const WE = sym('relations.evadeWeight', '\\mathrm{w}_e');
// Tier 5
const MU0 = sym('ecology.basalRate', '\\mu_0');
const MUB = sym('ecology.burstMetabolicRate', '\\mu_b');
const MULT = sym('schools.*.metabolismMultiplier', 'm');
const GRAZE = sym('schools.*.grazeRate', 'g');
const EP = sym('ecology.planktonEnergy', 'e_p');
const TREGROW = sym('plankton.regrowSeconds', 't_{\\text{regrow}}');
const SNEAR = sym('ecology.energyShareLocal', 's_{\\text{near}}');
const SSCHOOL = sym('ecology.energyShareSchool', 's_{\\text{school}}');
const KAPPA = sym('ecology.captureEnergyPerSize', '\\kappa');
const KMAX = sym('relations.KMax', 'k_{\\max}');
// Tier 6
const WEM = sym('relations.emergencyAlignmentWeight', '\\mathrm{w}_{\\text{copy}}');
const RSIG = sym('schools.*.signalRadius', 'R_{\\text{sig}}');
const BSRC = sym('relations.alignmentSourceBoost', '\\beta_{\\text{src}}');
const BRCV = sym('relations.alignmentReceiverBoost', '\\beta_{\\text{rcv}}');
const RCVMAX = sym('relations.alignmentReceiverMax', '\\beta_{\\max}');
const PIN = sym('relations.panicScatterEnter', 'p_{\\text{in}}');
const POUT = sym('relations.panicScatterExit', 'p_{\\text{out}}');
const QIN = sym('ecology.desperationEnterRatio', 'q_{\\text{in}}');
const QOUT = sym('ecology.desperationRecoverRatio', 'q_{\\text{out}}');
const TDESP = sym('ecology.desperationSeconds', 't_d');
const BDESP = sym('ecology.desperationSpeedBoost', '\\beta_d');
const PDESP = sym('ecology.desperationPursuitBoost', '\\beta_p');
const EXH = sym('ecology.desperationExhaustedSpeed', '\\epsilon');
const CNOW = sym('ecology.desperationCostShare', 'c_{\\text{now}}');
const TSETTLE = sym('ecology.debtSettleSeconds', 't_{\\text{settle}}');

// The forms a rule can take, as they are in experiment-simulation.js.
const SEPARATION_FALLOFF = {
  inverse: { g: '\\frac{1}{d_{ij}}', words: 'one over its distance' },
  linear: { g: `\\left(1 - \\frac{d_{ij}}{${RS}}\\right)`, words: 'a share that falls linearly to zero at the separation radius' },
  invlog: { g: `\\ln\\frac{${RS}}{d_{ij}}`, words: 'the log of the separation radius over its distance' },
};
const separationFalloff = (config) =>
  SEPARATION_FALLOFF[config.perception.separationFalloff] ?? SEPARATION_FALLOFF.inverse;
const inverseCohesion = (config) => config.perception.cohesionFalloff === 'inverse';

export const TIER_TEXT = {
  // Before the tiers: what the whole thing is, shown running, and how to read
  // the pages that follow. `sections` replaces added / why / watch here.
  0: {
    summary: 'The whole ecosystem at once, and how the tiers build it.',
    sections: [
      {
        heading: 'What you are looking at',
        paragraphs: [
          'flocks is a fish-school system grown out of Craig Reynolds’ boids, one rule at a time. The tank is running all of it at once: three species of different sizes, hunting, panic that spreads through a school, energy, plankton, and a few finer mechanisms.',
          'No fish knows the shape of its school. Each one follows local rules and looks only at the fish around it; the pods, startles, chases and die-offs come from that.',
        ],
      },
      {
        heading: 'How it is built up',
        paragraphs: [
          'The next six tiers take it apart and build it back up, starting from plain boids. Each tier adds one kind of rule and says what was added, why I added it, and what to watch for. Below that is the model: the rule as it is in the code, with every symbol named.',
        ],
      },
      {
        heading: 'How to read a tier',
        list: [
          'Highlighted symbols in a formula can be changed. Click one to open its slider on the right.',
          'Bold parameters in the panel are new at that tier; their folders take the color of their mechanism.',
          'Hold Enter to speed time up, hold Space to slow it down. Drag to orbit the tank.',
        ],
      },
    ],
  },
  1: {
    added: 'Three rules per fish (separation, alignment, cohesion) and walls.',
    why: [
      "This project started from two things colliding: a water-jet ring-toss toy I played with as a kid, and Craig Reynolds' boids. I first set out to rebuild the toy as a game; I didn't carry on with the game, but the fish stayed. The toy and boids share one idea: simple rules, complex systems. Each fish follows three rules (keep a little distance, match your neighbors' direction, move toward your neighbors) and only looks at the fish around it. No leader, no choreography.",
      "The interesting part is tuning. Each rule has a strength and a reach, and small changes swing the whole school between two dead ends: too tidy, and everything locks into one regular loop; too loose, and it's just noise. What I was looking for is the narrow band in between: regular enough that you sense a pattern, irregular enough that you can't describe it in one sentence.",
      "Tuning also showed me the three rules don't do the same job. Separation mostly just keeps fish from bumping into each other. The large shapes come from alignment and cohesion.",
    ],
    watch:
      'Pods form, merge and split, though no fish knows the shape of its school.',
    model: {
      sections: [
        {
          title: 'Who counts as a neighbor',
          text: [
            (config) =>
              fromNeighbors(config)
                ? "Each fish looks at the fish of its own school within three radii, one per rule. Separation and alignment radii are set for each species. The cohesion radius is computed here: it is the radius of a sphere that would hold k fish if the school were spread evenly through the tank."
                : "Each fish looks at the fish of its own school within three radii, one per rule, set for each species: the closest neighbors it pushes away from, a wider ring whose heading it matches, and the widest it moves toward. They are set separately because the three forces act differently; separation, for one, grows sharply as a neighbor comes close.",
            (config) =>
              fromNeighbors(config)
                ? "The reach then follows density: more fish or a smaller tank shrink the cohesion radius, so a fish keeps about k neighbors on average whatever the school or tank size. The switch \"cohesion radius from\" in the Cohesion folder sets it back to a radius set directly, and the formula below changes with it."
                : "The cohesion radius can instead be computed from a target number of neighbors (the switch \"cohesion radius from\" in the Cohesion folder). Then the reach follows density, so a fish keeps about the same number of neighbors when fish are added or the tank changes size. The formula below changes with the switch.",
            'Each rule also has its own field of view, as in Reynolds’ own boids code: a neighbor counts only if it sits inside that rule’s forward cone. Separation’s is wide (270°) and alignment’s narrow (91°, only fish ahead), as in his code. Cohesion’s is 120° here, narrower than his 197°, so a fish moves toward the fish ahead of it and the school strings out. The blind cones behind the tail make turns travel fish by fish instead of snapping symmetrically.',
            (config) =>
              (config.perception.neighborLimit ?? 0) > 0
                ? `Before any of that, a fish picks the ${config.perception.neighborLimit} fish of its school nearest to it; a fish behind it counts as √2 times as far, so nearer fish ahead win. The radii and cones then filter those ${config.perception.neighborLimit}, and nobody else counts, however many fish are in range. Starlings track about seven neighbors like this whatever the distance (Ballerini et al., 2008), and Reynolds’ evoflock uses seven. Counting everyone in range, a large school pulled like gravity: groups that came near it merged into one.`
                : 'Every fish within a rule’s radius and cone counts, however many there are (the nearest-neighbors setting is 0).',
          ],
          formulas: [
            `\\mathcal{K}_i = \\text{the } ${M} \\text{ nearest},\\ \\text{by } d_{ij}^{2}\\ (2\\,d_{ij}^{2} \\text{ behind})`,
            (config) =>
              `\\mathcal{N}^{s}_i = \\{\\, j \\in \\mathcal{K}_i : d_{ij} < ${RS},\\ \\angle_{ij} \\le \\tfrac{${FS}}{2} \\,\\},\\qquad \\mathcal{N}^{a}_i = \\{\\, j \\in \\mathcal{K}_i : d_{ij} < ${RA},\\ \\angle_{ij} \\le \\tfrac{${FA}}{2} \\,\\},\\qquad \\mathcal{N}^{c}_i = \\{\\, j \\in \\mathcal{K}_i : d_{ij} < ${rc(config)},\\ \\angle_{ij} \\le \\tfrac{${FC}}{2} \\,\\}`,
            (config) =>
              fromNeighbors(config)
                ? `R_c = \\max\\!\\left(\\sqrt[3]{\\dfrac{3\\,${K}\\,${V}}{4\\pi\\,${N}}},\\; 0.138\\right)`
                : `${RC_SET},\\ ${RS},\\ ${RA}\\ \\text{set for each species}`,
          ],
          where: [
            { tex: '\\mathcal{N}^{s}_i,\\ \\mathcal{N}^{a}_i,\\ \\mathcal{N}^{c}_i', name: 'neighbor sets', meaning: 'the fish of i’s own school that each rule looks at' },
            { tex: '\\mathcal{K}_i', name: 'nearest neighbors', meaning: 'the fish of i’s own school the rules may read, at most m of them' },
            { tex: M, name: 'nearest count', meaning: 'how many nearest neighbors the rules read; 0 reads everyone in range', value: ({ config }) => config.perception.neighborLimit },
            { tex: 'd_{ij}', name: 'distance', meaning: 'between fish i and fish j' },
            { tex: '\\angle_{ij}', name: 'bearing', meaning: 'angle between fish i’s heading and neighbor j' },
            { tex: FS, name: 'separation field of view', meaning: 'forward cone of neighbors to push away from; 360° sees all round', value: ({ school }) => school.separationFov, unit: '°' },
            { tex: FA, name: 'alignment field of view', meaning: 'forward cone of neighbors whose heading it matches', value: ({ school }) => school.alignmentFov, unit: '°' },
            { tex: FC, name: 'cohesion field of view', meaning: 'forward cone of neighbors it moves toward', value: ({ school }) => school.cohesionFov, unit: '°' },
            { tex: RS, name: 'separation radius', meaning: 'how close a neighbor must be to push away from', value: ({ derived }) => derived.separationRadius },
            { tex: RA, name: 'alignment radius', meaning: 'how close a neighbor must be to match its heading', value: ({ derived }) => derived.alignmentRadius },
            { tex: RC_SET, name: 'cohesion radius', meaning: 'how far a fish looks for neighbors to move toward', value: ({ derived }) => derived.cohesionRadius },
            { tex: K, name: 'target neighbors', meaning: 'computed mode only: how many fish the cohesion radius would hold if the school were spread evenly', value: ({ school }) => school.targetNeighbors },
            { tex: N, name: 'school size', meaning: 'number of fish in the school', value: ({ school }) => school.count },
            { tex: V, name: 'tank volume', meaning: 'width × height × depth', value: ({ config }) => config.tank.width * config.tank.height * config.tank.depth },
            { tex: '0.138', name: 'radius floor', meaning: 'computed mode only: three body lengths; the cohesion radius never gets smaller' },
          ],
        },
        {
          title: 'The three rules',
          text: [
            (config) =>
              `Separation pushes away from each close neighbor, along the line between them, by ${separationFalloff(config).words}. Alignment is the average velocity of the neighbors. ` +
              (inverseCohesion(config)
                ? 'Cohesion points at a weighted center of the neighbors, where close fish count much more than far ones, so a fish belongs to its own pod before the school as a whole.'
                : 'Cohesion points at the plain center of the neighbors, as in classic boids.'),
          ],
          formulas: [
            (config) =>
              `\\mathbf{s}_i = -\\!\\!\\sum_{d_{ij} < ${RS}}\\! \\hat{\\mathbf{d}}_{ij}\\, ${separationFalloff(config).g},\\qquad \\hat{\\mathbf{d}}_{ij} = \\frac{\\mathbf{x}_j - \\mathbf{x}_i}{d_{ij}}`,
            `\\mathbf{a}_i = \\frac{1}{n_a}\\!\\sum_{d_{ij} < ${RA}}\\! \\mathbf{v}_j`,
            (config) =>
              inverseCohesion(config)
                ? `\\mathbf{c}_i = \\frac{\\sum_{d_{ij} < ${rc(config)}} q_j\\,\\mathbf{x}_j}{\\sum_{d_{ij} < ${rc(config)}} q_j} - \\mathbf{x}_i,\\qquad q_j = \\frac{1}{d_{ij}^{2} + (0.15\\,${rc(config)})^{2}}`
                : `\\mathbf{c}_i = \\frac{1}{n_c}\\!\\sum_{d_{ij} < ${rc(config)}}\\! \\mathbf{x}_j - \\mathbf{x}_i`,
          ],
          // Drawn under the formulas: the rules' directions, and each
          // neighbor's share of them (src/neighbor-figure.js).
          figure: 'neighbors',
          where: [
            { tex: '\\mathbf{s}_i', name: 'separation', meaning: 'direction fish i wants to move to get away from close neighbors' },
            { tex: '\\mathbf{a}_i', name: 'alignment', meaning: 'the average velocity of its neighbors' },
            { tex: '\\mathbf{c}_i', name: 'cohesion', meaning: 'from fish i toward the (weighted) center of its neighbors' },
            { tex: '\\mathbf{x}_i,\\ \\mathbf{x}_j', name: 'positions', meaning: 'of fish i and of a neighbor j' },
            { tex: '\\mathbf{v}_j', name: 'velocity', meaning: 'of neighbor j' },
            { tex: 'd_{ij}', name: 'distance', meaning: 'between fish i and neighbor j' },
            { tex: '\\hat{\\mathbf{d}}_{ij}', name: 'unit direction', meaning: 'from i toward j' },
            { tex: 'n_a,\\ n_c', name: 'neighbor counts', meaning: 'inside the alignment radius and inside the cohesion radius' },
            { tex: 'q_j', name: 'closeness', meaning: 'inverse mode only: how much neighbor j counts in the cohesion center; near fish count far more' },
          ],
        },
        {
          title: 'From rules to motion',
          text: [
            "Each rule becomes a steering force the way Reynolds did it: the velocity the rule asks for, at full speed, minus the velocity the fish has now. Only a rule's direction matters, so a crowd pushes no harder than one neighbor. The weights decide how much each rule counts.",
            'Each step (1/60 s) then goes in this order. The total force is capped. The fish turns toward the velocity that force asks for, but its heading turns at most at its turn speed, and never steeper than 57° up or down. Its speed is the size of that asked-for velocity, pulled gently up toward its cruise speed when it falls below it, and capped at its top speed; nothing pulls it down toward cruise from above. Then it moves.',
          ],
          formulas: [
            `\\operatorname{steer}(\\mathbf{u}) = \\operatorname{cap}_{5.2}\\!\\left(${V0}\\,\\hat{\\mathbf{u}} - \\mathbf{v}_i\\right)`,
            `\\begin{aligned}\\mathbf{F}_i = \\operatorname{cap}_{5.2}\\big( & ${WS}\\,\\operatorname{steer}(\\mathbf{s}_i) + ${WA}\\,\\operatorname{steer}(\\mathbf{a}_i) \\\\ & + ${WC}\\,\\operatorname{steer}(\\mathbf{c}_i) \\\\ & + \\mathbf{F}^{\\text{wall}}_i + \\mathbf{F}^{\\text{wander}}_i \\big)\\end{aligned}`,
            `\\mathbf{v}^{*} = \\mathbf{v}_i + \\mathbf{F}_i\\,\\Delta t`,
            `\\hat{\\mathbf{h}} = \\hat{\\mathbf{v}}_i \\text{ turned toward } \\hat{\\mathbf{v}}^{*} \\text{ by at most } ${OMEGA0}\\,\\Delta t`,
            `\\begin{aligned} & s = \\lvert \\mathbf{v}^{*} \\rvert \\\\ & \\text{if } s < ${U0}:\\ s \\leftarrow s + (${U0} - s)(1 - e^{-3\\Delta t}) \\\\ & s \\leftarrow \\min(s,\\ ${V0}) \\end{aligned}`,
            `\\mathbf{v}_i \\leftarrow s\\,\\hat{\\mathbf{h}},\\qquad \\mathbf{x}_i \\leftarrow \\mathbf{x}_i + \\mathbf{v}_i\\,\\Delta t`,
          ],
          where: [
            { tex: '\\operatorname{steer}(\\mathbf{u})', name: 'steering', meaning: 'the push that turns the current velocity toward direction u at top speed; when u points to the side or behind, part of it pushes backward and slows the fish' },
            { tex: '\\operatorname{cap}_{5.2}', name: 'force cap', meaning: 'shortens a force longer than 5.2 m/s² to 5.2, keeping its direction' },
            { tex: V0, name: 'top speed', meaning: 'fastest the fish can swim', value: ({ school }) => school.maxSpeed },
            { tex: U0, name: 'cruise speed', meaning: 'speed a slow fish is gently pulled back up to', value: ({ school }) => school.cruiseSpeed },
            { tex: OMEGA0, name: 'turn speed', meaning: 'how fast the heading can turn', value: ({ school }) => school.turnSpeed, unit: 'rad/s' },
            { tex: '\\mathbf{F}_i', name: 'total force', meaning: 'on fish i this step' },
            { tex: WS, name: 'separation weight', meaning: 'how much separation counts', value: ({ school }) => school.separationWeight },
            { tex: WA, name: 'alignment weight', meaning: 'how much alignment counts', value: ({ school }) => school.alignmentWeight },
            { tex: WC, name: 'cohesion weight', meaning: 'how much cohesion counts', value: ({ school }) => school.cohesionWeight },
            { tex: '\\mathbf{F}^{\\text{wall}}_i', name: 'wall force', meaning: 'see Walls below' },
            { tex: '\\mathbf{F}^{\\text{wander}}_i', name: 'wander', meaning: 'a small, slow wobble with weight 0.08' },
            { tex: '\\mathbf{v}_i', name: 'velocity', meaning: 'of fish i' },
            { tex: '\\mathbf{v}^{*}', name: 'asked-for velocity', meaning: 'where the force would take the velocity in one step, before turning and speed limits' },
            { tex: '\\hat{\\mathbf{h}}', name: 'new heading', meaning: 'the old heading turned toward v* as far as the turn speed allows' },
            { tex: 's', name: 'new speed', meaning: 'raised toward cruise speed from below (rate 3 per second), capped at top speed' },
            { tex: '\\Delta t', name: 'time step', meaning: '1/60 s' },
          ],
          note: 'Body size is on the panel already, but at this tier it only sets how big the fish are drawn. From tier 2 on it also sets speed and turning: a larger body swims a little faster but turns more slowly.',
        },
        {
          title: 'Walls',
          // The wall figure: the ray ahead and the headings tried in turn.
          figure: 'walls',
          text: [
            "A fish casts a ray ahead of it. If the ray reaches a wall, the fish tries headings turned further and further to either side until one is clear, and steers toward it, harder the closer the wall.",
            "Reynolds’ 1987 paper has a section on obstacles. It compares a force field, where walls push fish away, with steering to avoid, where a fish looks only at what is ahead and turns past it, and prefers the second: pushed straight back by a wall it swims at, a fish slows down without knowing which way to turn. This follows the second idea; the search, one angle step at a time, is this project’s own.",
          ],
          formulas: [
            `\\mathbf{F}^{\\text{wall}}_i = ${WAV}\\,(1 + 2u)\\,\\operatorname{steer}(\\mathbf{h}),\\qquad u = 1 - \\frac{d_{\\text{hit}}}{${LOOK}}`,
            `\\mathbf{h} = \\text{first clear heading among } \\pm${STEP},\\ \\pm 2${STEP},\\ \\dots`,
          ],
          where: [
            { tex: LOOK, name: 'look-ahead', meaning: 'length of the ray cast along the heading', value: ({ config }) => config.locomotion.avoidanceLookAhead },
            { tex: 'd_{\\text{hit}}', name: 'hit distance', meaning: 'how far along the ray the wall is' },
            { tex: 'u', name: 'urgency', meaning: '0 when the wall is at the ray’s tip, 1 at contact' },
            { tex: '\\mathbf{h}', name: 'escape heading', meaning: 'the first turned heading whose ray is clear' },
            { tex: STEP, name: 'turn step', meaning: 'how much each tried heading turns further', value: ({ config }) => config.locomotion.avoidanceAngleStep, unit: '°' },
            { tex: WAV, name: 'wall weight', meaning: 'how hard a fish steers off a wall', value: ({ config }) => config.locomotion.avoidanceWeight },
          ],
        },
        {
          title: 'Where this differs from textbook boids',
          list: [
            'Each rule has its own radius for each species, and the cohesion radius can follow density (a target number of neighbors) instead of being set.',
            'Neighbors are a fish’s nearest few (topological), not everyone within a radius as in the 1987 paper; the radii only cap how far those few may be.',
            'Turning is limited to a maximum rate, so no fish can reverse on the spot.',
          ],
        },
      ],
    },
  },
  2: {
    added: 'A second, larger species; body size sets speed and turning by quarter-power scaling.',
    why: [
      'One species was already interesting, so I wanted to see two. At this tier the only thing between species is that they don’t stick together; nobody hunts anyone yet.',
      'What this tier is really about is body size. For now I don’t tune the second species by hand: Red is Gold at 2.25 times the length, and biology’s quarter-power scaling sets the rest. Its sensing radii grow with its length; it swims 1.22 times as fast as Gold but covers fewer body lengths per second, and it turns at only 54% of Gold’s rate. So the difference shows up much more in how they turn than in how fast they go: Red swings through wide arcs where Gold turns on the spot.',
    ],
    watch:
      'Red swings through wide arcs while Gold turns tightly; each schools only with its own kind.',
    model: {
      // This tier is about scale: the formulas and their symbol tables stay
      // here for reference but are not shown on the page.
      hideFormulas: true,
      sections: [
        {
          title: 'Body size sets speed and turning',
          // Table of every species and the species drawn to scale.
          figure: 'scale',
          text: [
            'Each species has a body size b, its length relative to Gold, and starts from Gold’s base speeds. Size scales them by power laws. Mass grows as b³ and an animal’s characteristic times (a heartbeat, a breath, a turn) as mass to the 1/4, so times grow as b^(3/4). Turning is a rate, so it falls as b^(−3/4); speed is a length over a time, so it rises as b^(1/4). A floor keeps a very large fish from freezing.',
          ],
          formulas: [
            `\\sigma_v = \\max\\!\\left(${PHI_V},\\ ${B}^{-${ALPHA_V}}\\right),\\qquad v_{\\text{cruise}} = \\sigma_v\\,${U0},\\qquad v_{\\max} = \\sigma_v\\,${V0}`,
            `\\omega = ${OMEGA0}\\,\\max\\!\\left(${PHI_W},\\ ${B}^{-${ALPHA_W}}\\right)`,
          ],
          where: [
            { tex: B, name: 'body size', meaning: 'size relative to Gold, which is 1', value: ({ school }) => school.size },
            { tex: '\\sigma_v', name: 'speed scale', meaning: 'how much of its base speeds a fish of this size keeps', value: ({ config, school }) => sustainedSpeedScale(config, school) },
            { tex: PHI_V, name: 'speed floor', meaning: 'the smallest share of base speed any size keeps', value: ({ config }) => config.traits.minSustainedSpeedFactor },
            { tex: ALPHA_V, name: 'speed size exponent', meaning: 'speed goes as b to minus this; −1/4 here, so a longer fish is faster in absolute terms', value: ({ config }) => config.traits.sizeSpeedPenaltyExponent },
            { tex: U0, name: 'base cruise speed', meaning: 'the speed a fish drifts back up to before scaling', value: ({ school }) => school.cruiseSpeed },
            { tex: V0, name: 'base top speed', meaning: 'the top speed before scaling', value: ({ school }) => school.maxSpeed },
            { tex: 'v_{\\text{cruise}}', name: 'cruise speed', meaning: 'the scaled cruise speed', value: ({ config, school }) => school.cruiseSpeed * sustainedSpeedScale(config, school) },
            { tex: 'v_{\\max}', name: 'top speed', meaning: 'the scaled top speed; steering aims at it and speed never exceeds it', value: ({ config, school }) => effectiveMaxSpeed(config, school) },
            { tex: OMEGA0, name: 'base turn rate', meaning: 'the fastest turn before scaling, in radians per second', value: ({ school }) => school.turnSpeed },
            { tex: PHI_W, name: 'turning floor', meaning: 'the smallest share of base turn rate any size keeps', value: ({ config }) => config.traits.minTurnFactor },
            { tex: ALPHA_W, name: 'turning size exponent', meaning: 'turn rate goes as b to minus this; 3/4 here, from times growing as b^(3/4)', value: ({ config }) => config.traits.sizeTurnPenaltyExponent },
            { tex: '\\omega', name: 'turn rate', meaning: 'the scaled fastest turn', value: ({ config, school }) => effectiveTurnSpeed(config, school), unit: ' rad/s' },
          ],
          note: 'Steering aims at the same scaled top speed. When the cohesion radius is computed from target neighbors, size also sets body length, which sets its floor (three body lengths).',
        },
        {
          title: 'Provisional: species from one scaling law',
          list: [
            'For now no species is tuned by hand. Every species is Gold at another length: its separation, alignment and cohesion radii are Gold’s times b, its rule weights and field of view are Gold’s, and its speed and turning come from the two exponents above.',
            'Quarter-power scaling is an empirical regularity across living things, not a law about fish schools: metabolic rate grows as mass to the 3/4 (Kleiber’s law), lifespans and heartbeat periods as mass to the 1/4. West, Brown and Enquist explain it by the geometry of the networks that supply a body.',
            'Speed as b^(1/4) is derived here (a length over a time), not taken from measured swimming speeds, and radii growing with length is an assumption that a fish senses about as many body lengths whatever its size. Both may change once measured data is in.',
            'References: Geoffrey West, Scale: The Universal Laws of Growth, Innovation, Sustainability, and the Pace of Life in Organisms, Cities, Economies, and Companies (Penguin Press, 2017). G. B. West, J. H. Brown and B. J. Enquist, “A general model for the origin of allometric scaling laws in biology,” Science 276 (1997): 122–126. M. Kleiber, “Body size and metabolism,” Hilgardia 6 (1932): 315–353.',
          ],
        },
        {
          title: 'Where this differs from textbook boids',
          list: [
            'Boids have one kind of agent; here each species has its own size, speeds and turning, and the rules act within a species.',
            'Body size is the only trait that couples to motion; it does not make fish more or less social.',
          ],
        },
      ],
    },
  },
  3: {
    added: 'Larger fish hunt smaller ones; prey do not react yet.',
    why: [
      'Once there are two species, the next question is obvious: what if one eats the other? I didn’t want to hard-code who is the predator and who is the prey, so the ratio of their body sizes decides.',
      'Hunting works on two radii. From far away, a hunter only drifts toward where the prey are. Only when it gets close does it lock onto one single fish. It picks the nearest one; if two are about equally near, it takes the one more in its path. If it chases for a while without closing in, it gives up and looks for another, because a hunter chasing a fish it can never catch looks broken.',
      'An older version had one capture quota shared by the whole predator school, so whether a fish could eat depended on how many of its kind existed, even on the other side of the tank. Taking that out made the motion look noticeably more organic.',
      'The prey don’t react yet. That’s the next tier.',
      'Capture is plain contact: any prey that touches a hunter’s mouth is eaten, whether it is the locked target or not. That is how it looks, and how it works in real fish. An earlier version let a hunter eat only the fish it was locked on to, so it could plough through a school and catch nothing it brushed past. What I didn’t do is check the whole path between frames: prey would have no room to escape.',
    ],
    watch:
      'A hunter picking a target, giving up when it is not closing, and switching to a nearer fish.',
    model: {
      sections: [
        {
          title: 'Who hunts whom',
          // The size-ratio strip: where each pair of schools falls.
          figure: 'sizeRatio',
          text: [
            'Only body size decides. A fish hunts another species when it is between a lower and an upper multiple of that species’ size: the lower one is set here, the upper one at tier 5. A hunt that has started gets a little extra room at both edges, so it does not switch on and off when two sizes sit right at an edge.',
          ],
        },
        {
          title: 'Two radii',
          // The hunter figure: sense, lock and lunge at one instant.
          figure: 'hunt',
          text: [
            'Each species sets both radii itself, and a hunting field of view: prey outside that forward cone is neither sensed nor locked on to. It is 360° here, so a hunter sees all round. Out to the sensing radius, a hunter with no target steers toward the plain center of the prey it senses. Within the lock radius it picks one fish.',
          ],
          formulas: [
            `\\mathbf{F}^{\\text{scan}}_i = ${WP}\\,\\operatorname{steer}(\\bar{\\mathbf{x}}_{\\text{prey}} - \\mathbf{x}_i),\\qquad \\text{over prey with } d < ${RSENSE}`,
            `\\text{target} = \\text{nearest prey with } d < ${RLOCK}`,
          ],
          where: [
            { tex: RSENSE, name: 'sensing radius', meaning: 'how far a hunter senses prey, set for each species (here the hunter’s)', value: ({ config }) => hunter(config).huntSenseRadius },
            { tex: RLOCK, name: 'lock radius', meaning: 'how close prey must be to become the target', value: ({ config }) => hunter(config).lockRadius },
            { tex: '\\bar{\\mathbf{x}}_{\\text{prey}}', name: 'prey center', meaning: 'plain average position of the prey within the sensing radius' },
            { tex: 'd', name: 'distance', meaning: 'distance from the hunter to a prey fish' },
          ],
        },
        {
          title: 'Choosing and giving up',
          text: [
            'The nearest fish inside the lock radius becomes the target; of two about equally near, the one more in front of the hunter wins. A locked hunter switches only to a fish that is clearly nearer. If it stops gaining on its target for a while, it gives up and leaves that fish alone until the fish is out of the lock radius.',
          ],
        },
        {
          title: 'The lunge',
          // The same hunter figure as under "Two radii", placed again next to the
          // lunge formula: the dashed fish is the lead point, the two arrows are
          // the two terms.
          figure: 'hunt',
          text: [
            'A locked hunter steers at its target and lunges: an extra force aims at where the target will be a moment ahead.',
            'Hunting outweighs schooling. The pursuit and lunge weights are several times the boids weights, so when there is prey in reach, eating comes before keeping up with the school. Once locked on, a hunter is also pulled less toward its schoolmates and can steer harder.',
          ],
          formulas: [
            `\\begin{aligned}\\mathbf{F}^{\\text{hunt}}_i ={} & ${WP}\\,\\operatorname{steer}(\\mathbf{x}_t - \\mathbf{x}_i) \\\\ & + ${WB}\\,\\operatorname{steer}(\\tilde{\\mathbf{x}}_t - \\mathbf{x}_i)\\end{aligned},\\qquad \\tilde{\\mathbf{x}}_t = \\mathbf{x}_t + \\mathbf{v}_t \\min\\!\\left(${TLEAD}, \\tfrac{d}{v_{\\max}}\\right)`,
          ],
          where: [
            { tex: '\\mathbf{x}_t,\\ \\mathbf{v}_t', name: 'target', meaning: 'position and velocity of the locked prey' },
            { tex: '\\tilde{\\mathbf{x}}_t', name: 'lead point', meaning: 'where the target will be a moment ahead' },
            { tex: 'd', name: 'distance', meaning: 'distance from the hunter to its target' },
            { tex: WP, name: 'pursuit weight', meaning: 'how strongly a hunter steers at where its prey is', value: ({ config }) => config.relations.pursuitWeight },
            { tex: WB, name: 'lunge weight', meaning: 'how strongly the hunter steers at where the target is heading', value: ({ config }) => config.relations.burstWeight },
            { tex: TLEAD, name: 'lead time', meaning: 'the longest look ahead along the target’s motion', value: ({ config }) => config.locomotion.interceptLookAhead, unit: ' s' },
            { tex: 'v_{\\max}', name: 'top speed', meaning: 'the hunter’s own top speed, after size scaling; the speed its steering aims at', value: ({ config }) => Number(effectiveMaxSpeed(config, config.schools.reduce((a, b) => (b.size > a.size ? b : a))).toFixed(3)) },
          ],
        },
        {
          title: 'Capture',
          text: [
            'Any prey that comes within reach of the hunter’s mouth is eaten and removed, whether or not it is the locked target: the lock decides where to swim, not what the mouth can take. Reach grows with the body lengths of both fish. Prey too small to be worth a chase are also eaten if they drift into the mouth.',
          ],
          note: 'The numbers behind these rules were tuned by eye in this tank. None comes from measurements of real fish.',
        },
        {
          title: 'Where this differs from textbook boids',
          list: [
            'Predator and prey roles are not assigned; they follow from the size ratio and can change when sizes change.',
            'The lunge aims a short time ahead of the target, not at where it is.',
            'A hunter never coordinates with others of its school; any group hunting is emergent.',
          ],
        },
      ],
    },
  },
  4: {
    added:
      'Prey flee hunters they sense, and panic spreads from fish to fish as a wave that weakens with every hop.',
    why: [
      'Panic was actually the first idea I had, before hunting. I designed the two to mirror each other: a hunter drifts toward prey from far away and locks on up close; a fish notices a hunter from far away and panics fully up close.',
      'Distance alone could say how scared one fish is. It can’t explain the two things I find most beautiful: fish that never saw the predator fleeing because their neighbors flee, and a school staying jumpy after the threat has gone.',
      'My first version passed an alarm pulse from fish to fish, and panic then turned the other rules up and down: weaker cohesion, faster turning, a little more separation. Each of those was there to produce a picture I already had in mind, and together they felt contrived. A good mechanism shouldn’t need that many knobs. So I went back to what I wanted at the start: a scared fish bursts away from its neighbors, and the others run with it. Real schools do both: they flash apart when an attack is close, and an escape wave passes through them from the few fish that saw it first.',
      'Now each fish has one panic value. A fish that senses the hunter gets it directly. A scared fish passes it on to the neighbors that can see it, minus the distance between them, so every hop spends from the same budget and the wave dies out on its own. A fish keeps the strongest panic it receives, not the sum, so a few mildly nervous neighbors can’t add up to a scare.',
      'Panic does only three things. Separation grows steeply with it, so the most scared fish burst apart. A fish turns to the heading of neighbors more scared than itself; the heading, not the position, because the scared fish is often between it and the hunter. And only a fish that senses the hunter itself flees from it.',
      'For how panic rises I used a filter from my signal processing course, a triangular window. Panic rises in an S-curve, so each hop takes a moment and the wave can be seen travelling. It falls slowly, and that is what keeps a school jumpy after the hunter has gone.',
      'Panic travels along what fish can see, through its own forward cone. My guess is that when information has to travel fish by fish, instead of reaching everyone at once, small whirls inside the school can survive. Separation keeps its own, wider cone of 270°, as in Reynolds’ boids: a fish does not push away from one straight behind it, but that one sees it ahead and keeps its distance, so nobody gets rear-ended.',
      'Adding panic is when the whole school suddenly started to look alive.',
    ],
    watch: 'A startle crossing a school from the side nearest the predator.',
    model: {
      sections: [
        {
          title: 'What the forward cone gates',
          text: [
            'Panic passes only to a fish that sees the sender, through each species’ own panic field of view (200° here, separate from the three rules’ cones). Sensing a hunter directly works in every direction.',
          ],
        },
        {
          title: 'Sensing a hunter',
          text: [
            'A fish senses any fish that hunts its species within its threat radius, in every direction. Threat grows linearly from zero at the edge to one at contact, and only the nearest hunter counts. A scared fish notices a hunter a little sooner: its threat radius grows with its panic.',
            'The panic a hunter causes is that threat times a gain, capped at one. With a gain of 2, a hunter within half the threat radius means full panic.',
          ],
          formulas: [
            `T_i = \\max_{\\text{hunters}} \\left(1 - \\frac{d}{${RTHREAT}\\,(1 + ${SBOOST}\\,p_i)}\\right),\\qquad P_i = \\min\\!\\left(1,\\ ${GAIN}\\,T_i\\right)`,
          ],
          where: [
            { tex: RTHREAT, name: 'threat radius', meaning: 'how far a calm fish senses a hunter, set for each species', value: ({ derived }) => derived.threatRadius },
            { tex: SBOOST, name: 'sensing boost', meaning: 'how much farther a fully scared fish senses a hunter', value: ({ config }) => config.relations.panicSensingBoost },
            { tex: GAIN, name: 'direct gain', meaning: 'how strongly a hunter it senses scares a fish', value: ({ config }) => config.relations.panicDirectGain },
            { tex: 'T_i', name: 'threat', meaning: 'how close the nearest hunter is, 0 at the edge and 1 at contact' },
            { tex: 'P_i', name: 'direct panic', meaning: 'the panic a hunter causes by itself' },
            { tex: 'p_i', name: 'panic', meaning: 'the fish’s panic, 0 to 1' },
            { tex: 'd', name: 'distance', meaning: 'distance to a hunter' },
          ],
        },
        {
          title: 'Panic spreads',
          // The panic wave figure: drag the hunter, watch who panics and from whom.
          figure: 'wave',
          text: [
            'A scared fish passes its panic to the neighbors that can see it, out to a distance that grows with how scared it is. A neighbor gets the sender’s panic minus its distance over the panic reach, always less than the sender has.',
            'So every hop spends from the same budget: the panic of a fully scared fish can travel the panic reach in all, however many fish it passes through. A fish keeps the strongest panic it receives, not the sum, so several mildly scared neighbors do not add up to a scare, and a scare cannot echo back and grow.',
          ],
          formulas: [
            `S_i = \\max_{j \\text{ seen},\\ d_{ij} < ${RP}\\,p_j} \\left(p_j - \\frac{d_{ij}}{${RP}}\\right)`,
          ],
          where: [
            { tex: 'S_i', name: 'passed-on panic', meaning: 'the strongest panic fish i receives from neighbors it can see' },
            { tex: 'p_j', name: 'sender panic', meaning: 'the panic of neighbor j' },
            { tex: RP, name: 'panic reach', meaning: 'how far a fully scared fish passes panic on, and how far the wave can travel from it, set for each species', value: ({ derived }) => derived.panicReach },
            { tex: 'd_{ij}', name: 'distance', meaning: 'distance between the two fish' },
          ],
        },
        {
          title: 'Rising and fading',
          // The filter drawn as in a signals lab: its weights, then its step response.
          figure: 'riseFilter',
          text: [
            'A fish’s panic follows the larger of the two, but not at once. It rises through a triangular filter as long as the rise time: an S-curve that reaches its input after exactly that long. That delay at every hop is what lets the wave be seen moving.',
            'Panic falls no faster than a slow exponential, so a school stays jumpy after the hunter has gone. A filter on its own would fall as fast as it rises.',
          ],
          formulas: [
            `u_i = \\max(P_i,\\ S_i),\\qquad p_i(t) = \\max\\!\\Big(\\textstyle\\sum_k h_k\\,u_i(t - k\\,\\Delta t),\\ \\ p_i(t - \\Delta t)\\,e^{-\\Delta t/${TFADE}}\\Big)`,
          ],
          where: [
            { tex: 'h_k', name: 'filter', meaning: 'triangular weights over the rise time that sum to one; seven steps give 1 2 3 4 3 2 1 over 16' },
            { tex: TRISE, name: 'rise time', meaning: 'how long panic takes to reach what it is given', value: ({ config }) => config.relations.panicRiseTime, unit: ' s' },
            { tex: TFADE, name: 'fade time', meaning: 'how slowly panic falls', value: ({ config }) => config.relations.panicFadeTime, unit: ' s' },
            { tex: '\\Delta t', name: 'step', meaning: 'one simulation step' },
          ],
        },
        {
          title: 'What panic does',
          // One fish at one instant, its panic on a slider: the three forces and their sum.
          figure: 'panicForces',
          text: [
            'Panic changes three things and nothing else.',
            'Separation grows with panic, steeply, so the most scared fish burst apart and fish farther out spread only a little.',
            'A fish turns to the heading of neighbors more scared than itself, the more so the bigger the difference. Heading, not position: a scared neighbor is often between the fish and the hunter.',
            'Only a fish that senses a hunter itself flees from it: away from where the hunter is about to be, plus a little sideways, harder the closer the hunter. The rest run the way the scared ones run.',
          ],
          formulas: [
            `\\mathrm{w}_s \\times \\left(1 + ${KSEP}\\,p_i^{${NSEP}}\\right)`,
            `\\mathbf{F}^{\\text{follow}}_i = ${WF}\\,\\max_j (p_j - p_i)\\ \\operatorname{steer}\\!\\Big(\\sum_{p_j > p_i} (p_j - p_i)\\,\\hat{\\mathbf{v}}_j\\Big),\\qquad \\mathbf{F}^{\\text{flee}}_i = ${WE}\\,T_i\\,\\operatorname{steer}(\\text{away})`,
          ],
          where: [
            { tex: KSEP, name: 'separation boost', meaning: 'how many times stronger separation gets at full panic', value: ({ config }) => config.relations.panicSeparationBoost },
            { tex: NSEP, name: 'separation power', meaning: 'how steeply that boost falls with less panic', value: ({ config }) => config.relations.panicSeparationPower },
            { tex: WF, name: 'follow weight', meaning: 'how strongly a fish turns to more scared neighbors’ heading', value: ({ config }) => config.relations.panicFollowWeight },
            { tex: '\\hat{\\mathbf{v}}_j', name: 'neighbor heading', meaning: 'the direction neighbor j is swimming' },
            { tex: WE, name: 'flee weight', meaning: 'how strongly a fish flees a hunter it senses', value: ({ config }) => config.relations.evadeWeight },
          ],
          note: 'The numbers behind these rules were tuned by eye in this tank. None comes from measurements of real fish.',
        },
        {
          title: 'Where this differs from textbook boids',
          list: [
            'What spreads is one panic value that weakens with every hop, so a scare passes through part of a school and fades instead of echoing in it.',
            'Panic does not touch cohesion, alignment or how fast a fish turns.',
            'Threat is sensed in every direction; only panic passed between fish travels through the cone.',
          ],
        },
      ],
    },
  },
  5: {
    added:
      'Energy and plankton: fish must eat or starve; a middle species, Blue, joins.',
    why: [
      'Without energy, nothing has a reason to hunt. But once hunters have to eat, the smallest fish would simply be eaten out, so I added plankton: the small fish need something to live on.',
      'Plankton grows in actual places in the water. Where fish graze, it runs out and slowly grows back. It used to be a single number for the whole tank with dots drawn on top; the picture was showing food that existed nowhere in the model, so I made it real.',
      'Swimming costs energy, and swimming fast costs much more. I got one thing backwards at first. Kleiber’s law says energy use per kilogram falls as animals get bigger, but total energy use still rises: a whale eats more than a minnow. Fixing that, and giving bigger fish bigger energy stores, is what finally let the large fish survive.',
      'A middle species, Blue, joins here, so there is a real food chain.',
      'Energy is shared, a little. When a fish eats, it keeps half. Three tenths go to fish of its own species near it, within a fixed radius, and one fifth goes to its whole school. I wanted it to be a bit more balanced: the nearby share means a pod eats well together or starves together, and the school-wide share is a small floor so one unlucky fish doesn’t starve while the rest are fed. Nothing crosses species, because that would pass what prey eat on to their predators.',
      'Who hunts whom is decided by body size, but only inside a window. A fish hunts another only if it is at least 1.35 times bigger and at most 2.5 times bigger. Beyond that, the prey is too small to be worth chasing, the way a whale doesn’t chase a single krill. With three species, this window shapes the whole food web. Gold is size 1, Blue 1.5, Red 2.25. With the upper edge at 2.5, Red eats both Blue and Gold, and Blue eats Gold. Pull the upper edge below 2.25 and Red stops treating Gold as food: the web turns into a straight line, Gold → Blue → Red, and Red can only eat Blue.',
    ],
    watch:
      'A hungry Red too weak to sprint catches less, grows hungrier, and starves.',
    model: {
      sections: [
        {
          title: 'Energy store',
          text: [
            'Each fish carries energy E, in abstract units. The store grows faster than body size, so a large fish can go longer without food. Fish start at about 82% full, give or take a quarter, and die when E reaches zero.',
          ],
          formulas: [`E_{\\max} = ${E1}\\,${B}^{${ALPHA_E}}`],
          where: [
            { tex: 'E', name: 'energy', meaning: 'what a fish has left; it dies at zero' },
            { tex: 'E_{\\max}', name: 'energy store', meaning: 'the most a fish of this size can hold', value: ({ config, school }) => energyCapacityFor(config, school) },
            { tex: B, name: 'body size', meaning: 'size relative to Gold', value: ({ school }) => school.size },
            { tex: E1, name: 'store at size 1', meaning: 'the most a size-1 fish can hold', value: ({ config }) => config.ecology.energyCapacity },
            { tex: ALPHA_E, name: 'store exponent', meaning: 'how fast the store grows with size; above 1, bigger fish last longer', value: ({ config }) => config.ecology.capacitySizeExponent },
          ],
        },
        {
          title: 'The cost of living',
          text: [
            'Every fish burns energy all the time, more when it sprints after prey. Both costs rise with a power of size, 0.75 by default (Kleiber): a big fish burns more in total, less per unit of body. A fish may only sprint while it holds at least a third of its store.',
          ],
          formulas: [
            `\\frac{dE}{dt} = -\\,${MULT}\\,${B}^{${ALPHA_MU}}\\left(${MU0} + ${MUB}\\,[\\text{sprinting}]\\right) + \\text{income}`,
          ],
          where: [
            { tex: MU0, name: 'resting cost', meaning: 'energy per second a size-1 fish burns just by living', value: ({ config }) => config.ecology.basalRate, unit: '/s' },
            { tex: MUB, name: 'sprint cost', meaning: 'extra energy per second while sprinting', value: ({ config }) => config.ecology.burstMetabolicRate, unit: '/s' },
            { tex: MULT, name: 'metabolism multiplier', meaning: 'this species’ own scaling of both costs', value: ({ school }) => school.metabolismMultiplier },
            { tex: B, name: 'body size', meaning: 'size relative to Gold', value: ({ school }) => school.size },
            { tex: ALPHA_MU, name: 'cost exponent', meaning: 'Kleiber scaling: below 1, costs grow with size but slower than size', value: ({ config }) => config.ecology.basalSizeExponent },
            { tex: '[\\text{sprinting}]', name: 'sprinting', meaning: '1 while lunging at prey, 0 otherwise' },
            { tex: 'c_{\\text{rest}}', name: 'burn at rest', meaning: 'what a fish of the edited school burns per second without sprinting', value: ({ config, school }) => metabolicRate(config, school, false), unit: '/s' },
            { tex: 't_{\\text{starve}}', name: 'time to starve', meaning: 'how long a full fish of the edited school lasts at rest', value: ({ config, school }) => energyCapacityFor(config, school) / metabolicRate(config, school, false), unit: ' s' },
          ],
        },
        {
          title: 'Plankton',
          text: [
            'Plankton lives in particles scattered in clumps through the tank. Each holds three bites; an emptied particle comes back whole after t_regrow seconds. A fish that is not chasing prey and is below 80% full tries to graze several times a second, more often if it is big, and takes a few whole bites from what is within reach: fewer where the plankton is thin, but at least one. A fish below half full also steers toward plankton it can sense; while chasing prey that pull is weakened like its pull toward its school.',
          ],
          formulas: [
            `\\text{attempts per second} = 4\\,${GRAZE}\\,${B}^{0.45},\\qquad n = \\max\\!\\left(1,\\ \\operatorname{round}\\,\\min\\!\\left(S,\\ \\frac{4\\,S}{S + 1.57}\\right)\\right)`,
            `\\text{gain} = ${EP}\\,\\frac{n}{4}`,
          ],
          where: [
            { tex: GRAZE, name: 'grazing rate', meaning: 'how often this species tries to graze', value: ({ school }) => school.grazeRate },
            { tex: 'S', name: 'bites in reach', meaning: 'plankton bites within 0.3 of the fish' },
            { tex: 'n', name: 'bites taken', meaning: 'whole bites taken in one attempt, at most 4' },
            { tex: '1.57', name: 'half-saturation', meaning: 'bites in reach at which a fish gets half its full helping' },
            { tex: EP, name: 'bite energy', meaning: 'energy of a full helping of 4 bites', value: ({ config }) => config.ecology.planktonEnergy },
            { tex: TREGROW, name: 'regrow time', meaning: 'seconds before an emptied particle is whole again', value: ({ config }) => config.plankton.regrowSeconds, unit: ' s' },
          ],
        },
        {
          title: 'Sharing a meal',
          text: [
            'The eater keeps most of a plankton meal. A share is split on the spot among fish of its own species within 0.25, and another goes to a pool that is divided among all living fish of the school on the next step. A caught prey is worth energy in proportion to its size and is split the same way.',
          ],
          formulas: [
            `\\text{eater: } 1 - ${SNEAR} - ${SSCHOOL},\\qquad \\text{nearby, same species: } ${SNEAR},\\qquad \\text{school pool: } ${SSCHOOL}`,
            `\\text{capture gain} = ${KAPPA}\\,b_{\\text{prey}}`,
          ],
          where: [
            { tex: SNEAR, name: 'nearby share', meaning: 'split on the spot among same-species fish within 0.25', value: ({ config }) => config.ecology.energyShareLocal },
            { tex: SSCHOOL, name: 'school share', meaning: 'put in a pool divided among the whole school', value: ({ config }) => config.ecology.energyShareSchool },
            { tex: KAPPA, name: 'catch energy', meaning: 'energy per unit of prey body size', value: ({ config }) => config.ecology.captureEnergyPerSize },
            { tex: 'b_{\\text{prey}}', name: 'prey size', meaning: 'body size of the fish caught' },
          ],
        },
        {
          title: 'The food web',
          text: [
            'The size window from tier 3 now has an adjustable upper edge. With three sizes it decides whether the largest fish also eats the smallest (a web) or only the middle one (a chain).',
          ],
          formulas: [
            `\\text{hunts if } ${KREL} \\le \\frac{b_{\\text{hunter}}}{b_{\\text{prey}}} \\le ${KMAX}`,
          ],
          where: [
            { tex: KMAX, name: 'upper edge', meaning: 'the largest size ratio still worth chasing', value: ({ config }) => config.relations.KMax },
            { tex: KREL, name: 'hunting threshold', meaning: 'the smallest size ratio that makes a hunter, from tier 3', value: ({ config }) => config.relations.k },
          ],
        },
        {
          title: 'Where this differs from textbook boids',
          list: [
            'Boids have no internal state; here every fish carries energy, and hunger decides whether it grazes, steers toward food, or may sprint.',
            'Plankton is spatial and depletable, so where a school swims decides whether it eats.',
            'Fish do not reproduce: a school that loses members does not recover them.',
          ],
        },
      ],
    },
  },
  6: {
    added: 'The finer mechanisms, each with its own switch.',
    why: [
      'The last tier is the small things I tuned so it feels more like biology. Each one has its own switch, so you can turn it off and see what it was doing.',
      'Tipping point. When fear passes a threshold, a school stops turning together and breaks apart, each fish for itself. I used a switch instead of a smooth blend, because I wanted the feeling of something giving way.',
      'Copying heading. Scared fish copy which way their neighbors are going, not where they are. Pulling scared fish toward each other would make them clump, the opposite of a school bursting outward.',
      'Adrenaline. A starving fish gets something like an adrenaline rush: its sprint becomes faster and cheaper. But the cost doesn’t vanish; part of it is paid back over the next seconds. Right after the lunge it seems fine; the bill arrives later, when the fish is already weaker.',
      'Beyond those, a lot of what’s here is small numbers I adjusted by watching.',
      'This is also where I hit a wall. The parameters affect each other in non-linear ways, and tuning them by hand gets very hard. Craig Reynolds describes the same problem in EvoFlock, where he evolves the parameters instead of tuning them by hand.',
    ],
    watch:
      'A starving Red sprinting on borrowed energy, and schools breaking apart under heavy panic.',
    model: {
      sections: [
        // Copying heading and the tipping point belong to the pulse panic
        // model. Hidden (not rendered) while the panic wave runs, until they
        // are rewritten or removed.
        {
          title: 'Copying heading',
          hidden: true,
          text: [
            'A fish whose panic has passed the signal threshold broadcasts its heading to the neighbors that can see it, within a signal radius. Close and very scared senders count far more. A receiver steers along the combined heading, as strongly as its most urgent sender. A scared fish also listens harder to ordinary alignment when its neighbors are scared too. None of this pulls fish together.',
          ],
          formulas: [
            `q_j = \\left(1 - \\frac{d_{ij}}{${RSIG}}\\right) p_j \\left(1 + ${BSRC}\\,p_j^{2}\\right) \\quad (p_j \\ge \\eta)`,
            `\\mathbf{F}^{\\text{copy}}_i = ${WEM}\\,\\max_j\\!\\left[\\left(1 - \\frac{d_{ij}}{${RSIG}}\\right) p_j\\right] \\operatorname{steer}\\!\\Big(\\sum_j q_j\\,\\hat{\\mathbf{v}}_j\\Big)`,
            `\\mathrm{w}_a \\times \\min\\!\\left(1 + ${BRCV}\\,\\bar{p}_{\\text{nbr}}\\,p_i,\\ ${RCVMAX}\\right)`,
          ],
          where: [
            { tex: RSIG, name: 'signal radius', meaning: 'how far a heading is broadcast, set for each species', value: ({ derived }) => derived.signalRadius },
            { tex: 'q_j', name: 'sender weight', meaning: 'how much sender j counts: closer and more scared counts more' },
            { tex: 'p_j,\\ p_i', name: 'panic', meaning: 'panic of the sender and of the receiver' },
            { tex: BSRC, name: 'sender boost', meaning: 'how much extra a very scared sender counts', value: ({ config }) => config.relations.alignmentSourceBoost },
            { tex: ETA, name: 'signal threshold', meaning: 'the panic a sender needs to broadcast its heading', value: ({ config }) => config.relations.signalThreshold },
            { tex: WEM, name: 'copy weight', meaning: 'how strongly a receiver steers along the broadcast heading', value: ({ config }) => config.relations.emergencyAlignmentWeight },
            { tex: '\\hat{\\mathbf{v}}_j', name: 'sender heading', meaning: 'the direction sender j is swimming' },
            { tex: BRCV, name: 'listening boost', meaning: 'how much more a scared fish follows scared neighbors', value: ({ config }) => config.relations.alignmentReceiverBoost },
            { tex: '\\bar{p}_{\\text{nbr}}', name: 'neighbor panic', meaning: 'the highest panic among neighbors the fish can see' },
            { tex: RCVMAX, name: 'listening cap', meaning: 'the most ordinary alignment can be multiplied', value: ({ config }) => config.relations.alignmentReceiverMax },
          ],
        },
        {
          title: 'Tipping point',
          hidden: true,
          text: [
            'Each fish has a latch. It trips when the fish’s panic reaches p_in and resets only when panic falls to p_out. While tripped, the fish ignores cohesion and heading copying: it flees on its own. Everything else stays as it was.',
          ],
          formulas: [
            `\\text{scatter on when } p_i \\ge ${PIN},\\qquad \\text{off when } p_i \\le ${POUT}`,
            `\\text{while scattered: } \\mathrm{w}_c = 0,\\quad \\mathbf{F}^{\\text{copy}}_i = 0`,
          ],
          where: [
            { tex: 'p_i', name: 'panic', meaning: 'the fish’s own panic, from tier 4' },
            { tex: PIN, name: 'scatter threshold', meaning: 'panic at which the fish breaks away', value: ({ config }) => config.relations.panicScatterEnter },
            { tex: POUT, name: 'rejoin threshold', meaning: 'panic it must fall to before it rejoins', value: ({ config }) => config.relations.panicScatterExit },
          ],
        },
        {
          title: 'Adrenaline',
          text: [
            'When a fish’s energy drops below a fraction q_in of its store, it becomes desperate for t_d seconds: it may sprint whatever its energy, sprints faster and pursues harder. Afterwards it is exhausted, slower in everything, until it has eaten back up to q_out of its store. Only then can it become desperate again.',
          ],
          formulas: [
            `\\text{desperate for } ${TDESP} \\text{ s once } E < ${QIN}\\,E_{\\max}`,
            `\\text{sprint speed} \\times ${BDESP},\\qquad \\mathrm{w}_p \\times ${PDESP},\\qquad \\text{then all speeds} \\times ${EXH} \\text{ until } E \\ge ${QOUT}\\,E_{\\max}`,
          ],
          where: [
            { tex: 'E,\\ E_{\\max}', name: 'energy and store', meaning: 'from tier 5' },
            { tex: QIN, name: 'desperation line', meaning: 'share of the store below which a fish becomes desperate', value: ({ config }) => config.ecology.desperationEnterRatio },
            { tex: TDESP, name: 'desperate time', meaning: 'how long desperation lasts', value: ({ config }) => config.ecology.desperationSeconds, unit: ' s' },
            { tex: BDESP, name: 'sprint boost', meaning: 'sprint speed multiplier while desperate', value: ({ config }) => config.ecology.desperationSpeedBoost },
            { tex: PDESP, name: 'pursuit boost', meaning: 'pursuit weight multiplier while desperate', value: ({ config }) => config.ecology.desperationPursuitBoost },
            { tex: EXH, name: 'exhausted speed', meaning: 'speed multiplier after desperation, until the fish recovers', value: ({ config }) => config.ecology.desperationExhaustedSpeed },
            { tex: QOUT, name: 'recovery line', meaning: 'share of the store a fish must eat back to before it can be desperate again', value: ({ config }) => config.ecology.desperationRecoverRatio },
          ],
        },
        {
          title: 'The debt',
          text: [
            'While desperate, a fish pays only part of each sprint at once; the rest becomes debt. Resting costs are always paid in full. Debt is paid off at a steady rate on top of normal costs, so it is gone t_settle seconds after the last sprint that added to it. Eating does not clear it.',
          ],
          formulas: [
            `D \\mathrel{+}= (1 - ${CNOW})\\,c_{\\text{sprint}}\\,\\Delta t \\text{ while desperate},\\qquad \\text{repay } \\frac{D_{\\text{last}}}{${TSETTLE}} \\text{ per second}`,
            `\\frac{dE}{dt} = -\\,c_{\\text{rest}} - ${CNOW}\\,c_{\\text{sprint}} - \\text{repayment} + \\text{income}`,
          ],
          where: [
            { tex: 'D', name: 'debt', meaning: 'energy still owed' },
            { tex: CNOW, name: 'paid-now share', meaning: 'share of each sprint paid at once while desperate; 1 otherwise', value: ({ config }) => config.ecology.desperationCostShare },
            { tex: 'c_{\\text{sprint}},\\ c_{\\text{rest}}', name: 'costs', meaning: 'the sprint and resting costs from tier 5' },
            { tex: TSETTLE, name: 'repayment time', meaning: 'seconds over which a debt is repaid after the latest sprint', value: ({ config }) => config.ecology.debtSettleSeconds, unit: ' s' },
            { tex: 'D_{\\text{last}}', name: 'debt to repay', meaning: 'the debt right after the latest sprint added to it' },
          ],
        },
        {
          title: 'Switches',
          // The copying-heading and tipping-point switches left the list with
          // their sections (hidden while the panic wave runs).
          list: [
            'Adrenaline off: a fish below a third of its store can no longer sprint, as in tier 5.',
            'Debt off: a desperate fish pays all its costs at once.',
          ],
        },
        {
          title: 'Also open at this tier',
          list: [
            'The smallest neighbor radius, and how separation and cohesion fall off with distance.',
            'How strongly species push each other apart, the force cap, the pitch limit and the wander.',
            'The finer panic settings from tier 4: how far sideways a fish flees, and how far ahead it aims away from the hunter.',
            'The finer energy settings from tier 5: store size and its scaling, grazing thresholds and reach, and plankton particle settings.',
          ],
        },
      ],
    },
  },
  // After the tiers: where this is going.
  7: {
    summary: 'What I plan to add next.',
    sections: [
      {
        heading: 'Not finished',
        paragraphs: [
          'flocks is a work in progress, and I will keep updating it slowly. These are the next things I want to add.',
        ],
        list: [
          'The tank itself: obstacles inside it and larger, differently shaped environments, so schools have to split around things and find each other again.',
          'More of the ecosystem, with more ways for species to depend on each other.',
          'Mapping by swerving, from Echo Cartography, a past project of mine (the next page). A fish that swerves around something has in effect measured how far away it is; many swerves add up to a map of places no camera has seen. Once the tank has things in it to find, I want to bring that into flocks.',
        ],
      },
      {
        heading: 'Get in touch',
        paragraphs: [
          'If you have questions or ideas, write to me at billyashlet@outlook.com. More of my work is at billyashlet.com.',
        ],
      },
    ],
  },
};
