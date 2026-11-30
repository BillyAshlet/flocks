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
const LABELS = { separation: 'Separation', alignment: 'Alignment', cohesion: 'Cohesion' };
const SHORT_LABELS = { separation: 'Sep', alignment: 'Ali', cohesion: 'Coh' };
const RADIUS_SLIDERS = {
  separation: { field: 'separationRadius', min: 0.01, max: 0.8, hardMax: 2.0, step: 0.005 },
  alignment: { field: 'alignmentRadius', min: 0.01, max: 1.2, hardMax: 2.0, step: 0.005 },
  cohesion: { field: 'cohesionRadius', min: 0.01, max: 2.0, hardMax: 2.0, step: 0.005 },
};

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

/** How much one neighbor at distance d adds to separation, as in the engine. */
export function separationFalloff(form, distance, radius) {
  if (form === 'linear') return 1 - distance / radius;
  if (form === 'invlog') return Math.log(radius / distance);
  return 1 / distance;
}

/**
 * The three rules for a fish at the origin. `neighbors` are {x, y, heading}.
 * Returns each rule's direction (or null with no neighbor in range) and each
 * neighbor's share of it, summing to 1 over the neighbors in range.
 */
export function ruleDirections(neighbors, params) {
  const { separationRadius, alignmentRadius, cohesionRadius, separationForm, cohesionForm } = params;
  const soft = cohesionRadius * 0.15;
  const s = [0, 0];
  const a = [0, 0];
  const c = [0, 0];
  let cohesionTotal = 0;
  const raw = neighbors.map(({ x, y, heading }) => {
    const d = Math.max(Math.hypot(x, y), EPSILON);
    const entry = { separation: 0, alignment: 0, cohesion: 0 };
    if (d < separationRadius) {
      const g = separationFalloff(separationForm, d, separationRadius);
      s[0] -= (x / d) * g;
      s[1] -= (y / d) * g;
      entry.separation = g;
    }
    if (d < alignmentRadius) {
      a[0] += Math.cos(heading);
      a[1] += Math.sin(heading);
      entry.alignment = 1;
    }
    if (d < cohesionRadius) {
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
  };
}

function svgNode(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

// World y points up; the screen's points down.
const toScreen = (x, y, scale) => [CENTER + x * scale, CENTER - y * scale];

function fishPath(sx, sy, heading, length = FISH_LENGTH) {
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

function arrowNodes(color, width = 2.5) {
  const line = svgNode('line', { stroke: color, 'stroke-width': width, 'stroke-linecap': 'round' });
  const head = svgNode('path', { fill: color });
  return { line, head };
}

/** An arrow from screen point (x, y) along a world direction. */
function placeArrow({ line, head }, direction, length, x = CENTER, y = CENTER, tip = 8) {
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

export function createNeighborFigure({ onRulesChange, onRadiusChange, onRadiusReset } = {}) {
  const element = document.createElement('figure');
  element.className = 'neighbor-figure';
  const colors = Object.fromEntries(RULES.map((rule) => [rule, MECHANISMS[rule].color]));

  // One switch per rule; starts all off to match the closed panel folders.
  const shown = { separation: false, alignment: false, cohesion: false };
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

  function formatRadius(value, step, isNeighbors) {
    if (isNeighbors) return `k=${Math.round(value)}`;
    return step < 0.005 ? value.toFixed(3) : value.toFixed(2);
  }

  function applySliderRange(entry, rule) {
    const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
    entry.input.min = String(entry.range.min);
    entry.input.max = String(entry.range.max);
    entry.input.step = String(entry.range.step);
    const title = isNeighbors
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

  for (const rule of RULES) {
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

    const spec = RADIUS_SLIDERS[rule];
    const sliderRow = document.createElement('div');
    sliderRow.className = 'radius-row';
    sliderRow.style.setProperty('--mech-color', colors[rule]);
    sliderRow.hidden = true;
    const tag = document.createElement('span');
    tag.className = 'radius-tag';
    tag.textContent = SHORT_LABELS[rule];
    const input = document.createElement('input');
    input.type = 'range';
    input.setAttribute('aria-label', `${LABELS[rule]} radius`);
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
      readout.textContent = formatRadius(value, entry.range.step, isNeighbors);
      if (isNeighbors) {
        onRadiusChange?.('targetNeighbors', Math.round(value));
      } else {
        // Update the figure immediately instead of waiting for the 150 ms paper poll.
        if (params) {
          params[spec.field] = value;
          draw();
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
      readout.textContent = formatRadius(entry.value, entry.range.step, isNeighbors);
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
        readout.textContent = formatRadius(restored, entry.range.step, isNeighbors);
        if (!isNeighbors && params) {
          params[spec.field] = restored;
          draw();
        }
      }
    };
    tools.append(
      makeMiniButton('↺', 'Reset to default value and range', reset),
      makeMiniButton('+', 'Narrow the range around the current value', () => zoom(0.5)),
      makeMiniButton('−', 'Widen the range around the current value', () => zoom(2))
    );

    sliderRow.append(tag, input, readout, tools);

    buttons[rule] = button;
    sliders[rule] = entry;
    radiusControls.append(sliderRow);
  }

  const dragHint = document.createElement('p');
  dragHint.className = 'drag-hint';

  const svg = svgNode('svg', {
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    role: 'img',
    'aria-label':
      'One fish seen from above with a few neighbors that can be dragged; each rule that is switched on draws its radius, what it reads from the neighbors, and its arrow.',
  });
  const caption = document.createElement('figcaption');
  element.append(toggles, radiusControls, dragHint, svg, caption);

  // Each rule's layer: its circle and drag-only weight lines under the fish,
  // its arrow over them. Non-interactive layers never steal clicks from handles
  // or controls outside the SVG.
  const under = {};
  const over = {};
  const circles = {};
  const arrows = {};
  for (const rule of RULES) {
    under[rule] = svgNode('g', { 'pointer-events': 'none' });
    over[rule] = svgNode('g', { 'pointer-events': 'none' });
    circles[rule] = svgNode('circle', {
      cx: CENTER,
      cy: CENTER,
      fill: colors[rule],
      'fill-opacity': 0.045,
      stroke: colors[rule],
      'stroke-width': 1.35,
      'stroke-opacity': 0.8,
    });
    under[rule].append(circles[rule]);
    arrows[rule] = arrowNodes(colors[rule], 2.8);
    over[rule].append(arrows[rule].line, arrows[rule].head);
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
    under.cohesion,
    under.alignment,
    under.separation,
    neighborLayer,
    over.cohesion,
    over.alignment,
    over.separation,
    resultantLayer,
    focal,
    headingControlLayer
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
  let weights = { separation: 0, alignment: 0, cohesion: 0 };
  let dragging = null; // { fish, mode: 'move' | 'heading' }
  let hasInteracted = false;
  let baseScale = 185;
  let scale = 185;

  function updateDragHint() {
    dragHint.textContent = shown.alignment
      ? 'Drag any fish to move it · drag a green tip to turn it'
      : 'Drag any fish to move it';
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
      under[rule].style.display = shown[rule] ? '' : 'none';
      over[rule].style.display = shown[rule] ? '' : 'none';
    }
    headingControlLayer.style.display = shown.alignment ? '' : 'none';
    updateDragHint();
    caption.replaceChildren();
    if (!on.length) {
      caption.append(paragraph('Switch on a rule above to see what it does.'));
    }
    for (const rule of on) caption.append(paragraph(CAPTIONS[rule](params?.cohesionForm)));
    if (on.length >= 2) {
      caption.append(
        paragraph(
          'Black arrow: vector sum of the active rule arrows (dashed lines show how they add; only each rule’s weight sets its arrow’s length).',
          'hint'
        )
      );
    } else {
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
    scale = activeRules.length ? fitViewScale(baseScale, largestActive) : baseScale;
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
    for (const rule of RULES) circles[rule].setAttribute('r', params[`${rule}Radius`] * scale);
    const result = ruleDirections(
      neighbors.map((fish) => ({ x: fish.anchor[0], y: fish.anchor[1], heading: fish.baseHeading })),
      params
    );
    const moving = dragging?.mode === 'move';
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
      const anyOn = activeRules.length > 0;
      const read = !anyOn || RULES.some((rule) => shown[rule] && share[rule] > 0);
      fish.body.setAttribute('fill-opacity', read ? 0.85 : 0.24);
      fish.item.classList.toggle('is-muted', !read);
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

    const active = [];
    for (const rule of RULES) {
      const length = weights[rule] * WEIGHT_TO_PX;
      const dir = result[rule];
      placeArrow(arrows[rule], dir, length);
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
  svg.addEventListener('pointerdown', (event) => {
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
    if (!dragging) return;
    const [x, y] = worldPoint(event);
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
      const modeChanged = radiusMode !== config.perception.radiusMode;
      radiusMode = config.perception.radiusMode;
      latestSchoolCount = school.count ?? latestSchoolCount;
      params = {
        separationRadius: derived.separationRadius,
        alignmentRadius: derived.alignmentRadius,
        cohesionRadius: derived.cohesionRadius,
        separationForm: config.perception.separationFalloff,
        cohesionForm: config.perception.cohesionFalloff,
      };
      weights = {
        separation: school.separationWeight,
        alignment: school.alignmentWeight,
        cohesion: school.cohesionWeight,
      };
      for (const rule of RULES) {
        const entry = sliders[rule];
        const { input, readout, spec } = entry;
        const isNeighbors = rule === 'cohesion' && radiusMode === 'neighbors';
        if (rule === 'cohesion' && modeChanged) {
          entry.range = initialSliderRange(rule);
        }
        const value = isNeighbors ? school.targetNeighbors : derived[spec.field];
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
        if (document.activeElement !== input) input.value = String(value);
        readout.textContent = formatRadius(value, entry.range.step, isNeighbors);
      }
      if (first || params.cohesionForm !== form) syncToggles();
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
