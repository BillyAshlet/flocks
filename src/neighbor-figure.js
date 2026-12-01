/**
 * The figure under tier 1's three rules: one fish seen from above and a few
 * neighbors the reader can drag, with one layer per rule that the reader
 * switches on and off above it.
 *
 * The first version drew all three rules at once: three circles, two sets of
 * lines and three arrows on top of each other read as a tangle, and nothing
 * said why the alignment or cohesion arrow pointed where it did. Each layer
 * now draws only its own circle, what its rule reads from the neighbors
 * (their headings, or the cohesion center), and its arrow.
 *
 * It draws what the code does, not what the formulas suggest at first sight.
 * steer() keeps only each rule's direction, so an arrow here points where its
 * rule points and is as long as its weight, whatever the neighbors do. The
 * falloffs (1/d for separation, q_j for cohesion) only decide how much each
 * neighbor counts against the others: that share is the width of the faint
 * line from the fish to that neighbor. Dragging a neighbor closer turns an
 * arrow without making it longer.
 *
 * The arrows are the direction a rule asks for times its weight, not the
 * force steer() returns (which also subtracts the current velocity).
 */
import { MECHANISMS } from './mechanisms.js';
import { zoomRangeWindow } from './experiment-debug.js';
import { effectiveMaxSpeed, sustainedSpeedScale } from './experiment-model.js';

const SVG = 'http://www.w3.org/2000/svg';
const SIZE = 300;
const CENTER = SIZE / 2;
// The view is framed on the largest circle among the layers that are on,
// when a layer is switched; separation's circle is a fifth of cohesion's and
// was lost in the middle of a frame sized for cohesion. Between switches the
// scale holds, as in the turn figure: a slider that widens a radius has to
// make its circle grow, even past the edge.
// Between layer switches the base scale holds so widening a radius grows its
// circle inside the frame; once the largest active circle reaches MAX_FILL of
// the frame, the camera zooms out instead, shrinking fish spacing inward so
// the circle stays visible and never spills over surrounding controls.
const FRAME_FILL = 0.82;
const MAX_FILL = 0.88;
const WEIGHT_TO_PX = 66;
// The arrows, and every corner of their head-to-tail sum, stay inside this
// distance from the center: larger weights shrink all arrows by one factor.
const MAX_ARROW = CENTER - 14;
const FISH_LENGTH = 23;
const FOCAL_LENGTH = 26;
const RING_RADIUS = 14.5;
const HANDLE_RADIUS = 17;
const HEADING_ARROW_LEN = 22;
const RESULTANT_COLOR = '#161412';
// Where the neighbors sit, in world units around the fish. Each sways a
// little around its spot; dropping a dragged fish moves the spot.
const START = [
  [0.1, 0.05],
  [-0.04, -0.12],
  [-0.11, 0.07],
  [0.24, -0.15],
  [-0.2, 0.22],
  [0.43, 0.2],
  [-0.38, -0.36],
  [0.7, -0.5],
];
// A first version let them wander freely; within a minute they had all
// drifted out of the circles and the arrows had nothing to show. The sway
// is in screen pixels, so it looks the same at every framing.
//
// The sway is only drawn. The rules read each fish's resting spot and
// heading: when they read the swaying ones, three neighbors spread evenly
// around the fish nearly cancel, and the separation arrow swung back and
// forth on every few pixels of sway.
const SWAY_PX = 4;
const SWAY_TURN = 0.08;
const EPSILON = 1e-9;

const RULES = ['separation', 'alignment', 'cohesion'];
const RULE_PATHS = {
  separation: ['schools.*.separationRadius', 'schools.*.separationWeight'],
  alignment: ['schools.*.alignmentRadius', 'schools.*.alignmentWeight'],
  cohesion: ['schools.*.cohesionRadius', 'schools.*.cohesionWeight'],
};
for (const rule of RULES) RULE_PATHS[rule].push(`schools.*.${rule}Fov`);
const LABELS = {
  separation: 'Separation',
  alignment: 'Alignment',
  cohesion: 'Cohesion',
};
const SHORT_LABELS = { separation: 'Sep', alignment: 'Ali', cohesion: 'Coh' };
// Same bounds as the panel's view-cone sliders.
const FOV_SPEC = { min: 30, max: 360, hardMax: 360, step: 1 };
const WEIGHT_SPEC = { min: 0, max: 3, hardMax: 6, step: 0.05 };
// Three slider rows per rule: its radius, its own field of view (since
// 2026-12 each rule has its own cone, as in Reynolds' OpenSteer boids) and
// its weight. Keys are the rule for the radius, `${rule}Fov` for the cone
// and `${rule}Weight` for the weight.
const RADIUS_SLIDERS = {
  separation: { field: 'separationRadius', min: 0.01, max: 0.8, hardMax: 2.0, step: 0.005 },
  alignment: { field: 'alignmentRadius', min: 0.01, max: 1.2, hardMax: 2.0, step: 0.005 },
  cohesion: { field: 'cohesionRadius', min: 0.01, max: 2.0, hardMax: 2.0, step: 0.005 },
  separationFov: { field: 'separationFov', ...FOV_SPEC },
  alignmentFov: { field: 'alignmentFov', ...FOV_SPEC },
  cohesionFov: { field: 'cohesionFov', ...FOV_SPEC },
  // Weights: the length of each rule's arrow. Same bounds as the panel.
  separationWeight: { field: 'separationWeight', ...WEIGHT_SPEC },
  alignmentWeight: { field: 'alignmentWeight', ...WEIGHT_SPEC },
  cohesionWeight: { field: 'cohesionWeight', ...WEIGHT_SPEC },
};
const CONTROLS = RULES.flatMap((rule) => [rule, `${rule}Fov`, `${rule}Weight`]);
const ruleOf = (key) => key.replace(/(Fov|Weight)$/, '');
const isFov = (key) => key.endsWith('Fov');
const isWeight = (key) => key.endsWith('Weight');
// Field-of-view drags snap to a full circle within this many degrees of it,
// so the blind cone can be closed completely by hand.
const FOV_SNAP = 4;

/**
 * The field of view that puts the blind cone's edge at world angle `angle`
 * (radians from the fish's heading), clamped to [min, 360].
 */
export function fovFromEdgeAngle(angle, min = FOV_SPEC.min) {
  const degrees = (2 * Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle))) * 180) / Math.PI;
  if (degrees >= 360 - FOV_SNAP) return 360;
  return Math.max(min, Math.round(degrees));
}

/**
 * Keeps the base scale while the largest active circle fits inside MAX_FILL;
 * once a radius grows past that edge, zooms out so the circle stays framed and
 * neighbors pull inward proportionally.
 */
export function fitViewScale(baseScale, largestRadius, maxRadiusPx = MAX_FILL * CENTER) {
  if (!(largestRadius > 0)) return baseScale;
  return Math.min(baseScale, maxRadiusPx / largestRadius);
}
// What each layer shows, said under the figure while that layer is on.
const CAPTIONS = {
  separation: () =>
    'Separation: only neighbors inside the purple circle count. Each pushes the fish away along the line between them, and a closer one counts more (shown by line width while dragging). The arrow is the direction they add up to, as long as the separation weight.',
  alignment: () =>
    'Alignment: every neighbor inside the green circle counts the same. The arrow points along the average of their headings (drag any green tip to turn a fish), as long as the alignment weight.',
  cohesion: (form) =>
    form === 'inverse'
      ? 'Cohesion: neighbors inside the teal circle pull the fish toward their center (the dot). A closer one weighs more in that center (shown by line width while dragging). The arrow points at the dot, as long as the cohesion weight.'
      : 'Cohesion: neighbors inside the teal circle pull the fish toward their plain center (the dot); each counts the same. The arrow points at the dot, as long as the cohesion weight.',
};

const unit = ([x, y]) => {
  const length = Math.hypot(x, y);
  return length > EPSILON ? [x / length, y / length] : null;
};

/**
 * Combines the active rule vectors into a resultant and dashed construction
 * guides: a full parallelogram for two vectors, or a head-to-tail chain for
 * three. Returns null when fewer than two vectors are active.
 */
export function combineRuleVectors(active) {
  if (active.length < 2) return { sum: null, guides: [] };
  let sx = 0;
  let sy = 0;
  for (const { vector } of active) {
    sx += vector[0];
    sy += vector[1];
  }
  const sum = [sx, sy];
  if (active.length === 2) {
    const [a, b] = active;
    return {
      sum,
      guides: [
        { rule: b.rule, from: a.vector, to: sum },
        { rule: a.rule, from: b.vector, to: sum },
      ],
    };
  }
  const guides = [];
  let cursor = active[0].vector;
  for (let i = 1; i < active.length; i++) {
    const next = [cursor[0] + active[i].vector[0], cursor[1] + active[i].vector[1]];
    guides.push({ rule: active[i].rule, from: cursor, to: next });
    cursor = next;
  }
  return { sum, guides };
}

/**
 * Reynolds' steering, as in the engine (experiment-simulation.js:
 * steerToward): the push that would turn velocity `v` into top speed `v0`
 * along `dir`, v0 * dir - v, clamped to `maxForce`. 2D, [x, y].
 */
export function steerForce(dir, v, v0, maxForce = Infinity) {
  if (!dir) return null;
  let sx = dir[0] * v0 - v[0];
  let sy = dir[1] * v0 - v[1];
  const length = Math.hypot(sx, sy);
  if (length > maxForce) {
    sx *= maxForce / length;
    sy *= maxForce / length;
  }
  return [sx, sy];
}

/** How much one neighbor at distance d adds to separation, as in the engine. */
export function separationFalloff(form, distance, radius) {
  if (form === 'linear') return 1 - distance / radius;
  if (form === 'invlog') return Math.log(radius / distance);
  return 1 / distance;
}

/**
 * Whether a neighbor at (x, y) lies inside the focal fish's field of view.
 * The focal fish faces +x. Same test as the engine: the cosine between the
 * fish's heading and the line to the neighbor against cos(fov / 2).
 */
export function inFieldOfView(x, y, fovDegrees) {
  if (!(fovDegrees < 360)) return true;
  const d = Math.max(Math.hypot(x, y), EPSILON);
  return x / d >= Math.cos((fovDegrees * Math.PI) / 360);
}

/**
 * The three rules for a fish at the origin, facing +x. `neighbors` are
 * {x, y, heading}. Returns each rule's direction (or null with no neighbor in
 * range), each neighbor's share of it (summing to 1 over the neighbors in
 * range), and, per rule, which neighbors are in its range but in its
 * blind cone.
 *
 * As in the engine, each rule has its own field of view
 * (params.separationFov, alignmentFov, cohesionFov; missing means 360), and
 * the rules read only the params.neighborLimit nearest neighbors within the
 * widest radius, one behind ranked at twice its squared distance (0 or
 * missing reads all). `nearest[i]` says whether neighbor i is among them.
 */
export function nearestNeighbors(neighbors, limit, reach) {
  const ranked = neighbors
    .map(({ x, y }, index) => {
      const d2 = x * x + y * y;
      return { index, d2, score: x > 0 ? d2 : 2 * d2 };
    })
    .filter((entry) => entry.d2 <= reach * reach)
    .sort((a, b) => a.score - b.score);
  const kept = new Set((limit > 0 ? ranked.slice(0, limit) : ranked).map((entry) => entry.index));
  return neighbors.map((_, index) => kept.has(index));
}

export function ruleDirections(neighbors, params) {
  const { separationRadius, alignmentRadius, cohesionRadius, separationForm, cohesionForm } = params;
  const nearest = nearestNeighbors(
    neighbors,
    params.neighborLimit ?? 0,
    Math.max(separationRadius, alignmentRadius, cohesionRadius)
  );
  const fov = {
    separation: params.separationFov ?? 360,
    alignment: params.alignmentFov ?? 360,
    cohesion: params.cohesionFov ?? 360,
  };
  const soft = cohesionRadius * 0.15;
  const s = [0, 0];
  const a = [0, 0];
  const c = [0, 0];
  let cohesionTotal = 0;
  const blind = [];
  const raw = neighbors.map(({ x, y, heading }, index) => {
    const d = Math.max(Math.hypot(x, y), EPSILON);
    const entry = { separation: 0, alignment: 0, cohesion: 0 };
    // Beyond the nearest few, no rule reads a fish at all.
    const near = nearest[index];
    const seen = {
      separation: near && inFieldOfView(x, y, fov.separation),
      alignment: near && inFieldOfView(x, y, fov.alignment),
      cohesion: near && inFieldOfView(x, y, fov.cohesion),
    };
    // Blind means: near enough to be read, in range, but behind the cone.
    blind.push({
      separation: near && d < separationRadius && !seen.separation,
      alignment: near && d < alignmentRadius && !seen.alignment,
      cohesion: near && d < cohesionRadius && !seen.cohesion,
    });
    if (d < separationRadius && seen.separation) {
      const g = separationFalloff(separationForm, d, separationRadius);
      s[0] -= (x / d) * g;
      s[1] -= (y / d) * g;
      entry.separation = g;
    }
    if (d < alignmentRadius && seen.alignment) {
      a[0] += Math.cos(heading);
      a[1] += Math.sin(heading);
      entry.alignment = 1;
    }
    if (d < cohesionRadius && seen.cohesion) {
      const q = cohesionForm === 'inverse' ? 1 / (d * d + soft * soft) : 1;
      c[0] += q * x;
      c[1] += q * y;
      cohesionTotal += q;
      entry.cohesion = q;
    }
    return entry;
  });
  const totals = { separation: 0, alignment: 0, cohesion: 0 };
  for (const entry of raw) {
    for (const key of Object.keys(totals)) totals[key] += entry[key];
  }
  const shares = raw.map((entry) =>
    Object.fromEntries(
      Object.keys(totals).map((key) => [key, totals[key] > 0 ? entry[key] / totals[key] : 0])
    )
  );
  return {
    separation: unit(s),
    alignment: unit(a),
    // The weighted center minus the fish's own position, which is the origin.
    cohesion: cohesionTotal > 0 ? unit([c[0] / cohesionTotal, c[1] / cohesionTotal]) : null,
    cohesionCenter: cohesionTotal > 0 ? [c[0] / cohesionTotal, c[1] / cohesionTotal] : null,
    shares,
    blind,
    nearest,
  };
}

/**
 * A scale-bar length in world units (meters) that draws between roughly 40
 * and 100 px at this scale, from the 1-2-5 series.
 */
export function niceScaleLength(scale, minPx = 40) {
  for (const meters of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2]) {
    if (meters * scale >= minPx) return meters;
  }
  return 2;
}

/**
 * The blind cone behind a fish facing +x, as an SVG path on the screen
 * (y down), from the center out to radius r. Empty when the fish sees all
 * around.
 */
export function blindWedgePath(fovDegrees, r, cx = CENTER, cy = CENTER) {
  if (!(fovDegrees < 360) || !(r > 0)) return '';
  const half = ((360 - fovDegrees) / 2) * (Math.PI / 180);
  const point = (angle) => [cx + r * Math.cos(angle), cy - r * Math.sin(angle)];
  const [x1, y1] = point(Math.PI - half);
  const [x2, y2] = point(Math.PI + half);
  const large = 2 * half > Math.PI ? 1 : 0;
  // World angles grow counterclockwise on screen, which is sweep 0 in SVG.
  return (
    `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} ` +
    `A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${large} 0 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`
  );
}

export function svgNode(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

// World y points up; the screen's points down.
const toScreen = (x, y, scale) => [CENTER + x * scale, CENTER - y * scale];

export function fishPath(sx, sy, heading, length = FISH_LENGTH) {
  const cos = Math.cos(heading);
  const sin = -Math.sin(heading);
  const point = (along, across) =>
    `${(sx + along * cos - across * sin).toFixed(1)} ${(sy + along * sin + across * cos).toFixed(1)}`;
  // A body and a forked tail, so a fish is not read as one of the arrows.
  const h = length / 2;
  return (
    `M ${point(h, 0)} Q ${point(0.15 * h, 0.45 * h)} ${point(-0.55 * h, 0)} ` +
    `L ${point(-h, 0.38 * h)} L ${point(-0.85 * h, 0)} L ${point(-h, -0.38 * h)} ` +
    `L ${point(-0.55 * h, 0)} Q ${point(0.15 * h, -0.45 * h)} ${point(h, 0)} Z`
  );
}

export function arrowNodes(color, width = 2.5) {
  const line = svgNode('line', { stroke: color, 'stroke-width': width, 'stroke-linecap': 'round' });
  const head = svgNode('path', { fill: color });
  return { line, head };
}

/** An arrow from screen point (x, y) along a world direction. */
export function placeArrow({ line, head }, direction, length, x = CENTER, y = CENTER, tip = 8) {
  const visible = direction && length > 0.5;
  line.style.display = visible ? '' : 'none';
  head.style.display = visible ? '' : 'none';
  if (!visible) return;
  const [dx, dy] = [direction[0], -direction[1]];
  const tipX = x + dx * length;
  const tipY = y + dy * length;
  line.setAttribute('x1', x);
  line.setAttribute('y1', y);
  line.setAttribute('x2', tipX - dx * tip * 0.6);
  line.setAttribute('y2', tipY - dy * tip * 0.6);
  const half = tip / 2;
  const back = (side) =>
    `${(tipX - dx * tip + dy * half * side).toFixed(1)} ${(tipY - dy * tip - dx * half * side).toFixed(1)}`;
  head.setAttribute('d', `M ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${back(1)} L ${back(-1)} Z`);
}

let figureCount = 0;

export function createNeighborFigure({ onRulesChange, onRadiusChange, onRadiusReset } = {}) {
  const element = document.createElement('figure');
  element.className = 'neighbor-figure';
  const colors = Object.fromEntries(RULES.map((rule) => [rule, MECHANISMS[rule].color]));

  // One switch per rule. All three start on (Billy, 2026-12-01): an empty
  // figure said nothing until a reader found the switches. Their panel
  // folders open with them (see update()).
  const shown = { separation: true, alignment: true, cohesion: true };
  const toggles = document.createElement('div');
  toggles.className = 'layer-toggles';
  const radiusControls = document.createElement('div');
  radiusControls.className = 'radius-controls';
  radiusControls.hidden = true;
  const buttons = {};
  const sliders = {};
  let radiusMode = 'fixed';
  let latestSchoolCount = 60;

  function sliderLimits(rule) {
    if (rule === 'cohesion' && radiusMode === 'neighbors') {
      return { min: 1, max: Math.max(60, latestSchoolCount), step: 1 };
    }
    const spec = RADIUS_SLIDERS[rule];
    return { min: spec.min, max: spec.hardMax, step: spec.step };
  }

  function initialSliderRange(rule) {
    if (rule === 'cohesion' && radiusMode === 'neighbors') {
      return { min: 1, max: Math.max(60, latestSchoolCount), step: 1 };
    }
    const spec = RADIUS_SLIDERS[rule];
    return { min: spec.min, max: spec.max, step: spec.step };
  }

  function formatRadius(value, step, isNeighbors, rule) {
    if (isFov(rule)) return `${Math.round(value)}°`;
    if (isNeighbors) return `k=${Math.round(value)}`;
    return step < 0.005 ? value.toFixed(3) : value.toFixed(2);
  }

  function applySliderRange(entry, rule) {
    const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
    entry.input.min = String(entry.range.min);
    entry.input.max = String(entry.range.max);
    entry.input.step = String(entry.range.step);
    const title =
      isNeighbors || isFov(rule)
        ? `range ${entry.range.min}–${entry.range.max}`
        : `range ${entry.range.min.toFixed(3)}–${entry.range.max.toFixed(3)}`;
    entry.input.title = title;
  }

  function makeMiniButton(text, title, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'radius-btn';
    btn.textContent = text;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    return btn;
  }

  for (const rule of CONTROLS) {
    // One pill per rule; its field-of-view and weight rows come with it.
    if (RULES.includes(rule)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rule-toggle';
      button.style.setProperty('--mech-color', colors[rule]);
      const check = document.createElement('span');
      check.className = 'toggle-check';
      check.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = LABELS[rule];
      button.append(check, label);
      button.addEventListener('click', () => {
        shown[rule] = !shown[rule];
        syncToggles();
        onRulesChange?.(
          RULES.filter((name) => shown[name]),
          { rule, on: shown[rule] }
        );
      });
      toggles.append(button);
      buttons[rule] = button;
    }

    const spec = RADIUS_SLIDERS[rule];
    const sliderRow = document.createElement('div');
    sliderRow.className = 'radius-row';
    sliderRow.style.setProperty('--mech-color', colors[ruleOf(rule)]);
    sliderRow.hidden = true;
    if (isFov(rule) || isWeight(rule)) sliderRow.classList.add('is-fov');
    const tag = document.createElement('span');
    tag.className = 'radius-tag';
    tag.textContent = isFov(rule) ? 'FOV' : isWeight(rule) ? 'W' : SHORT_LABELS[rule];
    const input = document.createElement('input');
    input.type = 'range';
    input.setAttribute(
      'aria-label',
      `${LABELS[ruleOf(rule)]} ${isFov(rule) ? 'field of view' : isWeight(rule) ? 'weight' : 'radius'}`
    );
    const readout = document.createElement('span');
    readout.className = 'radius-value';

    const entry = {
      row: sliderRow,
      input,
      readout,
      spec,
      range: { min: spec.min, max: spec.max, step: spec.step },
      value: spec.min,
    };
    applySliderRange(entry, rule);

    input.addEventListener('input', () => {
      const value = Number(input.value);
      entry.value = value;
      const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
      readout.textContent = formatRadius(value, entry.range.step, isNeighbors, rule);
      if (isNeighbors) {
        onRadiusChange?.('targetNeighbors', Math.round(value));
      } else {
        // Update the figure immediately instead of waiting for the 150 ms paper poll.
        if (params) {
          params[spec.field] = value;
          draw();
          if (isFov(rule)) renderCaption();
        }
        onRadiusChange?.(spec.field, value);
      }
    });

    const tools = document.createElement('div');
    tools.className = 'radius-tools';
    const zoom = (factor) => {
      const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
      entry.range = zoomRangeWindow(entry.range, entry.value, factor, sliderLimits(rule));
      applySliderRange(entry, rule);
      input.value = String(entry.value);
      readout.textContent = formatRadius(entry.value, entry.range.step, isNeighbors, rule);
    };
    const reset = () => {
      const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
      entry.range = initialSliderRange(rule);
      applySliderRange(entry, rule);
      const field = isNeighbors ? 'targetNeighbors' : spec.field;
      const restored = onRadiusReset?.(field);
      if (Number.isFinite(restored)) {
        entry.value = restored;
        input.value = String(restored);
        readout.textContent = formatRadius(restored, entry.range.step, isNeighbors, rule);
        if (!isNeighbors && params) {
          params[spec.field] = restored;
          draw();
          if (isFov(rule)) renderCaption();
        }
      }
    };
    tools.append(
      makeMiniButton('↺', 'Reset to default value and range', reset),
      makeMiniButton('+', 'Narrow the range around the current value', () => zoom(0.5)),
      makeMiniButton('−', 'Widen the range around the current value', () => zoom(2))
    );

    sliderRow.append(tag, input, readout, tools);

    sliders[rule] = entry;
    radiusControls.append(sliderRow);
  }

  // Draw the arrows as the forces the engine adds (weight x steer(u)) instead
  // of as directions times weights.
  let asForces = false;
  const forcesButton = document.createElement('button');
  forcesButton.type = 'button';
  forcesButton.className = 'rule-toggle forces-toggle';
  forcesButton.style.setProperty('--mech-color', '#5f5a52');
  {
    const check = document.createElement('span');
    check.className = 'toggle-check';
    check.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = 'As forces';
    forcesButton.append(check, label);
  }
  forcesButton.setAttribute('aria-pressed', 'false');
  forcesButton.addEventListener('click', () => {
    asForces = !asForces;
    forcesButton.setAttribute('aria-pressed', String(asForces));
    updateDragHint();
    renderCaption();
    draw();
  });
  toggles.append(forcesButton);

  const dragHint = document.createElement('p');
  dragHint.className = 'drag-hint';

  const svg = svgNode('svg', {
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    role: 'img',
    'aria-label':
      'One fish seen from above with a few neighbors that can be dragged; each rule that is switched on draws its radius, what it reads from the neighbors, and its arrow.',
  });
  const caption = document.createElement('figcaption');
  // Said only while a fish in some shown circle is left out by the
  // nearest-neighbor limit; updated by draw(), outside renderCaption().
  const limitHint = document.createElement('p');
  limitHint.className = 'hint';
  limitHint.hidden = true;
  let limitHintText = '';
  // Said while the arrows are drawn shorter to fit (see draw()).
  const arrowHint = document.createElement('p');
  arrowHint.className = 'hint';
  arrowHint.hidden = true;
  let arrowHintText = '';
  let arrowFit = 1;
  element.append(toggles, radiusControls, dragHint, svg, caption, limitHint, arrowHint);

  // Ids for this figure's patterns and mask, so two figures on a page
  // never share one.
  const uid = `nf${++figureCount}`;
  const ids = {
    hatch: `${uid}-hatch`,
    stipple: `${uid}-stipple`,
    grid: `${uid}-grid`,
  };
  const defs = svgNode('defs');
  // Each rule's zone carries its own texture, so three overlapping zones
  // still read apart: separation is hatched like a keep-out zone, cohesion is
  // stippled like a crowd, alignment is a ring of ticks like a compass bezel.
  const hatch = svgNode('pattern', {
    id: ids.hatch,
    patternUnits: 'userSpaceOnUse',
    width: 5,
    height: 5,
    patternTransform: 'rotate(45)',
  });
  hatch.append(
    svgNode('line', {
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 5,
      stroke: colors.separation,
      'stroke-width': 1,
      'stroke-opacity': 0.42,
    })
  );
  const stipple = svgNode('pattern', {
    id: ids.stipple,
    patternUnits: 'userSpaceOnUse',
    width: 7,
    height: 7,
  });
  stipple.append(
    svgNode('circle', { cx: 1.75, cy: 1.75, r: 0.8, fill: colors.cohesion, 'fill-opacity': 0.55 }),
    svgNode('circle', { cx: 5.25, cy: 5.25, r: 0.8, fill: colors.cohesion, 'fill-opacity': 0.55 })
  );
  // One dot per scale-bar step, so the plate reads as measured ground.
  const grid = svgNode('pattern', { id: ids.grid, patternUnits: 'userSpaceOnUse' });
  const gridDot = svgNode('circle', { r: 0.85, class: 'nf-grid-dot' });
  grid.append(gridDot);
  defs.append(hatch, stipple, grid);
  // Each rule reads only what its own cone sees: its zone is cut where its
  // blind cone is, so three cones of different widths read apart.
  const sightCuts = {};
  for (const rule of RULES) {
    const mask = svgNode('mask', {
      id: `${uid}-sight-${rule}`,
      maskUnits: 'userSpaceOnUse',
      x: 0,
      y: 0,
      width: SIZE,
      height: SIZE,
    });
    sightCuts[rule] = svgNode('path', { fill: '#000' });
    mask.append(svgNode('rect', { x: 0, y: 0, width: SIZE, height: SIZE, fill: '#fff' }), sightCuts[rule]);
    defs.append(mask);
  }

  const plate = svgNode('g', { 'pointer-events': 'none' });
  plate.append(
    svgNode('rect', { x: 0.5, y: 0.5, width: SIZE - 1, height: SIZE - 1, rx: 14, class: 'nf-plate' }),
    svgNode('rect', {
      x: 0.5,
      y: 0.5,
      width: SIZE - 1,
      height: SIZE - 1,
      rx: 14,
      fill: `url(#${ids.grid})`,
    })
  );

  // Each rule's layer: its zone and drag-only weight lines under the fish,
  // its arrow over them. Non-interactive layers never steal clicks from handles
  // or controls outside the SVG.
  const under = {};
  const over = {};
  const zones = {};
  const arrows = {};
  const ZONE_FILL = {
    separation: `url(#${ids.hatch})`,
    alignment: colors.alignment,
    cohesion: `url(#${ids.stipple})`,
  };
  for (const rule of RULES) {
    under[rule] = svgNode('g', { 'pointer-events': 'none' });
    over[rule] = svgNode('g', { 'pointer-events': 'none' });
    const zone = svgNode('g');
    zone.setAttribute('mask', `url(#${uid}-sight-${rule})`);
    const tint = svgNode('circle', {
      cx: CENTER,
      cy: CENTER,
      fill: colors[rule],
      'fill-opacity': rule === 'alignment' ? 0.05 : 0.03,
    });
    const texture = svgNode('circle', { cx: CENTER, cy: CENTER, fill: ZONE_FILL[rule] });
    if (rule === 'alignment') texture.setAttribute('fill-opacity', 0);
    const outline = svgNode('circle', {
      cx: CENTER,
      cy: CENTER,
      fill: 'none',
      stroke: colors[rule],
      'stroke-width': rule === 'alignment' ? 1 : 1.4,
      'stroke-opacity': 0.85,
    });
    zone.append(tint, texture, outline);
    // The compass bezel: short ticks standing on alignment's circle.
    let ticks = null;
    if (rule === 'alignment') {
      ticks = svgNode('circle', {
        cx: CENTER,
        cy: CENTER,
        fill: 'none',
        stroke: colors.alignment,
        'stroke-width': 6,
        'stroke-opacity': 0.85,
      });
      zone.append(ticks);
    }
    zones[rule] = { group: zone, tint, texture, outline, ticks };
    under[rule].append(zone);
    arrows[rule] = arrowNodes(colors[rule], 2.8);
    over[rule].append(arrows[rule].line, arrows[rule].head);
  }

  // Each rule's blind cone: two dashed edges in the rule's color, from the
  // fish out to that rule's circle. The cut in the zone shows the rest.
  const coneEdges = {};
  for (const rule of RULES) {
    coneEdges[rule] = svgNode('path', {
      fill: 'none',
      stroke: colors[rule],
      'stroke-width': 1.1,
      'stroke-opacity': 0.8,
      'stroke-dasharray': '2 3',
      'stroke-linecap': 'round',
      'pointer-events': 'none',
    });
    under[rule].append(coneEdges[rule]);
  }

  // A scale bar in the corner: the radii are lengths in the tank.
  const scaleBar = svgNode('g', { 'pointer-events': 'none', class: 'nf-scale' });
  const scaleLine = svgNode('path', { fill: 'none', 'stroke-width': 1.2, 'stroke-linecap': 'square' });
  const scaleText = svgNode('text', { class: 'nf-label' });
  scaleBar.append(scaleLine, scaleText);

  // Grab handles, so every value under the pills can also be set by hand on
  // the figure: a wide invisible band on each circle resizes it, and the
  // blind cone's edges (or the knob at the end of its upper edge) open and
  // close the field of view.
  const handleLayer = svgNode('g');
  const ringHandles = {};
  for (const rule of RULES) {
    const ring = svgNode('circle', {
      cx: CENTER,
      cy: CENTER,
      fill: 'none',
      stroke: 'transparent',
      'stroke-width': 14,
      'pointer-events': 'stroke',
      class: 'ring-handle',
    });
    ring.addEventListener('pointerenter', () => setHover(rule, true));
    ring.addEventListener('pointerleave', () => setHover(rule, false));
    ringHandles[rule] = ring;
  }
  // Smallest on top: where two circles nearly touch, the inner one is the
  // harder one to reach.
  handleLayer.append(ringHandles.cohesion, ringHandles.alignment, ringHandles.separation);
  // Per rule: a wide invisible band on the cone's edges and a knob at the
  // end of the upper edge, on the rule's circle, open and close its cone.
  const fovEdgeHandles = {};
  const fovKnobs = {};
  const fovLayer = svgNode('g');
  for (const rule of RULES) {
    const edgeHandle = svgNode('path', {
      fill: 'none',
      stroke: 'transparent',
      'stroke-width': 14,
      'pointer-events': 'stroke',
      class: 'fov-handle',
    });
    handleLayer.append(edgeHandle);
    fovEdgeHandles[rule] = edgeHandle;
    const knob = svgNode('g', { class: 'fov-knob' });
    const dot = svgNode('circle', {
      r: 4,
      fill: 'var(--paper, #fff)',
      stroke: colors[rule],
      'stroke-width': 1.6,
      class: 'fov-knob-dot',
      'pointer-events': 'none',
    });
    const handle = svgNode('circle', { r: 12, fill: 'transparent', class: 'fov-handle' });
    knob.append(dot, handle);
    fovLayer.append(knob);
    fovKnobs[rule] = { group: knob, dot, handle };
  }
  // Per rule: a knob on its arrow's tip. Dragging it along the arrow sets
  // the weight, which is all an arrow's length shows.
  const weightKnobs = {};
  // The direction each arrow last pointed, to project a drag onto.
  const arrowDirs = {};
  for (const rule of RULES) {
    const knob = svgNode('g', { class: 'fov-knob weight-knob' });
    const dot = svgNode('circle', {
      r: 3.6,
      fill: colors[rule],
      stroke: 'var(--paper, #fff)',
      'stroke-width': 1.4,
      class: 'fov-knob-dot',
      'pointer-events': 'none',
    });
    const handle = svgNode('circle', { r: 11, fill: 'transparent', class: 'weight-handle' });
    knob.append(dot, handle);
    fovLayer.append(knob);
    weightKnobs[rule] = { group: knob, dot, handle };
  }
  // The value being dragged, next to the pointer.
  const dragLabel = svgNode('text', { class: 'nf-label nf-drag-label', 'pointer-events': 'none' });
  dragLabel.style.display = 'none';

  let hovered = null;
  function setHover(rule, on) {
    if (on) hovered = rule;
    else if (hovered === rule) hovered = null;
    for (const name of RULES) {
      const lit = hovered === name || (dragging?.mode === 'radius' && dragging.rule === name);
      zones[name].outline.setAttribute(
        'stroke-width',
        lit ? 2.6 : name === 'alignment' ? 1 : 1.4
      );
      zones[name].outline.setAttribute('stroke-opacity', lit ? 1 : 0.85);
    }
  }
  /** Whether the slider row `rule` is being set by a drag on the figure. */
  function draggingControl(rule) {
    if (!dragging) return false;
    if (dragging.mode === 'radius') return dragging.rule === rule;
    if (dragging.mode === 'weight') return rule === `${dragging.rule}Weight`;
    return dragging.mode === 'fov' && rule === `${dragging.rule}Fov`;
  }
  // Over the arrow: the weighted center sits close to the fish, among its
  // nearest neighbors, and under the arrow it was hidden.
  const centerDot = svgNode('circle', {
    r: 4.5,
    fill: colors.cohesion,
    stroke: 'var(--paper, #fff)',
    'stroke-width': 1.5,
  });
  over.cohesion.append(centerDot);

  // Resultant layer: dashed parallelogram (2 active rules) or head-to-tail
  // chain (3 active rules) plus a black resultant arrow.
  const resultantLayer = svgNode('g', { 'pointer-events': 'none' });
  const guideLines = [0, 1].map(() => {
    const line = svgNode('line', {
      'stroke-width': 1.5,
      'stroke-dasharray': '5 4',
      'stroke-linecap': 'round',
      'stroke-opacity': 0.8,
    });
    line.style.display = 'none';
    resultantLayer.append(line);
    return line;
  });
  const resultantArrow = arrowNodes(RESULTANT_COLOR, 3.6);
  // As forces: the fish's own velocity, which every steer(u) subtracts.
  const velocityArrow = arrowNodes('#8a857c', 2);
  velocityArrow.line.setAttribute('stroke-dasharray', '4 3');
  resultantLayer.append(velocityArrow.line, velocityArrow.head);
  placeArrow(velocityArrow, null, 0);
  resultantArrow.line.style.display = 'none';
  resultantArrow.head.style.display = 'none';
  resultantLayer.append(resultantArrow.line, resultantArrow.head);

  const neighborLayer = svgNode('g');
  const headingControlLayer = svgNode('g');
  const focal = svgNode('path', {
    d: fishPath(CENTER, CENTER, 0, FOCAL_LENGTH),
    fill: RESULTANT_COLOR,
    stroke: 'var(--paper, #fff)',
    'stroke-width': 1,
    'stroke-linejoin': 'round',
    'pointer-events': 'none',
  });
  svg.append(
    defs,
    plate,
    under.cohesion,
    under.alignment,
    under.separation,
    scaleBar,
    handleLayer,
    neighborLayer,
    over.cohesion,
    over.alignment,
    over.separation,
    resultantLayer,
    focal,
    headingControlLayer,
    fovLayer,
    dragLabel
  );

  const neighbors = START.map(([x, y], index) => {
    const item = svgNode('g', { class: 'neighbor-item' });
    const ring = svgNode('circle', {
      r: RING_RADIUS,
      class: 'neighbor-ring',
      'pointer-events': 'none',
    });
    const body = svgNode('path', {
      fill: 'currentColor',
      stroke: 'currentColor',
      'stroke-width': 0,
      'stroke-linejoin': 'round',
      class: 'neighbor-body',
      'pointer-events': 'none',
    });
    // A bigger, invisible circle to grab, so a fish is easy to pick up.
    const handle = svgNode('circle', {
      r: HANDLE_RADIUS,
      fill: 'transparent',
      class: 'neighbor-handle',
    });
    item.append(ring, body, handle);

    const headingDot = svgNode('circle', {
      r: 3.6,
      fill: 'var(--paper, #fff)',
      stroke: colors.alignment,
      'stroke-width': 1.7,
      class: 'heading-dot',
      'pointer-events': 'none',
    });
    const headingHandle = svgNode('circle', {
      r: 12,
      fill: 'transparent',
      class: 'heading-handle',
    });
    const headingControl = svgNode('g', { class: 'heading-control' });
    headingControl.append(headingDot, headingHandle);
    headingControlLayer.append(headingControl);

    const fish = {
      x,
      y,
      anchor: [x, y],
      swayGain: 1,
      phase: index * 1.7,
      baseHeading: 0.5 * Math.sin(index * 2.3) + (index % 3 === 0 ? 0.4 : -0.2),
      heading: 0,
      item,
      ring,
      body,
      handle,
      lines: {
        separation: svgNode('line', { stroke: colors.separation, 'stroke-linecap': 'round' }),
        cohesion: svgNode('line', { stroke: colors.cohesion, 'stroke-linecap': 'round' }),
      },
      // The heading alignment reads from this fish, with a tip knob to turn it.
      headingArrow: arrowNodes(colors.alignment, 1.6),
      headingControl,
      headingDot,
      headingHandle,
    };
    under.separation.append(fish.lines.separation);
    under.cohesion.append(fish.lines.cohesion);
    fish.headingArrow.line.setAttribute('stroke-opacity', 0.85);
    fish.headingArrow.head.setAttribute('fill-opacity', 0.85);
    under.alignment.append(fish.headingArrow.line, fish.headingArrow.head);
    neighborLayer.append(item);
    return fish;
  });

  let params = null;
  let dragging = null; // { fish, mode: 'move' | 'heading' }
  let hasInteracted = false;
  let baseScale = 185;
  let scale = 185;

  function updateDragHint() {
    const parts = ['Drag a fish to move it'];
    if (shown.alignment) parts.push('a green tip to turn it');
    if (RULES.some((rule) => shown[rule])) parts.push('a circle’s edge to resize it');
    if (RULES.some((rule) => shown[rule])) {
      parts.push('a white knob to open or close its view');
      if (!asForces) parts.push('an arrow tip to set its weight');
    }
    dragHint.textContent = parts.join(' · ');
    dragHint.classList.toggle('is-hidden', hasInteracted);
  }

  function frameView() {
    if (!params) return;
    const on = RULES.filter((rule) => shown[rule]);
    const largest = Math.max(...(on.length ? on : RULES).map((rule) => params[`${rule}Radius`]));
    if (largest > 0) {
      baseScale = (FRAME_FILL * CENTER) / largest;
      scale = baseScale;
    }
  }

  function syncToggles() {
    frameView();
    const on = RULES.filter((rule) => shown[rule]);
    radiusControls.hidden = on.length === 0;
    for (const rule of RULES) {
      buttons[rule].setAttribute('aria-pressed', String(shown[rule]));
      sliders[rule].row.hidden = !shown[rule];
      sliders[`${rule}Fov`].row.hidden = !shown[rule];
      sliders[`${rule}Weight`].row.hidden = !shown[rule];
      under[rule].style.display = shown[rule] ? '' : 'none';
      over[rule].style.display = shown[rule] ? '' : 'none';
    }
    headingControlLayer.style.display = shown.alignment ? '' : 'none';
    updateDragHint();
    renderCaption();
  }
  function renderCaption() {
    const on = RULES.filter((rule) => shown[rule]);
    caption.replaceChildren();
    if (!on.length) {
      caption.append(paragraph('Switch on a rule above to see what it does.'));
    }
    for (const rule of on) caption.append(paragraph(CAPTIONS[rule](params?.cohesionForm)));
    if (asForces && on.length) {
      caption.append(
        paragraph(
          'As forces: each arrow is now weight × steer(u) = weight × (v₀ û − v), the push the engine actually adds. It turns the fish’s own velocity (grey dashes, cruise speed straight ahead) into top speed along the rule’s direction. A rule pointing ahead pushes little; one pointing to the side or behind pushes hard and partly backward, which slows the fish down.'
        )
      );
    }
    if (on.length) {
      const cones = on
        .map((rule) => `${LABELS[rule].toLowerCase()} ${Math.round(params?.[`${rule}Fov`] ?? 360)}°`)
        .join(', ');
      caption.append(
        paragraph(
          `Each rule has its own field of view (${cones}): the wedge cut out of its circle behind the fish is blind to it, and a neighbor there is not read by that rule (hollow if no rule reads it). Drag the white knob on a circle to widen or narrow its view.`,
          'hint'
        )
      );
    }
    if (on.length >= 2) {
      caption.append(
        paragraph(
          'Black arrow: vector sum of the active rule arrows (dashed lines show how they add; only each rule’s weight sets its arrow’s length).',
          'hint'
        )
      );
    } else if (on.length === 1) {
      caption.append(
        paragraph('An arrow turns as neighbors move, but never grows longer: only its weight sets its length.', 'hint')
      );
    }
  }
  function paragraph(text, className) {
    const node = document.createElement('p');
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function draw() {
    if (!params) return;
    const activeRules = RULES.filter((rule) => shown[rule]);
    const largestActive = activeRules.length
      ? Math.max(...activeRules.map((rule) => params[`${rule}Radius`]))
      : 0;
    // While a circle is being resized the scale holds: if it followed the
    // circle, the pointer would map to a new radius every frame and run away.
    if (dragging?.mode === 'radius') scale = dragging.scale;
    else scale = activeRules.length ? fitViewScale(baseScale, largestActive) : baseScale;
    // Gently shrink fish silhouettes and drag rings when zoomed far out so
    // inner neighbors do not pile into one blob around the center fish.
    const zoomRatio = baseScale > 0 ? Math.min(1, scale / baseScale) : 1;
    const sizeFactor = Math.max(0.6, Math.sqrt(zoomRatio));
    const fishLen = FISH_LENGTH * sizeFactor;
    const focalLen = FOCAL_LENGTH * sizeFactor;
    const ringR = RING_RADIUS * sizeFactor;
    const handleR = Math.max(11, HANDLE_RADIUS * sizeFactor);
    const headingLen = HEADING_ARROW_LEN * sizeFactor;

    focal.setAttribute('d', fishPath(CENTER, CENTER, 0, focalLen));
    for (const rule of RULES) {
      const r = params[`${rule}Radius`] * scale;
      const zone = zones[rule];
      for (const circle of [zone.tint, zone.texture, zone.outline]) circle.setAttribute('r', r.toFixed(2));
      ringHandles[rule].setAttribute('r', r.toFixed(2));
      // In target-neighbors mode the cohesion radius is derived, not set.
      const resizable = shown[rule] && !(rule === 'cohesion' && radiusMode === 'neighbors');
      ringHandles[rule].style.display = resizable ? '' : 'none';
      if (zone.ticks) {
        // One tick every ~10 px of circumference, between 24 and 72 ticks.
        const circumference = 2 * Math.PI * r;
        const count = Math.max(24, Math.min(72, Math.round(circumference / 10)));
        const tick = 1.2;
        zone.ticks.setAttribute('r', r.toFixed(2));
        zone.ticks.setAttribute(
          'stroke-dasharray',
          `${tick} ${Math.max(0.5, circumference / count - tick).toFixed(3)}`
        );
      }
    }

    // Each rule's blind cone: its zone is cut there, its edges dashed out to
    // its circle, and a knob at the upper edge's end (straight behind the
    // fish when the rule sees all round) sets it.
    const edge = (angle, r) => [CENTER + r * Math.cos(angle), CENTER - r * Math.sin(angle)];
    for (const rule of RULES) {
      const fov = params[`${rule}Fov`] ?? 360;
      const open = fov < 360;
      sightCuts[rule].setAttribute('d', open ? blindWedgePath(fov, SIZE * 1.5) : '');
      const r = Math.min(CENTER - 4, params[`${rule}Radius`] * scale);
      const half = ((360 - fov) / 2) * (Math.PI / 180);
      const [ux, uy] = edge(Math.PI - half, r);
      const [lx, ly] = edge(Math.PI + half, r);
      const edges = open
        ? `M ${ux.toFixed(1)} ${uy.toFixed(1)} L ${CENTER} ${CENTER} L ${lx.toFixed(1)} ${ly.toFixed(1)}`
        : '';
      coneEdges[rule].setAttribute('d', edges);
      fovEdgeHandles[rule].setAttribute('d', shown[rule] ? edges : '');
      const knob = fovKnobs[rule];
      knob.group.style.display = shown[rule] ? '' : 'none';
      const [kx, ky] = edge(Math.PI - (open ? half : 0), r);
      for (const node of [knob.dot, knob.handle]) {
        node.setAttribute('cx', kx.toFixed(1));
        node.setAttribute('cy', ky.toFixed(1));
      }
      knob.group.classList.toggle('is-dragging', dragging?.mode === 'fov' && dragging.rule === rule);
    }

    // Scale bar and the grid that shares its step.
    const meters = niceScaleLength(scale);
    const barPx = meters * scale;
    const x0 = 14;
    const y0 = SIZE - 14;
    scaleLine.setAttribute(
      'd',
      `M ${x0} ${y0 - 4} V ${y0} H ${(x0 + barPx).toFixed(1)} V ${y0 - 4}`
    );
    scaleText.textContent = meters >= 1 ? `${meters} m` : `${Math.round(meters * 100)} cm`;
    scaleText.setAttribute('x', x0);
    scaleText.setAttribute('y', y0 - 7);
    const step = barPx / 2;
    grid.setAttribute('width', step.toFixed(3));
    grid.setAttribute('height', step.toFixed(3));
    grid.setAttribute('x', (CENTER % step).toFixed(3));
    grid.setAttribute('y', (CENTER % step).toFixed(3));
    gridDot.setAttribute('cx', 0);
    gridDot.setAttribute('cy', 0);

    const result = ruleDirections(
      neighbors.map((fish) => ({ x: fish.anchor[0], y: fish.anchor[1], heading: fish.baseHeading })),
      params
    );
    const moving = dragging?.mode === 'move';
    const leftOut = neighbors.filter((fish, index) => {
      if (result.nearest[index]) return false;
      const d = Math.hypot(fish.anchor[0], fish.anchor[1]);
      return RULES.some((rule) => shown[rule] && d < params[`${rule}Radius`]);
    }).length;
    const nextHint =
      leftOut > 0
        ? `Only the ${params.neighborLimit} nearest neighbors count (a fish behind ranks as √2 times as far); ${leftOut === 1 ? 'the hollow fish inside a circle is' : `${leftOut} hollow fish inside a circle are`} beyond them, so no rule reads ${leftOut === 1 ? 'it' : 'them'}.`
        : '';
    if (nextHint !== limitHintText) {
      limitHintText = nextHint;
      limitHint.textContent = nextHint;
      limitHint.hidden = !nextHint;
    }
    neighbors.forEach((fish, index) => {
      const share = result.shares[index];
      const [sx, sy] = toScreen(fish.x, fish.y, scale);
      fish.body.setAttribute('d', fishPath(sx, sy, fish.heading, fishLen));
      fish.ring.setAttribute('cx', sx);
      fish.ring.setAttribute('cy', sy);
      fish.ring.setAttribute('r', ringR.toFixed(1));
      fish.handle.setAttribute('cx', sx);
      fish.handle.setAttribute('cy', sy);
      fish.handle.setAttribute('r', handleR.toFixed(1));
      // When at least one layer is on, fish outside every active radius dim.
      // With all layers off, keep every neighbor clearly visible.
      // A neighbor some active rule reads is solid; one no rule reads (out
      // of range, or in that rule's blind cone) is drawn hollow.
      const anyOn = activeRules.length > 0;
      const read = anyOn ? RULES.some((rule) => shown[rule] && share[rule] > 0) : true;
      const unseen = RULES.some((rule) => shown[rule] && result.blind[index][rule]);
      fish.body.setAttribute('fill-opacity', read ? 0.88 : 0);
      fish.body.setAttribute('stroke-width', read ? 0 : 1.1);
      fish.body.setAttribute('stroke-opacity', read ? 0 : 0.55);
      fish.item.classList.toggle('is-muted', !read);
      fish.item.classList.toggle('is-blind', !read && unseen);
      fish.item.classList.toggle('is-dragging', dragging?.fish === fish && moving);

      // Weight lines appear only while dragging a neighbor so the resting
      // diagram stays clean; width and opacity spread widely so near vs far
      // shares are unmistakable.
      const both = shown.separation && shown.cohesion;
      const direction = unit([sx - CENTER, sy - CENTER]) ?? [1, 0];
      const across = [-direction[1] * 2.2, direction[0] * 2.2];
      const isDraggedFish = moving && dragging.fish === fish;
      [['separation', 1], ['cohesion', -1]].forEach(([rule, side]) => {
        const line = fish.lines[rule];
        const s = share[rule];
        const visible = moving && shown[rule] && s > 0.005;
        line.style.display = visible ? '' : 'none';
        if (!visible) return;
        const width = 0.7 + Math.min(s, 1) * 9.5;
        const opacity = isDraggedFish ? 0.88 : 0.24 + Math.min(s, 1) * 0.56;
        const offset = both ? side : 0;
        line.setAttribute('x1', CENTER + across[0] * offset);
        line.setAttribute('y1', CENTER + across[1] * offset);
        line.setAttribute('x2', sx + across[0] * offset);
        line.setAttribute('y2', sy + across[1] * offset);
        line.setAttribute('stroke-width', width.toFixed(2));
        line.setAttribute('stroke-opacity', opacity.toFixed(2));
      });

      const heading = [Math.cos(fish.baseHeading), Math.sin(fish.baseHeading)];
      const nose = [sx + heading[0] * fishLen * 0.5, sy - heading[1] * fishLen * 0.5];
      const showHeading = shown.alignment && share.alignment > 0;
      placeArrow(fish.headingArrow, showHeading ? heading : null, headingLen, nose[0], nose[1], 7);
      fish.headingControl.style.display = showHeading ? '' : 'none';
      if (showHeading) {
        const tipX = nose[0] + heading[0] * headingLen;
        const tipY = nose[1] - heading[1] * headingLen;
        fish.headingDot.setAttribute('cx', tipX);
        fish.headingDot.setAttribute('cy', tipY);
        fish.headingHandle.setAttribute('cx', tipX);
        fish.headingHandle.setAttribute('cy', tipY);
        fish.headingControl.classList.toggle(
          'is-dragging',
          dragging?.fish === fish && dragging.mode === 'heading'
        );
      }
    });

    // Weights of 2 and more ran the arrows off the frame. Fit them: one factor
    // for all, so lengths stay in proportion and the sum still checks. It is
    // held while an arrow tip is dragged, or the tip would run away from the
    // pointer as the factor shrank.
    // Each rule's arrow before fitting, in pixels. As directions: its unit
    // direction times its weight. As forces: weight x steer(u), the push the
    // engine adds, which also depends on the fish's own velocity (along +x
    // at cruise speed here). A force of v0 (steering from standstill) draws
    // as long as the direction would.
    const forcePx = WEIGHT_TO_PX / Math.max(EPSILON, params.topSpeed);
    const ownVelocity = [params.cruiseSpeed, 0];
    const vectors = {};
    for (const rule of RULES) {
      const dir = result[rule];
      const weight = params[`${rule}Weight`] ?? 0;
      if (!dir) {
        vectors[rule] = null;
      } else if (asForces) {
        const f = steerForce(dir, ownVelocity, params.topSpeed, params.maxForce);
        vectors[rule] = [f[0] * weight * forcePx, f[1] * weight * forcePx];
      } else {
        vectors[rule] = [dir[0] * weight * WEIGHT_TO_PX, dir[1] * weight * WEIGHT_TO_PX];
      }
    }
    if (dragging?.mode === 'weight') {
      arrowFit = dragging.fit;
    } else {
      let longest = asForces ? params.cruiseSpeed * forcePx : 0;
      const corner = [0, 0];
      for (const rule of RULES) {
        const vector = vectors[rule];
        if (!shown[rule] || !vector) continue;
        longest = Math.max(longest, Math.hypot(...vector));
        corner[0] += vector[0];
        corner[1] += vector[1];
        longest = Math.max(longest, Math.hypot(corner[0], corner[1]));
      }
      arrowFit = longest > MAX_ARROW ? MAX_ARROW / longest : 1;
    }
    placeArrow(velocityArrow, asForces ? [1, 0] : null, params.cruiseSpeed * forcePx * arrowFit, CENTER, CENTER, 7);
    const nextArrowHint =
      arrowFit < 0.999
        ? 'The weights are large, so all arrows are drawn shorter by the same factor to fit; their proportions and sum are unchanged.'
        : '';
    if (nextArrowHint !== arrowHintText) {
      arrowHintText = nextArrowHint;
      arrowHint.textContent = nextArrowHint;
      arrowHint.hidden = !nextArrowHint;
    }
    const active = [];
    for (const rule of RULES) {
      const vector = vectors[rule];
      const length = vector ? Math.hypot(...vector) * arrowFit : 0;
      const dir = vector && length > EPSILON ? unit(vector) : null;
      placeArrow(arrows[rule], dir, length);
      // While its arrow is being dragged, keep the last direction if the
      // rule loses all its neighbors for a moment.
      if (dir) arrowDirs[rule] = dir;
      const knob = weightKnobs[rule];
      // As forces an arrow's length also depends on its direction, so its
      // tip does not set the weight; the knobs hide.
      const knobOn = shown[rule] && Boolean(dir) && !asForces;
      knob.group.style.display = knobOn ? '' : 'none';
      if (knobOn) {
        const tipX = CENTER + dir[0] * length;
        const tipY = CENTER - dir[1] * length;
        for (const node of [knob.dot, knob.handle]) {
          node.setAttribute('cx', tipX.toFixed(1));
          node.setAttribute('cy', tipY.toFixed(1));
        }
        knob.group.classList.toggle('is-dragging', dragging?.mode === 'weight' && dragging.rule === rule);
      }
      if (shown[rule] && dir && length > 0.5) {
        active.push({ rule, vector: [dir[0] * length, dir[1] * length] });
      }
    }

    const { sum, guides } = combineRuleVectors(active);
    guideLines.forEach((line, i) => {
      const guide = guides[i];
      if (!guide) {
        line.style.display = 'none';
        return;
      }
      line.style.display = '';
      line.setAttribute('stroke', colors[guide.rule]);
      line.setAttribute('x1', (CENTER + guide.from[0]).toFixed(1));
      line.setAttribute('y1', (CENTER - guide.from[1]).toFixed(1));
      line.setAttribute('x2', (CENTER + guide.to[0]).toFixed(1));
      line.setAttribute('y2', (CENTER - guide.to[1]).toFixed(1));
    });
    const sumLen = sum ? Math.hypot(sum[0], sum[1]) : 0;
    placeArrow(resultantArrow, sum ? unit(sum) : null, sumLen, CENTER, CENTER, 10);

    const center = result.cohesionCenter;
    centerDot.style.display = center ? '' : 'none';
    if (center) {
      const [cx, cy] = toScreen(center[0], center[1], scale);
      centerDot.setAttribute('cx', cx);
      centerDot.setAttribute('cy', cy);
    }
  }

  // A slow sway, so the fish feel alive until the reader grabs one.
  // A held fish stays put.
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let started = null;
  let t = 0;
  let frame = 0;
  // A dropped fish eases back into its sway instead of jumping.
  const swayOf = (fish) => [
    (fish.swayGain * SWAY_PX / scale) * Math.sin(0.5 * t + fish.phase),
    (fish.swayGain * SWAY_PX / scale) * Math.sin(0.37 * t + 2 * fish.phase),
  ];
  let lastNow = null;
  function tick(now) {
    if (started !== null && !element.isConnected) return;
    if (started === null) started = now;
    t = still ? 0 : (now - started) / 1000;
    const dt = lastNow === null ? 0 : (now - lastNow) / 1000;
    lastNow = now;
    for (const fish of neighbors) {
      if (dragging?.fish === fish) {
        fish.heading = fish.baseHeading;
        continue;
      }
      fish.heading = fish.baseHeading + fish.swayGain * SWAY_TURN * Math.sin(0.3 * t + fish.phase);
      fish.swayGain = Math.min(1, fish.swayGain + dt);
      const [dx, dy] = swayOf(fish);
      fish.x = fish.anchor[0] + dx;
      fish.y = fish.anchor[1] + dy;
    }
    draw();
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);

  function worldPoint(event) {
    const box = svg.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * SIZE;
    const y = ((event.clientY - box.top) / box.height) * SIZE;
    return [(x - CENTER) / scale, (CENTER - y) / scale];
  }
  function svgPoint(event) {
    const box = svg.getBoundingClientRect();
    return [
      ((event.clientX - box.left) / box.width) * SIZE,
      ((event.clientY - box.top) / box.height) * SIZE,
    ];
  }
  function beginDrag(event) {
    hasInteracted = true;
    updateDragHint();
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
    draw();
  }

  /**
   * Sets one slider row's value from a drag on the figure: the figure, the
   * slider, its readout and the running simulation all follow at once.
   */
  function setControl(rule, value, event) {
    const entry = sliders[rule];
    const { spec, input, readout } = entry;
    entry.value = value;
    if (value < entry.range.min || value > entry.range.max) {
      const limits = sliderLimits(rule);
      entry.range = {
        min: Math.max(limits.min, Math.min(entry.range.min, value)),
        max: Math.min(limits.max, Math.max(entry.range.max, value)),
        step: entry.range.step,
      };
      applySliderRange(entry, rule);
    }
    input.value = String(value);
    const text = formatRadius(value, entry.range.step, false, rule);
    readout.textContent = text;
    params[spec.field] = value;
    onRadiusChange?.(spec.field, value);
    draw();
    if (isFov(rule)) renderCaption();
    const [px, py] = svgPoint(event);
    dragLabel.textContent = `${SHORT_LABELS[ruleOf(rule)]}${isFov(rule) ? ' FOV' : isWeight(rule) ? ' W' : ''} ${text}`;
    dragLabel.setAttribute('x', Math.max(6, Math.min(SIZE - 70, px + 12)).toFixed(1));
    dragLabel.setAttribute('y', Math.max(14, Math.min(SIZE - 6, py - 12)).toFixed(1));
    dragLabel.setAttribute('fill', colors[ruleOf(rule)]);
    dragLabel.style.display = '';
  }

  // A resize cursor that points along the radius under the pointer.
  const RESIZE_CURSORS = ['ew-resize', 'nesw-resize', 'ns-resize', 'nwse-resize'];
  function resizeCursor(x, y) {
    const angle = (Math.atan2(y, x) + Math.PI) % Math.PI;
    return RESIZE_CURSORS[Math.round(angle / (Math.PI / 4)) % 4];
  }

  svg.addEventListener('pointerdown', (event) => {
    const ringRule = RULES.find((rule) => ringHandles[rule] === event.target);
    if (ringRule) {
      dragging = { mode: 'radius', rule: ringRule, scale };
      setHover(ringRule, true);
      svg.style.cursor = event.target.style.cursor;
      beginDrag(event);
      return;
    }
    const weightRule = RULES.find((rule) => weightKnobs[rule].handle === event.target);
    if (weightRule) {
      dragging = { mode: 'weight', rule: weightRule, fit: arrowFit };
      beginDrag(event);
      return;
    }
    const fovRule = RULES.find(
      (rule) => fovEdgeHandles[rule] === event.target || fovKnobs[rule].handle === event.target
    );
    if (fovRule) {
      dragging = { mode: 'fov', rule: fovRule };
      beginDrag(event);
      return;
    }
    const headingFish = neighbors.find((item) => item.headingHandle === event.target);
    if (headingFish) {
      dragging = { fish: headingFish, mode: 'heading' };
      headingFish.swayGain = 0;
      [headingFish.x, headingFish.y] = headingFish.anchor;
      hasInteracted = true;
      updateDragHint();
      svg.classList.add('is-dragging');
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      draw();
      return;
    }
    const fish = neighbors.find((item) => item.handle === event.target);
    if (!fish) return;
    dragging = { fish, mode: 'move' };
    fish.swayGain = 0;
    hasInteracted = true;
    updateDragHint();
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
    draw();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging) {
      const ring = RULES.find((rule) => ringHandles[rule] === event.target);
      if (ring) event.target.style.cursor = resizeCursor(...worldPoint(event));
      return;
    }
    const [x, y] = worldPoint(event);
    if (dragging.mode === 'radius') {
      const spec = RADIUS_SLIDERS[dragging.rule];
      // Never past the frame: the scale is held while dragging.
      const limit = Math.min(spec.hardMax, (CENTER - 4) / scale);
      const raw = Math.max(spec.min, Math.min(limit, Math.hypot(x, y)));
      setControl(dragging.rule, Number((Math.round(raw / spec.step) * spec.step).toFixed(3)), event);
      return;
    }
    if (dragging.mode === 'weight') {
      const dir = arrowDirs[dragging.rule];
      if (!dir) return;
      const [px, py] = svgPoint(event);
      // Distance along the arrow, in screen pixels, as a weight. The tip
      // stays inside the frame.
      const along = (px - CENTER) * dir[0] + (CENTER - py) * dir[1];
      const spec = RADIUS_SLIDERS[`${dragging.rule}Weight`];
      const perWeight = WEIGHT_TO_PX * dragging.fit;
      const limit = Math.min(spec.hardMax, (CENTER - 6) / perWeight);
      const raw = Math.max(0, Math.min(limit, along / perWeight));
      setControl(`${dragging.rule}Weight`, Number((Math.round(raw / spec.step) * spec.step).toFixed(2)), event);
      return;
    }
    if (dragging.mode === 'fov') {
      setControl(`${dragging.rule}Fov`, fovFromEdgeAngle(Math.atan2(y, x)), event);
      return;
    }
    if (dragging.mode === 'heading') {
      const dx = x - dragging.fish.anchor[0];
      const dy = y - dragging.fish.anchor[1];
      if (Math.hypot(dx, dy) > 1e-4) {
        dragging.fish.baseHeading = Math.atan2(dy, dx);
        dragging.fish.heading = dragging.fish.baseHeading;
      }
      draw();
      return;
    }
    const limit = SIZE / 2 / scale;
    dragging.fish.anchor = [Math.max(-limit, Math.min(limit, x)), Math.max(-limit, Math.min(limit, y))];
    [dragging.fish.x, dragging.fish.y] = dragging.fish.anchor;
    draw();
  });
  const release = () => {
    if (!dragging) return;
    dragging = null;
    svg.classList.remove('is-dragging');
    svg.style.cursor = '';
    dragLabel.style.display = 'none';
    setHover(hovered, Boolean(hovered));
    draw();
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);
  syncToggles();

  return {
    element,
    update({ config, school, derived }) {
      const first = params === null;
      const form = params?.cohesionForm;
      const previousFov = RULES.map((rule) => params?.[`${rule}Fov`]).join();
      const modeChanged = radiusMode !== config.perception.radiusMode;
      radiusMode = config.perception.radiusMode;
      latestSchoolCount = school.count ?? latestSchoolCount;
      params = {
        separationRadius: derived.separationRadius,
        alignmentRadius: derived.alignmentRadius,
        cohesionRadius: derived.cohesionRadius,
        topSpeed: effectiveMaxSpeed(config, school),
        cruiseSpeed: school.cruiseSpeed * sustainedSpeedScale(config, school),
        maxForce: config.locomotion.maxForce,
        separationForm: config.perception.separationFalloff,
        cohesionForm: config.perception.cohesionFalloff,
        separationFov: school.separationFov ?? 360,
        alignmentFov: school.alignmentFov ?? 360,
        cohesionFov: school.cohesionFov ?? 360,
        neighborLimit: config.perception.neighborLimit ?? 0,
        separationWeight: school.separationWeight,
        alignmentWeight: school.alignmentWeight,
        cohesionWeight: school.cohesionWeight,
      };
      for (const rule of CONTROLS) {
        const entry = sliders[rule];
        const { input, readout, spec } = entry;
        const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
        if (rule === 'cohesion' && modeChanged) {
          entry.range = initialSliderRange(rule);
        }
        const value =
          isFov(rule)
            ? (school[rule] ?? 360)
            : isWeight(rule)
              ? school[rule]
              : isNeighbors
              ? school.targetNeighbors
              : derived[spec.field];
        entry.value = value;
        const limits = sliderLimits(rule);
        // If an edit from the right panel moved the value outside this zoomed
        // window, widen the window back out to include it.
        if (value < entry.range.min || value > entry.range.max) {
          entry.range = {
            min: Math.max(limits.min, Math.min(entry.range.min, value)),
            max: Math.min(limits.max, Math.max(entry.range.max, value)),
            step: limits.step,
          };
        }
        applySliderRange(entry, rule);
        // A value being dragged on the figure is the source of truth until
        // the drag ends; the 150 ms poll would otherwise pull the slider back.
        if (document.activeElement !== input && !draggingControl(rule)) {
          input.value = String(value);
          readout.textContent = formatRadius(value, entry.range.step, isNeighbors, rule);
        }
      }
      const fovs = RULES.map((rule) => params[`${rule}Fov`]).join();
      if (first || params.cohesionForm !== form || fovs !== previousFov) syncToggles();
      // The rules start on, so their panel folders (and tank spheres) open
      // with them on the first update, when the panel exists.
      if (first) onRulesChange?.(RULES.filter((name) => shown[name]), null);
    },
    /** Clicking a rule's symbol in the formulas switches its layer on. */
    highlight(path) {
      const rule = RULES.find((name) => RULE_PATHS[name].includes(path));
      if (rule && !shown[rule]) {
        shown[rule] = true;
        syncToggles();
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
    },
  };
}
