/**
 * Tier 3's hunter figure: one hunter seen from above with a few prey that can
 * be dragged and turned. Like the tier 1 figure it shows one instant, so each
 * part can be checked at a glance: which prey the hunter senses, which one it
 * locks onto, where the lunge aims, and how the arrows add up.
 *
 * The rules are the engine's (experiment-simulation.js: _directedRelation,
 * _resolveLock, _steerFish), redone in 2D for a hunter at the origin facing
 * +x. Two things are left out on purpose: the hunter's own school (its
 * Reynolds rules, damped while locked), and time (a lock held from earlier
 * steps, giving up). The choice drawn is the one a hunter with no lock yet
 * would make this step.
 *
 * Its sliders and handles set the same parameters the tank runs on: the
 * hunter's own radii and hunting view cone, and the global hunting weights.
 */

import { MECHANISMS } from './mechanisms.js';
import {
  arrowNodes,
  blindWedgePath,
  combineRuleVectors,
  fishPath,
  fovFromEdgeAngle,
  inFieldOfView,
  niceScaleLength,
  placeArrow,
  svgNode,
} from './neighbor-figure.js';
import {
  captureRadius,
  effectiveMaxSpeed,
  relationBetween,
  sustainedSpeedScale,
} from './experiment-model.js';

const SIZE = 300;
const CENTER = SIZE / 2;
const EPSILON = 1e-9;
// Arrow length per unit of weight. Lower than tier 1's: the lunge weight is
// 2.2 and its arrow has to fit with the pursuit arrow beside it.
const WEIGHT_TO_PX = 30;
// The longest arrow (or their sum) is kept inside the frame.
const MAX_ARROW = CENTER - 16;
const FRAME_FILL = 0.84;
const FISH_LENGTH = 19;
const HUNTER_LENGTH = 22;
const RESULTANT_COLOR = '#111';
// The lunge in a darker shade of the hunting color, so its arrow and the
// pursuit arrow read apart.
const LUNGE_COLOR = '#5a1733';

const LAYERS = ['sense', 'lock', 'lunge'];
const LABELS = { sense: 'Sense', lock: 'Lock', lunge: 'Lunge' };

/** Whether distance a is within the tie band of distance b (engine's _withinTieBand). */
export function withinTieBand(a, b, tolerance) {
  return Math.abs(a - b) <= tolerance * Math.max(a, b);
}

/**
 * One hunter at the origin facing +x and `prey` = [{x, y, heading, speed}].
 * Returns what each hunting rule reads this instant:
 *   seen[i]      prey i is inside the hunting view cone
 *   sensed[i]    seen and within the sensing radius
 *   inLock[i]    seen and within the lock radius
 *   target       the prey a hunter with no lock would pick, or -1: the
 *                nearest in the lock radius; two within the tie band of each
 *                other go to the one more ahead (engine's _preferCandidate)
 *   state        'locked', 'scan' (prey sensed, none locked) or null
 *   centroid     plain center of the sensed prey (what scanning steers to)
 *   pursuitDir   unit direction the pursuit force steers along
 *   leadPoint    where the lunge aims: target + its velocity x look-ahead,
 *                look-ahead = min(lead time, d / the hunter's scaled top speed)
 *   lungeDir     unit direction to the lead point
 *   caught       the target is within capture reach
 */
export function huntSnapshot(prey, params) {
  const {
    senseRadius,
    lockRadius,
    huntFov = 360,
    tieTolerance = 0.1,
    lookAhead = 0,
    hunterTopSpeed = 1,
    captureReach = 0,
  } = params;
  const seen = [];
  const sensed = [];
  const inLock = [];
  let cx = 0;
  let cy = 0;
  let count = 0;
  let target = -1;
  let bestD = Infinity;
  let bestAlign = -Infinity;
  prey.forEach(({ x, y }, index) => {
    const d = Math.hypot(x, y);
    const isSeen = inFieldOfView(x, y, huntFov);
    seen.push(isSeen);
    const isSensed = isSeen && d <= senseRadius;
    sensed.push(isSensed);
    if (isSensed) {
      cx += x;
      cy += y;
      count += 1;
    }
    const isLock = isSeen && d <= lockRadius;
    inLock.push(isLock);
    if (!isLock) return;
    const align = d > EPSILON ? x / d : 1;
    let better;
    if (!(bestD < Infinity)) better = true;
    else if (!withinTieBand(d, bestD, tieTolerance)) better = d < bestD;
    else if (align !== bestAlign) better = align > bestAlign;
    else better = d < bestD;
    if (better) {
      target = index;
      bestD = d;
      bestAlign = align;
    }
  });
  const centroid = count > 0 ? [cx / count, cy / count] : null;
  const unit = (x, y) => {
    const length = Math.hypot(x, y);
    return length > EPSILON ? [x / length, y / length] : null;
  };
  let state = null;
  let pursuitDir = null;
  let leadPoint = null;
  let lungeDir = null;
  let lead = 0;
  let caught = false;
  if (target >= 0) {
    state = 'locked';
    const t = prey[target];
    pursuitDir = unit(t.x, t.y);
    lead = Math.min(lookAhead, bestD / Math.max(EPSILON, hunterTopSpeed));
    leadPoint = [
      t.x + Math.cos(t.heading) * t.speed * lead,
      t.y + Math.sin(t.heading) * t.speed * lead,
    ];
    lungeDir = unit(leadPoint[0], leadPoint[1]);
    caught = bestD <= captureReach;
  } else if (centroid) {
    state = 'scan';
    pursuitDir = unit(centroid[0], centroid[1]);
  }
  return { seen, sensed, inLock, target, state, centroid, pursuitDir, leadPoint, lungeDir, lead, caught };
}

/**
 * The hunter and its prey in a config: the first school that hunts another
 * one, and the school it hunts. Null when nobody hunts.
 */
export function hunterAndPrey(config) {
  const schools = config.schools ?? [];
  for (let i = 0; i < schools.length; i += 1) {
    for (let j = 0; j < schools.length; j += 1) {
      if (i === j) continue;
      if (relationBetween(schools[i], schools[j], config.relations) === 'pursuit') {
        return { hunterIndex: i, preyIndex: j };
      }
    }
  }
  return null;
}

// Starting prey, in meters around a hunter at the origin facing +x: two in
// the lock radius within the tie band of each other (the one ahead wins),
// one behind, two out in the sensing range. The target crosses the hunter's
// path, so the lunge visibly aims off to the side of it.
const START = [
  { x: 0.26, y: -0.04, heading: 1.75 },
  { x: 0.05, y: 0.27, heading: 0.3 },
  { x: -0.2, y: 0.2, heading: 2.4 },
  { x: 0.75, y: 0.55, heading: -2.6 },
  { x: 1.25, y: -0.45, heading: 2.9 },
];

// Slider rows under the pills. `path` turns the config into the parameter's
// path: the hunter's own fields are per school.
const ROWS = [
  { key: 'senseRadius', layer: 'sense', tag: 'Sense', lead: true, label: 'sensing radius', field: 'huntSenseRadius', min: 0.05, max: 4, step: 0.01 },
  { key: 'huntFov', layer: 'sense', tag: 'FOV', label: 'hunting field of view', field: 'huntFov', min: 30, max: 360, step: 1, degrees: true },
  { key: 'pursuitWeight', layer: 'sense', tag: 'W', label: 'pursuit weight', path: 'relations.pursuitWeight', min: 0, max: 20, step: 0.05 },
  { key: 'lockRadius', layer: 'lock', tag: 'Lock', lead: true, label: 'lock radius', field: 'lockRadius', min: 0.01, max: 2, step: 0.005 },
  { key: 'burstWeight', layer: 'lunge', tag: 'Lunge', lead: true, label: 'lunge weight', path: 'relations.burstWeight', min: 0, max: 20, step: 0.05 },
  { key: 'lookAhead', layer: 'lunge', tag: 't', label: 'lead time', path: 'locomotion.interceptLookAhead', min: 0, max: 5, step: 0.05, unit: ' s' },
];

export function createHuntFigure({ onParamChange, onParamReset } = {}) {
  const color = MECHANISMS.hunting.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure hunt-figure';

  // The sensing circle is about seven times the lock circle: with it on,
  // the lock and the prey near the hunter shrink to a dot. It starts off,
  // and switching it on zooms out.
  const shown = { sense: false, lock: true, lunge: true };
  const toggles = document.createElement('div');
  toggles.className = 'layer-toggles';
  const controls = document.createElement('div');
  controls.className = 'radius-controls';
  const buttons = {};
  const rows = {};
  let config = null;
  let hunterIndex = -1;
  let preyIndex = -1;
  let params = null;
  let dragging = null;
  let scale = 60;
  let arrowsScaled = false;

  const pathOf = (row) => row.path ?? `schools.${hunterIndex}.${row.field}`;

  for (const layer of LAYERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rule-toggle';
    button.style.setProperty('--mech-color', color);
    const check = document.createElement('span');
    check.className = 'toggle-check';
    check.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = LABELS[layer];
    button.append(check, label);
    button.addEventListener('click', () => {
      shown[layer] = !shown[layer];
      sync();
    });
    toggles.append(button);
    buttons[layer] = button;
  }

  function format(row, value) {
    if (!Number.isFinite(value)) return '—';
    if (row.degrees) return `${Math.round(value)}°`;
    return `${value.toFixed(row.step < 0.01 ? 3 : 2)}${row.unit ?? ''}`;
  }

  for (const row of ROWS) {
    const line = document.createElement('div');
    // A layer's first row carries its name; the rest sit indented under it.
    line.className = row.lead ? 'radius-row' : 'radius-row is-fov';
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
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'radius-btn';
    reset.textContent = '↺';
    reset.title = 'Reset to this tier’s value';
    reset.addEventListener('click', () => {
      const value = onParamReset?.(pathOf(row));
      if (Number.isFinite(value)) setLocal(row, value);
    });
    const tools = document.createElement('div');
    tools.className = 'radius-tools';
    tools.append(reset);
    input.addEventListener('input', () => setValue(row, Number(input.value)));
    line.append(tag, input, readout, tools);
    rows[row.key] = { row, line, input, readout };
    controls.append(line);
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
    onParamChange?.(pathOf(row), value);
  }

  const hint = document.createElement('p');
  hint.className = 'drag-hint';
  hint.textContent = 'Drag a prey fish to move it · its tip to turn it · a circle’s edge to resize it · the white knob to narrow the view';

  const svg = svgNode('svg', {
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    role: 'img',
    'aria-label':
      'One hunter seen from above with prey that can be dragged; it shows which prey are sensed, which is locked on, and where the lunge aims.',
  });
  const caption = document.createElement('figcaption');
  const empty = document.createElement('p');
  empty.className = 'hint';
  empty.textContent = 'No school hunts another in this tank, so there is nothing to draw.';
  element.append(toggles, controls, hint, svg, caption);

  const uid = `hf${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgNode('defs');
  const stipple = svgNode('pattern', { id: `${uid}-dots`, patternUnits: 'userSpaceOnUse', width: 7, height: 7 });
  stipple.append(svgNode('circle', { cx: 2, cy: 2, r: 0.8, fill: color, 'fill-opacity': 0.4 }));
  const mask = svgNode('mask', { id: `${uid}-sight`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: SIZE, height: SIZE });
  const cut = svgNode('path', { fill: '#000' });
  mask.append(svgNode('rect', { x: 0, y: 0, width: SIZE, height: SIZE, fill: '#fff' }), cut);
  defs.append(stipple, mask);

  const plate = svgNode('rect', { x: 0.5, y: 0.5, width: SIZE - 1, height: SIZE - 1, rx: 14, class: 'nf-plate', 'pointer-events': 'none' });
  const zones = svgNode('g', { mask: `url(#${uid}-sight)`, 'pointer-events': 'none' });
  const senseZone = svgNode('circle', { cx: CENTER, cy: CENTER, fill: `url(#${uid}-dots)`, stroke: color, 'stroke-width': 1.3, 'stroke-opacity': 0.8 });
  const lockZone = svgNode('circle', { cx: CENTER, cy: CENTER, fill: color, 'fill-opacity': 0.08, stroke: color, 'stroke-width': 1.6, 'stroke-dasharray': '5 3' });
  zones.append(senseZone, lockZone);
  const mouth = svgNode('circle', { cx: CENTER, cy: CENTER, fill: 'none', stroke: color, 'stroke-width': 1, 'stroke-dasharray': '1.5 2', 'pointer-events': 'none' });
  const coneEdges = svgNode('path', { fill: 'none', stroke: color, 'stroke-width': 1, 'stroke-dasharray': '2 3', 'pointer-events': 'none' });

  const scaleBar = svgNode('g', { class: 'nf-scale', 'pointer-events': 'none' });
  const scaleLine = svgNode('path', { fill: 'none', 'stroke-width': 1.2 });
  const scaleText = svgNode('text', { class: 'nf-label' });
  scaleBar.append(scaleLine, scaleText);

  const handles = svgNode('g');
  const senseHandle = svgNode('circle', { cx: CENTER, cy: CENTER, fill: 'none', stroke: 'transparent', 'stroke-width': 14, 'pointer-events': 'stroke', class: 'ring-handle' });
  const lockHandle = svgNode('circle', { cx: CENTER, cy: CENTER, fill: 'none', stroke: 'transparent', 'stroke-width': 14, 'pointer-events': 'stroke', class: 'ring-handle' });
  handles.append(senseHandle, lockHandle);

  const guides = svgNode('g', { 'pointer-events': 'none' });
  const centroidDot = svgNode('circle', { r: 4.2, fill: color, stroke: 'var(--paper, #fff)', 'stroke-width': 1.4 });
  const targetLine = svgNode('line', { stroke: color, 'stroke-width': 1, 'stroke-opacity': 0.45 });
  const leadLine = svgNode('line', { stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '3 3' });
  const leadGhost = svgNode('path', { fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '2 1.5' });
  guides.append(targetLine, leadLine, leadGhost, centroidDot);

  const preyLayer = svgNode('g');
  const arrowsLayer = svgNode('g', { 'pointer-events': 'none' });
  const pursuitArrow = arrowNodes(color, 2.8);
  const lungeArrow = arrowNodes(LUNGE_COLOR, 2.8);
  const resultArrow = arrowNodes(RESULTANT_COLOR, 3.4);
  // Dashed sides of the parallelogram, as in tier 1, so the sum can be
  // checked even when the two forces point almost the same way.
  const sumGuides = [0, 1].map(() =>
    svgNode('line', { 'stroke-width': 1.3, 'stroke-dasharray': '4 3', 'stroke-opacity': 0.8 })
  );
  arrowsLayer.prepend(...sumGuides);
  arrowsLayer.append(pursuitArrow.line, pursuitArrow.head, lungeArrow.line, lungeArrow.head, resultArrow.line, resultArrow.head);
  const hunter = svgNode('path', { fill: RESULTANT_COLOR, stroke: 'var(--paper, #fff)', 'stroke-width': 1, 'pointer-events': 'none' });
  const knobLayer = svgNode('g');
  const fovKnob = svgNode('g', { class: 'fov-knob' });
  const fovDot = svgNode('circle', { r: 4, fill: 'var(--paper, #fff)', stroke: color, 'stroke-width': 1.6, class: 'fov-knob-dot', 'pointer-events': 'none' });
  const fovHandle = svgNode('circle', { r: 12, fill: 'transparent', class: 'fov-handle' });
  fovKnob.append(fovDot, fovHandle);
  knobLayer.append(fovKnob);
  const dragLabel = svgNode('text', { class: 'nf-label nf-drag-label', 'pointer-events': 'none', fill: color });
  dragLabel.style.display = 'none';

  svg.append(defs, plate, zones, mouth, coneEdges, scaleBar, handles, guides, preyLayer, arrowsLayer, hunter, knobLayer, dragLabel);

  const prey = START.map((start) => {
    const item = svgNode('g', { class: 'neighbor-item' });
    const body = svgNode('path', { fill: 'currentColor', stroke: 'currentColor', class: 'neighbor-body', 'pointer-events': 'none' });
    const handle = svgNode('circle', { r: 13, fill: 'transparent', class: 'neighbor-handle' });
    const tipDot = svgNode('circle', { r: 3.2, fill: 'var(--paper, #fff)', stroke: '#7a7368', 'stroke-width': 1.3, 'pointer-events': 'none' });
    const tipHandle = svgNode('circle', { r: 10, fill: 'transparent', class: 'heading-handle' });
    // Faint and grey: the heading only feeds the lead point.
    const headingArrow = arrowNodes('#7a7368', 1.2);
    headingArrow.line.setAttribute('stroke-opacity', 0.6);
    headingArrow.head.setAttribute('fill-opacity', 0.6);
    item.append(headingArrow.line, headingArrow.head, body, handle, tipDot, tipHandle);
    preyLayer.append(item);
    return { ...start, item, body, handle, tipDot, tipHandle, headingArrow };
  });

  const toScreen = (x, y) => [CENTER + x * scale, CENTER - y * scale];
  const toWorld = (event) => {
    const box = svg.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * SIZE;
    const sy = ((event.clientY - box.top) / box.height) * SIZE;
    return { sx, sy, x: (sx - CENTER) / scale, y: (CENTER - sy) / scale };
  };

  function frame() {
    if (!params) return;
    // Frame the widest circle that is on; the lock circle alone when only
    // the lock or the lunge is shown. Held while a circle is dragged.
    if (dragging?.mode === 'radius') return;
    const reach = shown.sense ? params.senseRadius : params.lockRadius * 1.2;
    scale = (FRAME_FILL * CENTER) / Math.max(reach, 0.05);
  }

  function sync() {
    for (const layer of LAYERS) buttons[layer].setAttribute('aria-pressed', String(shown[layer]));
    for (const { row, line } of Object.values(rows)) line.hidden = !shown[row.layer];
    controls.hidden = !LAYERS.some((layer) => shown[layer]);
    frame();
    draw();
  }

  function draw() {
    if (!params) return;
    const result = huntSnapshot(prey, params);
    const rSense = params.senseRadius * scale;
    const rLock = params.lockRadius * scale;
    senseZone.setAttribute('r', rSense.toFixed(2));
    senseZone.style.display = shown.sense ? '' : 'none';
    senseHandle.setAttribute('r', rSense.toFixed(2));
    senseHandle.style.display = shown.sense ? '' : 'none';
    lockZone.setAttribute('r', rLock.toFixed(2));
    lockZone.style.display = shown.lock ? '' : 'none';
    lockHandle.setAttribute('r', rLock.toFixed(2));
    lockHandle.style.display = shown.lock ? '' : 'none';
    mouth.setAttribute('r', Math.max(1.5, params.captureReach * scale).toFixed(2));
    mouth.style.display = shown.lock ? '' : 'none';

    // The hunting view cone cuts both circles.
    const fov = params.huntFov;
    const outer = Math.min(CENTER - 4, (shown.sense ? params.senseRadius : params.lockRadius) * scale);
    cut.setAttribute('d', fov < 360 ? blindWedgePath(fov, SIZE * 1.5) : '');
    const half = ((360 - fov) / 2) * (Math.PI / 180);
    const edge = (angle) => [CENTER + outer * Math.cos(angle), CENTER - outer * Math.sin(angle)];
    const [ux, uy] = edge(Math.PI - half);
    const [lx, ly] = edge(Math.PI + half);
    coneEdges.setAttribute('d', fov < 360 ? `M ${ux} ${uy} L ${CENTER} ${CENTER} L ${lx} ${ly}` : '');
    const anyOn = shown.sense || shown.lock;
    coneEdges.style.display = anyOn ? '' : 'none';
    fovKnob.style.display = anyOn ? '' : 'none';
    const [kx, ky] = edge(Math.PI - (fov < 360 ? half : 0));
    for (const node of [fovDot, fovHandle]) {
      node.setAttribute('cx', kx.toFixed(1));
      node.setAttribute('cy', ky.toFixed(1));
    }

    hunter.setAttribute('d', fishPath(CENTER, CENTER, 0, HUNTER_LENGTH));
    hunter.setAttribute('fill', params.hunterColor);

    prey.forEach((fish, index) => {
      const [sx, sy] = toScreen(fish.x, fish.y);
      fish.body.setAttribute('d', fishPath(sx, sy, fish.heading, FISH_LENGTH));
      fish.item.style.color = params.preyColor;
      fish.handle.setAttribute('cx', sx);
      fish.handle.setAttribute('cy', sy);
      // Solid when some shown rule reads it: sensed (sense), in the lock
      // radius (lock or lunge). Hollow otherwise, and in the blind cone.
      const read =
        (shown.sense && result.sensed[index]) ||
        ((shown.lock || shown.lunge) && result.inLock[index]);
      fish.body.setAttribute('fill-opacity', read ? 0.9 : 0);
      fish.body.setAttribute('stroke-width', read ? 0 : 1.1);
      fish.item.classList.toggle('is-target', index === result.target);
      // The heading matters to the lunge only: its knob shows with it.
      const tipLen = 16;
      const nose = [sx + Math.cos(fish.heading) * FISH_LENGTH * 0.5, sy - Math.sin(fish.heading) * FISH_LENGTH * 0.5];
      const showTip = shown.lunge;
      placeArrow(fish.headingArrow, showTip ? [Math.cos(fish.heading), Math.sin(fish.heading)] : null, tipLen, nose[0], nose[1], 6);
      const tip = [nose[0] + Math.cos(fish.heading) * tipLen, nose[1] - Math.sin(fish.heading) * tipLen];
      for (const node of [fish.tipDot, fish.tipHandle]) {
        node.setAttribute('cx', tip[0].toFixed(1));
        node.setAttribute('cy', tip[1].toFixed(1));
        node.style.display = showTip ? '' : 'none';
      }
    });

    // Scanning steers at the centroid; it is drawn hollow while a lock wins.
    const showCentroid = shown.sense && result.centroid;
    centroidDot.style.display = showCentroid ? '' : 'none';
    if (showCentroid) {
      const [cx, cy] = toScreen(...result.centroid);
      centroidDot.setAttribute('cx', cx);
      centroidDot.setAttribute('cy', cy);
      centroidDot.setAttribute('fill', result.state === 'scan' ? color : 'var(--paper, #fff)');
      centroidDot.setAttribute('stroke', result.state === 'scan' ? 'var(--paper, #fff)' : color);
    }
    const locked = result.state === 'locked';
    const target = locked ? prey[result.target] : null;
    targetLine.style.display = locked && (shown.lock || shown.lunge) ? '' : 'none';
    if (locked) {
      const [tx, ty] = toScreen(target.x, target.y);
      targetLine.setAttribute('x1', CENTER);
      targetLine.setAttribute('y1', CENTER);
      targetLine.setAttribute('x2', tx);
      targetLine.setAttribute('y2', ty);
    }
    const showLead = locked && shown.lunge;
    leadLine.style.display = showLead ? '' : 'none';
    leadGhost.style.display = showLead ? '' : 'none';
    if (showLead) {
      const [tx, ty] = toScreen(target.x, target.y);
      const [gx, gy] = toScreen(...result.leadPoint);
      leadLine.setAttribute('x1', tx);
      leadLine.setAttribute('y1', ty);
      leadLine.setAttribute('x2', gx);
      leadLine.setAttribute('y2', gy);
      leadGhost.setAttribute('d', fishPath(gx, gy, target.heading, FISH_LENGTH));
    }

    // Pursuit: toward the centroid while scanning (sense), toward the target
    // once locked (lock). The lunge adds a second force toward the lead point.
    const pursuitShown = result.state === 'scan' ? shown.sense : locked && shown.lock;
    const lungeShown = locked && shown.lunge;
    // Large weights ran the arrows off the frame. When the longest of the
    // two arrows and their sum would not fit, all three shrink by one factor,
    // so their lengths stay in proportion and the sum still checks.
    let pursuitLen = params.pursuitWeight * WEIGHT_TO_PX;
    let lungeLen = params.burstWeight * WEIGHT_TO_PX;
    const rawSum = [0, 0];
    if (pursuitShown && result.pursuitDir) {
      rawSum[0] += result.pursuitDir[0] * pursuitLen;
      rawSum[1] += result.pursuitDir[1] * pursuitLen;
    }
    if (lungeShown && result.lungeDir) {
      rawSum[0] += result.lungeDir[0] * lungeLen;
      rawSum[1] += result.lungeDir[1] * lungeLen;
    }
    const longest = Math.max(
      pursuitShown ? pursuitLen : 0,
      lungeShown ? lungeLen : 0,
      Math.hypot(...rawSum)
    );
    const fit = longest > MAX_ARROW ? MAX_ARROW / longest : 1;
    arrowsScaled = fit < 1;
    pursuitLen *= fit;
    lungeLen *= fit;
    placeArrow(pursuitArrow, pursuitShown ? result.pursuitDir : null, pursuitLen);
    placeArrow(lungeArrow, lungeShown ? result.lungeDir : null, lungeLen);
    const parts = [];
    if (pursuitShown && result.pursuitDir) {
      parts.push({ rule: color, vector: result.pursuitDir.map((v) => v * pursuitLen) });
    }
    if (lungeShown && result.lungeDir) {
      parts.push({ rule: LUNGE_COLOR, vector: result.lungeDir.map((v) => v * lungeLen) });
    }
    const { sum, guides: sides } = combineRuleVectors(parts);
    sumGuides.forEach((line, i) => {
      const side = sides[i];
      line.style.display = side ? '' : 'none';
      if (!side) return;
      line.setAttribute('stroke', side.rule);
      line.setAttribute('x1', (CENTER + side.from[0]).toFixed(1));
      line.setAttribute('y1', (CENTER - side.from[1]).toFixed(1));
      line.setAttribute('x2', (CENTER + side.to[0]).toFixed(1));
      line.setAttribute('y2', (CENTER - side.to[1]).toFixed(1));
    });
    const sumLength = sum ? Math.hypot(...sum) : 0;
    placeArrow(resultArrow, sumLength > EPSILON ? [sum[0] / sumLength, sum[1] / sumLength] : null, sumLength, CENTER, CENTER, 10);

    // Scale bar.
    const meters = niceScaleLength(scale);
    const barPx = meters * scale;
    scaleLine.setAttribute('d', `M 14 ${SIZE - 18} V ${SIZE - 14} H ${(14 + barPx).toFixed(1)} V ${SIZE - 18}`);
    scaleText.textContent = meters >= 1 ? `${meters} m` : `${Math.round(meters * 100)} cm`;
    scaleText.setAttribute('x', 14);
    scaleText.setAttribute('y', SIZE - 21);

    renderCaption(result);
  }

  let lastCaption = '';
  function renderCaption(result) {
    const lines = [];
    if (shown.sense) {
      lines.push(
        result.state === 'scan'
          ? 'Sense: no prey is in the lock radius, so the hunter steers at the plain center of the prey it senses (the dot). The arrow is as long as the pursuit weight.'
          : 'Sense: the hunter senses every prey inside the large circle and its view cone. It steers at their center (the dot) only while nothing is locked; now a target is, so the dot is hollow.'
      );
    }
    if (shown.lock) {
      lines.push(
        result.state === 'locked'
          ? 'Lock: the nearest prey inside the small circle becomes the target; two about equally near (within 10%) go to the one more ahead. Pursuit now steers at the target alone. A prey that reaches the dotted mouth ring is eaten.'
          : 'Lock: drag a prey into the small circle to make it the target.'
      );
    }
    if (shown.lunge) {
      lines.push(
        result.state === 'locked'
          ? `Lunge: a second force aims where the target will be ${result.lead.toFixed(2)} s ahead along its heading (the dashed fish); turn the target by its tip to move it. The black arrow is the two added.`
          : 'Lunge: appears once a prey is locked.'
      );
    }
    if (params.huntFov < 360) lines.push(`The hunter sees ${Math.round(params.huntFov)}°; a prey in the wedge behind it is neither sensed nor locked.`);
    if (arrowsScaled) lines.push('The weights are large, so all arrows are drawn shorter by the same factor to fit; their proportions and sum are unchanged.');
    if (result.caught) lines.push('The target is within the mouth ring: in the tank it would be eaten now.');
    const text = lines.join('\n');
    if (text === lastCaption) return;
    lastCaption = text;
    caption.replaceChildren(
      ...lines.map((line, i) => {
        const p = document.createElement('p');
        p.textContent = line;
        if (i >= LAYERS.filter((l) => shown[l]).length) p.className = 'hint';
        return p;
      })
    );
    caption.append(
      Object.assign(document.createElement('p'), {
        className: 'hint',
        textContent:
          'One instant, as a hunter with no lock yet would see it. The hunter’s own school is left out; the tank also keeps a lock from earlier steps and gives up after a while.',
      })
    );
  }

  function showDragLabel(text, sx, sy) {
    dragLabel.textContent = text;
    dragLabel.setAttribute('x', Math.max(6, Math.min(SIZE - 80, sx + 12)).toFixed(1));
    dragLabel.setAttribute('y', Math.max(14, Math.min(SIZE - 6, sy - 12)).toFixed(1));
    dragLabel.style.display = '';
  }

  svg.addEventListener('pointerdown', (event) => {
    const target = event.target;
    if (target === senseHandle || target === lockHandle) {
      dragging = { mode: 'radius', key: target === senseHandle ? 'senseRadius' : 'lockRadius' };
    } else if (target === fovHandle) {
      dragging = { mode: 'fov' };
    } else {
      const tipFish = prey.find((fish) => fish.tipHandle === target);
      const moveFish = prey.find((fish) => fish.handle === target);
      if (tipFish) dragging = { mode: 'heading', fish: tipFish };
      else if (moveFish) dragging = { mode: 'move', fish: moveFish };
      else return;
    }
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging || !params) return;
    const { sx, sy, x, y } = toWorld(event);
    if (dragging.mode === 'radius') {
      const row = rows[dragging.key].row;
      const limit = Math.min(row.max, (CENTER - 4) / scale);
      const raw = Math.max(row.min, Math.min(limit, Math.hypot(x, y)));
      const value = Number((Math.round(raw / row.step) * row.step).toFixed(3));
      setValue(row, value);
      showDragLabel(`${row.label} ${format(row, value)}`, sx, sy);
    } else if (dragging.mode === 'fov') {
      const row = rows.huntFov.row;
      const value = fovFromEdgeAngle(Math.atan2(y, x), row.min);
      setValue(row, value);
      showDragLabel(`view ${value}°`, sx, sy);
    } else if (dragging.mode === 'heading') {
      const fish = dragging.fish;
      if (Math.hypot(x - fish.x, y - fish.y) > 1e-4) fish.heading = Math.atan2(y - fish.y, x - fish.x);
      draw();
    } else {
      const limit = (CENTER - 8) / scale;
      dragging.fish.x = Math.max(-limit, Math.min(limit, x));
      dragging.fish.y = Math.max(-limit, Math.min(limit, y));
      draw();
    }
  });
  const release = () => {
    if (!dragging) return;
    const wasRadius = dragging.mode === 'radius';
    dragging = null;
    svg.classList.remove('is-dragging');
    dragLabel.style.display = 'none';
    if (wasRadius) frame();
    draw();
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  return {
    element,
    update(state) {
      const next = state?.config;
      if (!next) return;
      config = next;
      const pair = hunterAndPrey(config);
      if (!pair) {
        params = null;
        svg.style.display = 'none';
        controls.hidden = true;
        caption.replaceChildren(empty);
        return;
      }
      svg.style.display = '';
      const first = params === null || pair.hunterIndex !== hunterIndex;
      ({ hunterIndex, preyIndex } = pair);
      const hunterSchool = config.schools[hunterIndex];
      const preySchool = config.schools[preyIndex];
      const preySpeed = preySchool.cruiseSpeed * sustainedSpeedScale(config, preySchool);
      params = {
        senseRadius: hunterSchool.huntSenseRadius,
        lockRadius: hunterSchool.lockRadius,
        huntFov: hunterSchool.huntFov ?? 360,
        pursuitWeight: config.relations.pursuitWeight,
        burstWeight: config.relations.burstWeight,
        lookAhead: config.locomotion.interceptLookAhead,
        tieTolerance: config.relations.targetTieTolerance,
        captureReach: captureRadius(config, hunterSchool, preySchool),
        hunterColor: hunterSchool.color,
        preyColor: preySchool.color,
        hunterTopSpeed: effectiveMaxSpeed(config, hunterSchool),
      };
      for (const fish of prey) fish.speed = preySpeed;
      for (const { row, input, readout } of Object.values(rows)) {
        const value = params[row.key];
        if (document.activeElement !== input && !(dragging && rows[dragging.key]?.row === row)) {
          input.value = String(value);
          readout.textContent = format(row, value);
        }
      }
      // Zoom out when a circle set elsewhere (the panel) outgrows the frame.
      const outerPx = (shown.sense ? params.senseRadius : params.lockRadius * 1.2) * scale;
      if (first) sync();
      else {
        if (!dragging && outerPx > CENTER * 0.96) frame();
        draw();
      }
    },
    highlight() {},
  };
}
