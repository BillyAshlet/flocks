/**
 * Tier 1's wall figure: one fish near a corner of the tank, seen from above.
 * It casts a ray ahead; if the ray reaches a wall, it tries headings turned
 * one angle step further at a time, left then right, until a ray is clear,
 * and steers that way, harder the closer the wall.
 *
 * The search is the engine's (experiment-simulation.js: _lookAhead), redone
 * in 2D: the yaw sweep only. In the tank, when no turn to either side is
 * clear, the fish tries pitching up or down and at last heads for the tank
 * center; seen from above those do not show.
 *
 * Its sliders and handles set the same parameters the tank runs on.
 */

import { MECHANISMS } from './mechanisms.js';
import { arrowNodes, fishPath, placeArrow, svgNode } from './neighbor-figure.js';

const SIZE = 300;
const CENTER = SIZE / 2;
const EPSILON = 1e-9;
// Fixed framing: about 0.7 m across, so the default look-ahead (0.23 m)
// reads at a third of the frame.
const SCALE = 420;
const WEIGHT_TO_PX = 40;
const FISH_LENGTH = 20;
// The two walls of the corner, in meters from the frame center: right and top.
const WALL_X = 0.24;
const WALL_Y = 0.2;

/** Distance along a ray from (x, y) in direction (dx, dy) to the first wall, or Infinity. */
export function rayToWalls(x, y, dx, dy, walls) {
  let t = Infinity;
  if (dx > EPSILON) t = Math.min(t, (walls.maxX - x) / dx);
  if (dx < -EPSILON) t = Math.min(t, (walls.minX - x) / dx);
  if (dy > EPSILON) t = Math.min(t, (walls.maxY - y) / dy);
  if (dy < -EPSILON) t = Math.min(t, (walls.minY - y) / dy);
  return Math.max(0, t);
}

/**
 * The engine's wall search for a fish at (x, y) heading `heading` (radians,
 * counterclockwise from +x), inside `walls` (already moved in by the wall
 * margin). Returns
 *   hit       distance at which the ahead ray meets a wall, or Infinity
 *   urgency   1 - hit / lookAhead (0 when clear)
 *   tries     every heading tried, in order: { angle, hit, clear }
 *   escape    the first clear heading's angle (absolute), or null
 */
export function wallAvoidance(fish, walls, { lookAhead, angleStep }) {
  const cast = (angle) => {
    const t = rayToWalls(fish.x, fish.y, Math.cos(angle), Math.sin(angle), walls);
    return t <= lookAhead ? t : Infinity;
  };
  const hit = lookAhead > 0 ? cast(fish.heading) : Infinity;
  if (hit === Infinity) return { hit, urgency: 0, tries: [], escape: null };
  const step = (Math.max(1, angleStep) * Math.PI) / 180;
  const count = Math.ceil(Math.PI / step);
  const tries = [];
  let escape = null;
  for (let k = 1; k <= count && escape === null; k += 1) {
    // Left (counterclockwise from above) first, then right, as in the engine.
    for (const side of [1, -1]) {
      const angle = fish.heading + side * k * step;
      const t = cast(angle);
      tries.push({ angle, hit: t, clear: t === Infinity });
      if (t === Infinity) {
        escape = angle;
        break;
      }
    }
  }
  return { hit, urgency: 1 - hit / lookAhead, tries, escape };
}

const ROWS = [
  { key: 'lookAhead', tag: 'ℓ', label: 'look-ahead', path: 'locomotion.avoidanceLookAhead', min: 0.02, max: 1, step: 0.01, unit: ' m' },
  { key: 'angleStep', tag: 'θ', label: 'angle step', path: 'locomotion.avoidanceAngleStep', min: 1, max: 90, step: 1, degrees: true },
  { key: 'weight', tag: 'W', label: 'wall weight', path: 'locomotion.avoidanceWeight', min: 0, max: 8, step: 0.05 },
];

export function createWallFigure({ onParamChange, onParamReset } = {}) {
  const color = MECHANISMS.walls.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure wall-figure';

  const controls = document.createElement('div');
  controls.className = 'radius-controls';
  const rows = {};
  let params = null;
  let dragging = null;
  const fish = { x: 0.03, y: 0, heading: 0.3 };

  const format = (row, value) =>
    !Number.isFinite(value) ? '—' : row.degrees ? `${Math.round(value)}°` : `${value.toFixed(2)}${row.unit ?? ''}`;

  for (const row of ROWS) {
    const line = document.createElement('div');
    line.className = 'radius-row';
    line.style.setProperty('--mech-color', color);
    const tag = document.createElement('span');
    tag.className = 'radius-tag';
    tag.textContent = row.tag;
    tag.title = row.label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(row.min);
    input.max = String(row.max);
    input.step = String(row.step);
    input.setAttribute('aria-label', row.label);
    const readout = document.createElement('span');
    readout.className = 'radius-value';
    const tools = document.createElement('div');
    tools.className = 'radius-tools';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'radius-btn';
    reset.textContent = '↺';
    reset.title = 'Reset to this tier’s value';
    reset.addEventListener('click', () => {
      const value = onParamReset?.(row.path);
      if (Number.isFinite(value)) setLocal(row, value);
    });
    tools.append(reset);
    input.addEventListener('input', () => setValue(row, Number(input.value)));
    line.append(tag, input, readout, tools);
    controls.append(line);
    rows[row.key] = { row, input, readout };
  }

  function setLocal(row, value) {
    if (!params) return;
    params[row.key] = value;
    const entry = rows[row.key];
    if (document.activeElement !== entry.input) entry.input.value = String(value);
    entry.readout.textContent = format(row, value);
    draw();
  }
  function setValue(row, value) {
    setLocal(row, value);
    onParamChange?.(row.path, value);
  }

  const hint = document.createElement('p');
  hint.className = 'drag-hint';
  hint.textContent = 'Drag the fish to move it · its tip to turn it · the ray’s end to set the look-ahead · the arrow tip to set the weight';
  const svg = svgNode('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, role: 'img' });
  svg.setAttribute('aria-label', 'A fish near a corner of the tank casting a ray ahead and the headings it tries until one is clear');
  const caption = document.createElement('figcaption');
  element.append(controls, hint, svg, caption);

  const toScreen = (x, y) => [CENTER + x * SCALE, CENTER - y * SCALE];
  const uid = `wf${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgNode('defs');
  const hatch = svgNode('pattern', { id: `${uid}-wall`, patternUnits: 'userSpaceOnUse', width: 6, height: 6, patternTransform: 'rotate(45)' });
  hatch.append(svgNode('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: color, 'stroke-width': 1.2, 'stroke-opacity': 0.45 }));
  defs.append(hatch);
  const plate = svgNode('rect', { x: 0.5, y: 0.5, width: SIZE - 1, height: SIZE - 1, rx: 14, class: 'nf-plate', 'pointer-events': 'none' });
  const wallShape = svgNode('path', { fill: `url(#${uid}-wall)`, stroke: color, 'stroke-width': 2, 'pointer-events': 'none' });
  const marginLine = svgNode('path', { fill: 'none', stroke: color, 'stroke-width': 1, 'stroke-dasharray': '2 3', 'stroke-opacity': 0.7, 'pointer-events': 'none' });
  const triesLayer = svgNode('g', { 'pointer-events': 'none' });
  const aheadRay = svgNode('line', { stroke: color, 'stroke-width': 1.6 });
  const hitDot = svgNode('circle', { r: 3.2, fill: color });
  const rayKnob = svgNode('g', { class: 'fov-knob' });
  const rayDot = svgNode('circle', { r: 4, fill: 'var(--paper, #fff)', stroke: color, 'stroke-width': 1.6, class: 'fov-knob-dot', 'pointer-events': 'none' });
  const rayHandle = svgNode('circle', { r: 11, fill: 'transparent', class: 'fov-handle' });
  rayKnob.append(rayDot, rayHandle);
  const escapeArrow = arrowNodes(color, 3);
  const weightKnob = svgNode('g', { class: 'fov-knob' });
  const weightDot = svgNode('circle', { r: 3.6, fill: color, stroke: 'var(--paper, #fff)', 'stroke-width': 1.4, class: 'fov-knob-dot', 'pointer-events': 'none' });
  const weightHandle = svgNode('circle', { r: 11, fill: 'transparent', class: 'weight-handle' });
  weightKnob.append(weightDot, weightHandle);
  const body = svgNode('path', { fill: '#111', stroke: 'var(--paper, #fff)', 'stroke-width': 1, 'pointer-events': 'none' });
  const bodyHandle = svgNode('circle', { r: 14, fill: 'transparent', class: 'neighbor-handle' });
  const headDot = svgNode('circle', { r: 3.4, fill: 'var(--paper, #fff)', stroke: '#7a7368', 'stroke-width': 1.3, 'pointer-events': 'none' });
  const headHandle = svgNode('circle', { r: 10, fill: 'transparent', class: 'heading-handle' });
  const wallLabel = svgNode('text', { class: 'nf-label', fill: color });
  wallLabel.textContent = 'tank wall';
  svg.append(defs, plate, wallShape, marginLine, triesLayer, aheadRay, escapeArrow.line, escapeArrow.head, hitDot, body, bodyHandle, headDot, headHandle, rayKnob, weightKnob, wallLabel);

  // The walls the ray stops at: the tank wall moved in by the wall margin.
  const walls = () => {
    const m = params?.margin ?? 0;
    return { maxX: WALL_X - m, maxY: WALL_Y - m, minX: -10, minY: -10 };
  };

  function draw() {
    if (!params) return;
    // Walls: the solid tank wall and, inside it, the dotted line where rays
    // stop (the wall margin).
    const [wx, wy] = toScreen(WALL_X, WALL_Y);
    wallShape.setAttribute('d', `M ${wx} ${SIZE} L ${wx} ${wy} L 0 ${wy} L 0 0 L ${SIZE} 0 L ${SIZE} ${SIZE} Z`);
    const w = walls();
    const [mx, my] = toScreen(w.maxX, w.maxY);
    marginLine.setAttribute('d', `M ${mx} ${SIZE} L ${mx} ${my} L 0 ${my}`);
    wallLabel.setAttribute('x', 14);
    wallLabel.setAttribute('y', (wy - 6).toFixed(1));

    const result = wallAvoidance(fish, w, params);
    const [fx, fy] = toScreen(fish.x, fish.y);
    body.setAttribute('d', fishPath(fx, fy, fish.heading, FISH_LENGTH));
    bodyHandle.setAttribute('cx', fx);
    bodyHandle.setAttribute('cy', fy);
    const nose = [fx + Math.cos(fish.heading) * FISH_LENGTH * 0.5, fy - Math.sin(fish.heading) * FISH_LENGTH * 0.5];

    // The ahead ray, to the look-ahead or to where it meets the wall.
    const reach = Math.min(params.lookAhead, result.hit);
    const end = toScreen(fish.x + Math.cos(fish.heading) * reach, fish.y + Math.sin(fish.heading) * reach);
    aheadRay.setAttribute('x1', fx);
    aheadRay.setAttribute('y1', fy);
    aheadRay.setAttribute('x2', end[0]);
    aheadRay.setAttribute('y2', end[1]);
    aheadRay.setAttribute('stroke-opacity', result.hit === Infinity ? 0.35 : 0.95);
    hitDot.style.display = result.hit === Infinity ? 'none' : '';
    hitDot.setAttribute('cx', end[0]);
    hitDot.setAttribute('cy', end[1]);
    // The knob sits at the full look-ahead, whether or not the ray hits.
    const [kx, ky] = toScreen(fish.x + Math.cos(fish.heading) * params.lookAhead, fish.y + Math.sin(fish.heading) * params.lookAhead);
    for (const node of [rayDot, rayHandle]) {
      node.setAttribute('cx', kx.toFixed(1));
      node.setAttribute('cy', ky.toFixed(1));
    }
    const head = [nose[0] + Math.cos(fish.heading) * 10, nose[1] - Math.sin(fish.heading) * 10];
    for (const node of [headDot, headHandle]) {
      node.setAttribute('cx', head[0].toFixed(1));
      node.setAttribute('cy', head[1].toFixed(1));
    }

    // Every heading tried, numbered in order: blocked ones end at the wall.
    triesLayer.replaceChildren();
    result.tries.forEach((attempt, index) => {
      const length = attempt.clear ? params.lookAhead : attempt.hit;
      const [tx, ty] = toScreen(fish.x + Math.cos(attempt.angle) * length, fish.y + Math.sin(attempt.angle) * length);
      triesLayer.append(
        svgNode('line', {
          x1: fx,
          y1: fy,
          x2: tx,
          y2: ty,
          stroke: attempt.clear ? '#3f7d4a' : color,
          'stroke-width': attempt.clear ? 1.6 : 1,
          'stroke-opacity': attempt.clear ? 0.95 : 0.45,
          'stroke-dasharray': attempt.clear ? '' : '3 2',
        })
      );
      const label = svgNode('text', { x: tx + (tx - fx) * 0.08, y: ty + (ty - fy) * 0.08 + 3, 'text-anchor': 'middle', class: 'wall-try-label' });
      label.textContent = String(index + 1);
      label.setAttribute('fill', attempt.clear ? '#3f7d4a' : color);
      triesLayer.append(label);
    });

    // The escape force: weight x (1 + 2u) along the first clear heading.
    const strength = params.weight * (1 + 2 * result.urgency);
    const length = strength * WEIGHT_TO_PX;
    const dir = result.escape === null ? null : [Math.cos(result.escape), Math.sin(result.escape)];
    placeArrow(escapeArrow, dir, length, fx, fy, 9);
    weightKnob.style.display = dir ? '' : 'none';
    if (dir) {
      const tip = [fx + dir[0] * length, fy - dir[1] * length];
      for (const node of [weightDot, weightHandle]) {
        node.setAttribute('cx', tip[0].toFixed(1));
        node.setAttribute('cy', tip[1].toFixed(1));
      }
    }
    renderCaption(result, strength);
  }

  let lastCaption = '';
  function renderCaption(result, strength) {
    const lines =
      result.hit === Infinity
        ? [
            `The ray ahead (${params.lookAhead.toFixed(2)} m) reaches no wall, so the walls do nothing. Turn or move the fish toward the corner.`,
          ]
        : [
            `The ray ahead meets the wall at ${result.hit.toFixed(2)} m of its ${params.lookAhead.toFixed(2)} m, so urgency u = ${result.urgency.toFixed(2)}. The fish tries headings ${Math.round(params.angleStep)}° apart, left then right, in the numbered order; ${
              result.escape === null
                ? 'none is clear to either side, so in the tank it would try pitching up or down, then head for the center.'
                : `try ${result.tries.length} is the first that is clear (green), and it steers that way with weight × (1 + 2u) = ${strength.toFixed(2)}.`
            }`,
          ];
    lines.push('Rays stop at the dotted line, the wall margin, just inside the wall.');
    const text = lines.join('\n');
    if (text === lastCaption) return;
    lastCaption = text;
    caption.replaceChildren(
      ...lines.map((line, i) => Object.assign(document.createElement('p'), { textContent: line, className: i ? 'hint' : '' }))
    );
  }

  const toWorld = (event) => {
    const box = svg.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * SIZE;
    const sy = ((event.clientY - box.top) / box.height) * SIZE;
    return { sx, sy, x: (sx - CENTER) / SCALE, y: (CENTER - sy) / SCALE };
  };
  svg.addEventListener('pointerdown', (event) => {
    const modes = new Map([
      [bodyHandle, 'move'],
      [headHandle, 'heading'],
      [rayHandle, 'look'],
      [weightHandle, 'weight'],
    ]);
    const mode = modes.get(event.target);
    if (!mode) return;
    dragging = { mode };
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging || !params) return;
    const { sx, sy, x, y } = toWorld(event);
    const w = walls();
    if (dragging.mode === 'move') {
      fish.x = Math.max(-CENTER / SCALE + 0.02, Math.min(w.maxX - 0.01, x));
      fish.y = Math.max(-CENTER / SCALE + 0.02, Math.min(w.maxY - 0.01, y));
      draw();
    } else if (dragging.mode === 'heading') {
      if (Math.hypot(x - fish.x, y - fish.y) > 1e-4) fish.heading = Math.atan2(y - fish.y, x - fish.x);
      draw();
    } else if (dragging.mode === 'look') {
      const row = rows.lookAhead.row;
      const along = (x - fish.x) * Math.cos(fish.heading) + (y - fish.y) * Math.sin(fish.heading);
      const value = Math.max(row.min, Math.min(row.max, Math.round(along / row.step) * row.step));
      setValue(row, Number(value.toFixed(2)));
    } else if (dragging.mode === 'weight') {
      const result = wallAvoidance(fish, w, params);
      if (result.escape === null) return;
      const [fx, fy] = toScreen(fish.x, fish.y);
      const along = (sx - fx) * Math.cos(result.escape) + (fy - sy) * Math.sin(result.escape);
      const row = rows.weight.row;
      const raw = Math.max(0, along / WEIGHT_TO_PX / (1 + 2 * result.urgency));
      setValue(row, Number(Math.min(row.max, Math.round(raw / row.step) * row.step).toFixed(2)));
    }
  });
  const release = () => {
    dragging = null;
    svg.classList.remove('is-dragging');
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  return {
    element,
    update(state) {
      const config = state?.config;
      if (!config) return;
      const first = params === null;
      params = {
        lookAhead: config.locomotion.avoidanceLookAhead,
        angleStep: config.locomotion.avoidanceAngleStep,
        weight: config.locomotion.avoidanceWeight,
        margin: config.tank.wallMargin ?? 0,
      };
      for (const { row, input, readout } of Object.values(rows)) {
        if (document.activeElement === input) continue;
        input.value = String(params[row.key]);
        readout.textContent = format(row, params[row.key]);
      }
      if (first || !dragging) draw();
    },
    highlight() {},
  };
}
