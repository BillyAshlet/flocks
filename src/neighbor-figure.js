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

const SVG = 'http://www.w3.org/2000/svg';
const SIZE = 300;
const CENTER = SIZE / 2;
// The view is framed on the largest circle among the layers that are on,
// when a layer is switched; separation's circle is a fifth of cohesion's and
// was lost in the middle of a frame sized for cohesion. Between switches the
// scale holds, as in the turn figure: a slider that widens a radius has to
// make its circle grow, even past the edge.
const FRAME_FILL = 0.82;
const WEIGHT_TO_PX = 70;
const FISH_LENGTH = 15;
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
// What each layer shows, said under the figure while that layer is on.
const CAPTIONS = {
  separation: () =>
    'Separation: only neighbors inside the purple circle count. Each pushes the fish away along the line between them, and a closer one counts more (the width of its line). The arrow is the direction they add up to, as long as the separation weight.',
  alignment: () =>
    'Alignment: every neighbor inside the green circle counts the same. The arrow points along the average of their headings (the small green arrows), as long as the alignment weight.',
  cohesion: (form) =>
    form === 'inverse'
      ? 'Cohesion: neighbors inside the teal circle pull the fish toward their center (the dot). A closer one weighs more in that center (the width of its line). The arrow points at the dot, as long as the cohesion weight.'
      : 'Cohesion: neighbors inside the teal circle pull the fish toward their plain center (the dot); each counts the same. The arrow points at the dot, as long as the cohesion weight.',
};

const unit = ([x, y]) => {
  const length = Math.hypot(x, y);
  return length > EPSILON ? [x / length, y / length] : null;
};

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

function fishPath(sx, sy, heading) {
  const cos = Math.cos(heading);
  const sin = -Math.sin(heading);
  const point = (along, across) =>
    `${(sx + along * cos - across * sin).toFixed(1)} ${(sy + along * sin + across * cos).toFixed(1)}`;
  // A body and a forked tail, so a fish is not read as one of the arrows.
  const h = FISH_LENGTH / 2;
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

export function createNeighborFigure() {
  const element = document.createElement('figure');
  element.className = 'neighbor-figure';
  const colors = Object.fromEntries(RULES.map((rule) => [rule, MECHANISMS[rule].color]));

  // One switch per rule; any number may be on.
  const shown = { separation: true, alignment: false, cohesion: false };
  const toggles = document.createElement('div');
  toggles.className = 'layer-toggles';
  const buttons = {};
  for (const rule of RULES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = LABELS[rule];
    button.style.setProperty('--mech-color', colors[rule]);
    button.addEventListener('click', () => {
      shown[rule] = !shown[rule];
      syncToggles();
    });
    buttons[rule] = button;
    toggles.append(button);
  }

  const svg = svgNode('svg', {
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    role: 'img',
    'aria-label':
      'One fish seen from above with a few neighbors that can be dragged; each rule that is switched on draws its radius, what it reads from the neighbors, and its arrow.',
  });
  const caption = document.createElement('figcaption');
  element.append(toggles, svg, caption);

  // Each rule's layer: its circle and its marks under the fish, its arrow
  // over them.
  const under = {};
  const over = {};
  const circles = {};
  const arrows = {};
  for (const rule of RULES) {
    under[rule] = svgNode('g');
    over[rule] = svgNode('g');
    circles[rule] = svgNode('circle', {
      cx: CENTER,
      cy: CENTER,
      fill: colors[rule],
      'fill-opacity': 0.06,
      stroke: colors[rule],
      'stroke-width': 1.2,
      'stroke-dasharray': '4 3',
    });
    under[rule].append(circles[rule]);
    arrows[rule] = arrowNodes(colors[rule], 3);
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

  const neighborLayer = svgNode('g');
  const focal = svgNode('path', { d: fishPath(CENTER, CENTER, 0), fill: 'currentColor' });
  svg.append(
    under.cohesion,
    under.alignment,
    under.separation,
    neighborLayer,
    over.cohesion,
    over.alignment,
    over.separation,
    focal
  );

  const neighbors = START.map(([x, y], index) => {
    const fish = {
      x,
      y,
      anchor: [x, y],
      swayGain: 1,
      phase: index * 1.7,
      baseHeading: 0.5 * Math.sin(index * 2.3) + (index % 3 === 0 ? 0.4 : -0.2),
      heading: 0,
      body: svgNode('path', { fill: 'currentColor' }),
      lines: {
        separation: svgNode('line', { stroke: colors.separation, 'stroke-linecap': 'round', 'stroke-opacity': 0.6 }),
        cohesion: svgNode('line', { stroke: colors.cohesion, 'stroke-linecap': 'round', 'stroke-opacity': 0.6 }),
      },
      // The heading alignment reads from this fish.
      headingArrow: arrowNodes(colors.alignment, 1.2),
      // A bigger, invisible circle to grab, so a small fish is easy to hit.
      handle: svgNode('circle', { r: 14, fill: 'transparent', class: 'neighbor-handle' }),
    };
    under.separation.append(fish.lines.separation);
    under.cohesion.append(fish.lines.cohesion);
    fish.headingArrow.line.setAttribute('stroke-opacity', 0.75);
    fish.headingArrow.head.setAttribute('fill-opacity', 0.75);
    under.alignment.append(fish.headingArrow.line, fish.headingArrow.head);
    neighborLayer.append(fish.body, fish.handle);
    return fish;
  });

  let params = null;
  let weights = { separation: 0, alignment: 0, cohesion: 0 };
  let dragging = null;
  let scale = 185;

  function frameView() {
    if (!params) return;
    const on = RULES.filter((rule) => shown[rule]);
    const largest = Math.max(...(on.length ? on : RULES).map((rule) => params[`${rule}Radius`]));
    if (largest > 0) scale = (FRAME_FILL * CENTER) / largest;
  }

  function syncToggles() {
    frameView();
    for (const rule of RULES) {
      buttons[rule].setAttribute('aria-pressed', String(shown[rule]));
      under[rule].style.display = shown[rule] ? '' : 'none';
      over[rule].style.display = shown[rule] ? '' : 'none';
    }
    caption.replaceChildren();
    const on = RULES.filter((rule) => shown[rule]);
    if (!on.length) {
      caption.append(paragraph('Switch on a rule above to see what it does.'));
    }
    for (const rule of on) caption.append(paragraph(CAPTIONS[rule](params?.cohesionForm)));
    caption.append(
      paragraph('Drag a neighbor. An arrow turns as the neighbors move, but never grows longer: only its weight sets its length.', 'hint')
    );
  }
  function paragraph(text, className) {
    const node = document.createElement('p');
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function draw() {
    if (!params) return;
    for (const rule of RULES) circles[rule].setAttribute('r', params[`${rule}Radius`] * scale);
    const result = ruleDirections(
      neighbors.map((fish) => ({ x: fish.anchor[0], y: fish.anchor[1], heading: fish.baseHeading })),
      params
    );
    neighbors.forEach((fish, index) => {
      const share = result.shares[index];
      const [sx, sy] = toScreen(fish.x, fish.y, scale);
      fish.body.setAttribute('d', fishPath(sx, sy, fish.heading));
      fish.handle.setAttribute('cx', sx);
      fish.handle.setAttribute('cy', sy);
      // A fish no layer that is on reads from is drawn faint.
      const read = RULES.some((rule) => shown[rule] && share[rule] > 0);
      fish.body.setAttribute('fill-opacity', read ? 0.75 : 0.18);
      // With both on, the two kinds of line sit side by side.
      const both = shown.separation && shown.cohesion;
      const direction = unit([sx - CENTER, sy - CENTER]) ?? [1, 0];
      const across = [-direction[1] * 1.6, direction[0] * 1.6];
      [['separation', 1], ['cohesion', -1]].forEach(([rule, side]) => {
        const line = fish.lines[rule];
        const width = share[rule] * 10;
        line.style.display = width > 0.05 ? '' : 'none';
        const offset = both ? side : 0;
        line.setAttribute('x1', CENTER + across[0] * offset);
        line.setAttribute('y1', CENTER + across[1] * offset);
        line.setAttribute('x2', sx + across[0] * offset);
        line.setAttribute('y2', sy + across[1] * offset);
        line.setAttribute('stroke-width', Math.max(width, 0.8).toFixed(2));
      });
      const heading = [Math.cos(fish.baseHeading), Math.sin(fish.baseHeading)];
      const nose = [sx + heading[0] * FISH_LENGTH * 0.5, sy - heading[1] * FISH_LENGTH * 0.5];
      placeArrow(fish.headingArrow, share.alignment > 0 ? heading : null, 18, nose[0], nose[1], 6);
    });
    for (const rule of RULES) {
      placeArrow(arrows[rule], result[rule], weights[rule] * WEIGHT_TO_PX);
    }
    const center = result.cohesionCenter;
    centerDot.style.display = center ? '' : 'none';
    if (center) {
      const [cx, cy] = toScreen(center[0], center[1], scale);
      centerDot.setAttribute('cx', cx);
      centerDot.setAttribute('cy', cy);
    }
  }

  // A slow sway, so the arrows move by themselves until the reader grabs a
  // fish. A held fish stays put.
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
      fish.heading = fish.baseHeading + fish.swayGain * SWAY_TURN * Math.sin(0.3 * t + fish.phase);
      if (fish === dragging) continue;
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
    const fish = neighbors.find((item) => item.handle === event.target);
    if (!fish) return;
    dragging = fish;
    fish.swayGain = 0;
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const limit = SIZE / 2 / scale;
    const [x, y] = worldPoint(event);
    dragging.anchor = [Math.max(-limit, Math.min(limit, x)), Math.max(-limit, Math.min(limit, y))];
    [dragging.x, dragging.y] = dragging.anchor;
    draw();
  });
  const release = () => {
    dragging = null;
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);
  syncToggles();

  return {
    element,
    update({ config, school, derived }) {
      const first = params === null;
      const form = params?.cohesionForm;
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
