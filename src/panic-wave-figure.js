/**
 * Tier 4's panic wave figure: a small school seen from above and one hunter
 * that can be dragged. Each fish is colored by its panic; a line shows where
 * that panic came from (the hunter itself, or the neighbor that passed on
 * the most), and a faint circle shows how far the fish passes its own panic
 * on. Fish can be moved and turned, so the view cone can be tried: a fish
 * facing away from a scared neighbor gets nothing from it.
 *
 * The numbers are the engine's, step by step (experiment-simulation.js:
 * _receivePanic, _updatePanicWave, and the threat in _directedRelation),
 * redone in 2D with the same rise filter (panicRiseWeights) at the tank's
 * step. Still, it shows the settled picture: the panic each fish would have
 * once the hunter has stayed where it is for a few seconds. Play runs the
 * same steps from a calm school, slowed down: the hunter arrives, the wave
 * goes out hop by hop, the hunter leaves, and panic fades.
 *
 * Left out on purpose: the fish do not move. In the tank they flee, burst
 * apart and follow, which changes who is near whom while the wave travels.
 */

import { MECHANISMS } from './mechanisms.js';
import { hunterAndPrey } from './hunt-figure.js';
import { panicRiseWeights } from './experiment-simulation.js';
import {
  arrowNodes,
  blindWedgePath,
  fishPath,
  niceScaleLength,
  placeArrow,
  svgNode,
} from './neighbor-figure.js';

const SIZE = 300;
const CENTER = SIZE / 2;
const EPSILON = 1e-9;
const SCALE = 104; // pixels per meter
const FISH_LENGTH = 17;
const HUNTER_LENGTH = 24;
const CALM = [168, 160, 148];
// Seconds of tank time the settled picture runs before it is drawn, and the
// two phases Play shows: the hunter present, then gone.
const SETTLE_SECONDS = 3;
const PLAY_HUNTER_SECONDS = 1.6;
const PLAY_FADE_SECONDS = 2.4;
const PLAY_SPEED = 0.25;

/**
 * A loose school of prey in meters, swimming roughly toward +x: a jittered
 * grid inside an ellipse, the same every time.
 */
export function startingSchool() {
  const fish = [];
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const spacing = 0.25;
  for (let row = -3; row <= 3; row += 1) {
    for (let col = -4; col <= 4; col += 1) {
      const x = col * spacing + (row % 2 ? spacing / 2 : 0) + (random() - 0.5) * 0.09;
      const y = row * spacing * 0.87 + (random() - 0.5) * 0.09;
      if ((x / 0.95) ** 2 + (y / 0.62) ** 2 > 1) continue;
      fish.push({ x: x + 0.05, y: y + 0.18, heading: 0.12 + (random() - 0.5) * 0.5 });
    }
  }
  return fish;
}

/** Whether fish `from` sees the point (x, y) through a cone of `fov` degrees. */
function sees(from, x, y, fov) {
  if (!(fov < 360)) return true;
  const dx = x - from.x;
  const dy = y - from.y;
  const d = Math.max(Math.hypot(dx, dy), EPSILON);
  return (dx * Math.cos(from.heading) + dy * Math.sin(from.heading)) / d >= Math.cos((fov * Math.PI) / 360);
}

/** A calm school: every panic zero, the rise filter empty. */
export function calmState(count, taps) {
  return { panic: new Float32Array(count), taps: new Float32Array(count * taps.length), head: 0 };
}

/**
 * One tank step of the panic wave for `fish` = [{x, y, heading}] and a
 * hunter at {x, y} (or null). Reads last step's panic, like the engine.
 * params: threatRadius, sensingBoost, gain, reach, fov, fade (seconds),
 * dt, weights (panicRiseWeights). Returns, per fish: panic, threat, the
 * input u = max(direct, passed on), and source (-1 none, -2 the hunter, else
 * the neighbor whose panic arrived strongest).
 */
export function panicWaveStep(fish, hunter, params, state) {
  const { threatRadius, sensingBoost, gain, reach, fov, fade, dt, weights } = params;
  const n = fish.length;
  const previous = state.panic;
  const panic = new Float32Array(n);
  const threat = new Float32Array(n);
  const source = new Int16Array(n).fill(-1);
  const input = new Float32Array(n);
  const taps = weights.length;
  const head = (state.head + 1) % taps;
  const decay = Math.exp(-dt / Math.max(fade, EPSILON));
  for (let i = 0; i < n; i += 1) {
    const f = fish[i];
    let direct = 0;
    if (hunter) {
      const radius = threatRadius * (1 + sensingBoost * previous[i]);
      const d = Math.hypot(hunter.x - f.x, hunter.y - f.y);
      if (d < radius) threat[i] = 1 - d / Math.max(radius, EPSILON);
      direct = Math.min(1, Math.max(0, gain) * threat[i]);
    }
    let passed = 0;
    let from = -1;
    for (let j = 0; j < n; j += 1) {
      const p = previous[j];
      if (j === i || !(p > 0)) continue;
      const d = Math.hypot(fish[j].x - f.x, fish[j].y - f.y);
      if (d >= reach * p || !sees(f, fish[j].x, fish[j].y, fov)) continue;
      const value = p - d / reach;
      if (value > passed) {
        passed = value;
        from = j;
      }
    }
    const u = Math.max(direct, passed);
    input[i] = u;
    source[i] = u <= 0 ? -1 : direct >= passed ? -2 : from;
    // The newest sample goes in slot `head`; weights[k] multiplies the one
    // k steps back. The window is symmetric, so the order is the engine's.
    state.taps[i * taps + head] = u;
    let filtered = 0;
    for (let k = 0; k < taps; k += 1) filtered += weights[k] * state.taps[i * taps + ((head - k + taps) % taps)];
    panic[i] = Math.min(1, Math.max(filtered, previous[i] * decay));
  }
  state.panic = panic;
  state.head = head;
  return { panic, threat, input, source };
}

/** The settled picture: a calm school stepped for `seconds` with the hunter held still. */
export function settlePanic(fish, hunter, params, seconds = SETTLE_SECONDS) {
  const state = calmState(fish.length, params.weights);
  let result = null;
  const steps = Math.max(1, Math.round(seconds / params.dt));
  for (let step = 0; step < steps; step += 1) result = panicWaveStep(fish, hunter, params, state);
  return result;
}

/**
 * What a fish's panic makes it steer toward, for the arrows: the summed
 * heading of seen neighbors more scared than it, within their reach (weighted
 * by how much more), and, if it senses the hunter itself, the way away from it.
 */
export function panicSteering(fish, hunter, params, result) {
  return fish.map((f, i) => {
    let fx = 0;
    let fy = 0;
    let lead = 0;
    for (let j = 0; j < fish.length; j += 1) {
      const more = result.panic[j] - result.panic[i];
      if (j === i || more <= 0) continue;
      const d = Math.hypot(fish[j].x - f.x, fish[j].y - f.y);
      if (d >= params.reach * result.panic[j] || !sees(f, fish[j].x, fish[j].y, params.fov)) continue;
      fx += Math.cos(fish[j].heading) * more;
      fy += Math.sin(fish[j].heading) * more;
      lead = Math.max(lead, more);
    }
    const length = Math.hypot(fx, fy);
    const follow = length > EPSILON && lead > 0 ? { dir: [fx / length, fy / length], strength: lead } : null;
    let flee = null;
    if (hunter && result.threat[i] > 0) {
      const ax = f.x - hunter.x;
      const ay = f.y - hunter.y;
      const d = Math.max(Math.hypot(ax, ay), EPSILON);
      flee = { dir: [ax / d, ay / d], strength: result.threat[i] };
    }
    return { follow, flee };
  });
}

function mix(color, p) {
  const t = Math.max(0, Math.min(1, p));
  const target = [0, 2, 4].map((k) => parseInt(color.slice(1 + k, 3 + k), 16));
  return `rgb(${CALM.map((c, k) => Math.round(c + (target[k] - c) * t)).join(',')})`;
}

const ROWS = [
  { key: 'threatRadius', tag: 'R threat', label: 'threat radius', field: 'threatRadius', min: 0.01, max: 2, step: 0.005 },
  { key: 'gain', tag: 'G', label: 'direct gain', path: 'relations.panicDirectGain', min: 0, max: 10, step: 0.1 },
  { key: 'reach', tag: 'R p', label: 'panic reach', field: 'panicReach', min: 0.01, max: 3, step: 0.01 },
  { key: 'fov', tag: 'FOV', label: 'panic field of view', field: 'panicFov', min: 30, max: 360, step: 1, degrees: true },
  { key: 'rise', tag: 't rise', label: 'rise time', path: 'relations.panicRiseTime', min: 0, max: 1, step: 0.017, unit: ' s' },
  { key: 'fade', tag: 't fade', label: 'fade time', path: 'relations.panicFadeTime', min: 0.05, max: 5, step: 0.05, unit: ' s' },
];
const LAYERS = ['spread', 'steer'];
const LABELS = { spread: 'Spread', steer: 'Steer' };

export function createPanicWaveFigure({ onParamChange, onParamReset } = {}) {
  const color = MECHANISMS.flee.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure wave-figure';

  const shown = { spread: true, steer: false };
  const toggles = document.createElement('div');
  toggles.className = 'layer-toggles';
  const buttons = {};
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
  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'rule-toggle wave-play';
  play.style.setProperty('--mech-color', color);
  play.textContent = '▶ Play';
  toggles.append(play);

  const controls = document.createElement('div');
  controls.className = 'radius-controls';
  const rows = {};
  let config = null;
  let preyIndex = -1;
  let params = null;

  const pathOf = (row) => row.path ?? `schools.${preyIndex}.${row.field}`;
  function format(row, value) {
    if (!Number.isFinite(value)) return '—';
    if (row.degrees) return `${Math.round(value)}°`;
    return `${value.toFixed(row.step < 0.01 ? 3 : 2)}${row.unit ?? ''}`;
  }
  for (const row of ROWS) {
    const line = document.createElement('div');
    line.className = 'radius-row';
    line.style.setProperty('--mech-color', row.key === 'fov' || row.key === 'reach' ? MECHANISMS.alarm.color : color);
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
    rows[row.key] = { row, input, readout };
    controls.append(line);
  }
  function setLocal(row, value) {
    if (!params) return;
    params[row.key] = value;
    if (row.key === 'rise') params.weights = panicRiseWeights(value, params.dt);
    const entry = rows[row.key];
    if (document.activeElement !== entry.input) entry.input.value = String(value);
    entry.readout.textContent = format(row, value);
    stopPlay();
    draw();
  }
  function setValue(row, value) {
    setLocal(row, value);
    onParamChange?.(pathOf(row), value);
  }

  const hint = document.createElement('p');
  hint.className = 'drag-hint';
  hint.textContent = 'Drag the hunter · drag a fish to move it, its tip to turn it · click a fish to see its view cone';

  const svg = svgNode('svg', {
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    role: 'img',
    'aria-label': 'A small school seen from above and a hunter that can be dragged; each fish is colored by its panic and linked to where its panic came from.',
  });
  const caption = document.createElement('figcaption');
  element.append(toggles, controls, hint, svg, caption);

  const uid = `wf${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgNode('defs');
  const mask = svgNode('mask', { id: `${uid}-cone`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: SIZE, height: SIZE });
  const cut = svgNode('path', { fill: '#000' });
  mask.append(svgNode('rect', { x: 0, y: 0, width: SIZE, height: SIZE, fill: '#fff' }), cut);
  defs.append(mask);
  const plate = svgNode('rect', { x: 0.5, y: 0.5, width: SIZE - 1, height: SIZE - 1, rx: 14, class: 'nf-plate', 'pointer-events': 'none' });
  const hunterRings = svgNode('g', { 'pointer-events': 'none' });
  const threatRing = svgNode('circle', { fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '5 3' });
  const fullRing = svgNode('circle', { fill: color, 'fill-opacity': 0.08, stroke: color, 'stroke-width': 1, 'stroke-opacity': 0.6 });
  hunterRings.append(fullRing, threatRing);
  const reachLayer = svgNode('g', { 'pointer-events': 'none' });
  const coneLayer = svgNode('g', { 'pointer-events': 'none' });
  const cone = svgNode('circle', { fill: MECHANISMS.alarm.color, 'fill-opacity': 0.1, stroke: MECHANISMS.alarm.color, 'stroke-width': 1, mask: `url(#${uid}-cone)` });
  coneLayer.append(cone);
  const linkLayer = svgNode('g', { 'pointer-events': 'none' });
  const fishLayer = svgNode('g');
  const steerLayer = svgNode('g', { 'pointer-events': 'none' });
  const hunterNode = svgNode('path', { stroke: 'var(--paper, #fff)', 'stroke-width': 1, class: 'wave-hunter' });
  const hunterHandle = svgNode('circle', { r: 16, fill: 'transparent', class: 'neighbor-handle' });
  const scaleBar = svgNode('g', { class: 'nf-scale', 'pointer-events': 'none' });
  const scaleLine = svgNode('path', { fill: 'none', 'stroke-width': 1.2 });
  const scaleText = svgNode('text', { class: 'nf-label' });
  scaleBar.append(scaleLine, scaleText);
  const clock = svgNode('text', { class: 'nf-label', x: SIZE - 12, y: 20, 'text-anchor': 'end', 'pointer-events': 'none' });
  const dragLabel = svgNode('text', { class: 'nf-label nf-drag-label', 'pointer-events': 'none', fill: color });
  dragLabel.style.display = 'none';
  svg.append(defs, plate, hunterRings, reachLayer, coneLayer, linkLayer, steerLayer, fishLayer, hunterNode, hunterHandle, scaleBar, clock, dragLabel);

  const fish = startingSchool().map((start) => {
    const item = svgNode('g', { class: 'neighbor-item' });
    const body = svgNode('path', { stroke: 'var(--paper, #fff)', 'stroke-width': 0.6, class: 'neighbor-body', 'pointer-events': 'none' });
    const handle = svgNode('circle', { r: 9, fill: 'transparent', class: 'neighbor-handle' });
    const tipHandle = svgNode('circle', { r: 6, fill: 'transparent', class: 'heading-handle' });
    item.append(body, handle, tipHandle);
    fishLayer.append(item);
    const reachRing = svgNode('circle', { fill: 'none', stroke: MECHANISMS.alarm.color, 'stroke-width': 0.8 });
    reachLayer.append(reachRing);
    const link = arrowNodes(color, 1.3);
    linkLayer.append(link.line, link.head);
    const follow = arrowNodes('#222', 1.4);
    const flee = arrowNodes(color, 1.8);
    steerLayer.append(follow.line, follow.head, flee.line, flee.head);
    return { ...start, item, body, handle, tipHandle, reachRing, link, follow, flee };
  });
  // Just below the school, close enough that a couple of fish sense it.
  const hunter = { x: 0, y: -0.44, heading: Math.PI / 2 };
  let hunterPresent = true;
  let selected = -1;
  let dragging = null;
  let playing = null;
  let result = null;

  const toScreen = (x, y) => [CENTER + x * SCALE, CENTER - y * SCALE];
  const toWorld = (event) => {
    const box = svg.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * SIZE;
    const sy = ((event.clientY - box.top) / box.height) * SIZE;
    return { sx, sy, x: (sx - CENTER) / SCALE, y: (CENTER - sy) / SCALE };
  };

  function sync() {
    for (const layer of LAYERS) buttons[layer].setAttribute('aria-pressed', String(shown[layer]));
    draw();
  }

  function draw() {
    if (!params) return;
    if (!playing) {
      hunterPresent = true;
      result = settlePanic(fish, hunter, params);
    }
    const [hx, hy] = toScreen(hunter.x, hunter.y);
    hunterNode.setAttribute('d', fishPath(hx, hy, hunter.heading, HUNTER_LENGTH));
    hunterNode.setAttribute('fill', params.hunterColor);
    hunterNode.style.opacity = hunterPresent ? '' : '0.18';
    hunterHandle.setAttribute('cx', hx);
    hunterHandle.setAttribute('cy', hy);
    threatRing.setAttribute('cx', hx);
    threatRing.setAttribute('cy', hy);
    threatRing.setAttribute('r', (params.threatRadius * SCALE).toFixed(1));
    fullRing.setAttribute('cx', hx);
    fullRing.setAttribute('cy', hy);
    // Direct panic is full where gain x threat >= 1, within R (1 - 1/G).
    const full = params.gain > 1 ? params.threatRadius * (1 - 1 / params.gain) : 0;
    fullRing.setAttribute('r', (full * SCALE).toFixed(1));
    hunterRings.style.display = hunterPresent ? '' : 'none';

    const steering = shown.steer ? panicSteering(fish, hunterPresent ? hunter : null, params, result) : null;
    fish.forEach((f, i) => {
      const p = result.panic[i];
      const [sx, sy] = toScreen(f.x, f.y);
      f.body.setAttribute('d', fishPath(sx, sy, f.heading, FISH_LENGTH));
      f.body.setAttribute('fill', mix(color, p));
      f.item.classList.toggle('is-target', i === selected);
      f.handle.setAttribute('cx', sx);
      f.handle.setAttribute('cy', sy);
      const tip = [sx + Math.cos(f.heading) * FISH_LENGTH * 0.62, sy - Math.sin(f.heading) * FISH_LENGTH * 0.62];
      f.tipHandle.setAttribute('cx', tip[0].toFixed(1));
      f.tipHandle.setAttribute('cy', tip[1].toFixed(1));
      const reachPx = params.reach * p * SCALE;
      f.reachRing.setAttribute('cx', sx);
      f.reachRing.setAttribute('cy', sy);
      f.reachRing.setAttribute('r', reachPx.toFixed(1));
      f.reachRing.style.display = shown.spread && (p > 0.02 || i === selected) ? '' : 'none';
      f.reachRing.setAttribute('stroke-opacity', i === selected ? 0.8 : 0.18);
      // Where the panic came from: the neighbor that passed on the most, or
      // the hunter itself.
      const from = result.source[i];
      let origin = null;
      if (from >= 0) origin = toScreen(fish[from].x, fish[from].y);
      else if (from === -2 && hunterPresent) origin = [hx, hy];
      if (shown.spread && origin && p > 0.02) {
        const dx = sx - origin[0];
        const dy = sy - origin[1];
        const length = Math.hypot(dx, dy);
        placeArrow(f.link, [dx / length, -dy / length], Math.max(0, length - 7), origin[0], origin[1], 5);
        const opacity = (0.25 + 0.75 * p).toFixed(2);
        f.link.line.setAttribute('stroke-opacity', opacity);
        f.link.head.setAttribute('fill-opacity', opacity);
        f.link.line.setAttribute('stroke-dasharray', from === -2 ? '3 2' : '');
      } else {
        placeArrow(f.link, null, 0);
      }
      const s = steering?.[i];
      placeArrow(f.follow, s?.follow ? s.follow.dir : null, 6 + 16 * (s?.follow?.strength ?? 0), sx, sy, 5);
      placeArrow(f.flee, s?.flee ? s.flee.dir : null, 6 + 18 * (s?.flee?.strength ?? 0), sx, sy, 6);
    });

    if (selected >= 0) {
      const f = fish[selected];
      const [sx, sy] = toScreen(f.x, f.y);
      cone.setAttribute('cx', sx);
      cone.setAttribute('cy', sy);
      cone.setAttribute('r', (Math.max(params.reach, 0.2) * SCALE).toFixed(1));
      // blindWedgePath draws the wedge behind a fish facing +x; turn it to
      // this fish's heading.
      cut.setAttribute('d', params.fov < 360 ? blindWedgePath(params.fov, SIZE * 1.5, sx, sy) : '');
      cut.setAttribute('transform', `rotate(${(-f.heading * 180) / Math.PI} ${sx} ${sy})`);
      coneLayer.style.display = '';
    } else {
      coneLayer.style.display = 'none';
    }

    const meters = niceScaleLength(SCALE);
    const barPx = meters * SCALE;
    scaleLine.setAttribute('d', `M 14 ${SIZE - 18} V ${SIZE - 14} H ${(14 + barPx).toFixed(1)} V ${SIZE - 18}`);
    scaleText.textContent = meters >= 1 ? `${meters} m` : `${Math.round(meters * 100)} cm`;
    scaleText.setAttribute('x', 14);
    scaleText.setAttribute('y', SIZE - 21);
    clock.textContent = playing
      ? `t = ${playing.t.toFixed(2)} s · ${hunterPresent ? 'hunter here' : 'hunter gone'} · ¼ speed`
      : 'settled';
    renderCaption();
  }

  let lastCaption = '';
  function renderCaption() {
    let direct = 0;
    let passed = 0;
    let blocked = 0;
    fish.forEach((f, i) => {
      const p = result.panic[i];
      if (result.source[i] === -2 && p > 0.1) direct += 1;
      else if (result.source[i] >= 0 && p > 0.1) passed += 1;
      else if (p <= 0.1) {
        // In some scared neighbor's reach but facing away from all of them.
        const facingAway = fish.some((g, j) => {
          const q = result.panic[j];
          if (j === i || !(q > 0.1)) return false;
          const d = Math.hypot(g.x - f.x, g.y - f.y);
          return d < params.reach * q && !sees(f, g.x, g.y, params.fov);
        });
        if (facingAway) blocked += 1;
      }
    });
    const lines = [
      `${direct} fish sense the hunter themselves (dashed lines from it); ${passed} more are scared by a neighbor (solid lines, from the neighbor that passed on the most). The darker a fish, the more scared.`,
      `A scared fish passes panic on within its faint circle, the panic reach times its panic. Each hop loses the distance it covers, so the wave thins out and stops.`,
    ];
    if (blocked > 0) lines.push(`${blocked} fish ${blocked === 1 ? 'is' : 'are'} within a scared neighbor’s reach but facing away from it, so ${blocked === 1 ? 'it gets' : 'they get'} nothing: panic passes only to a fish that sees the sender. Click a fish to see its cone.`);
    if (shown.steer) lines.push('Steer: a fish that senses the hunter flees from it (colored arrows); the others turn to the heading of more scared neighbors (black arrows). Panic also strengthens separation, not drawn.');
    const text = lines.join('\n');
    if (text === lastCaption) return;
    lastCaption = text;
    caption.replaceChildren(
      ...lines.map((line) => Object.assign(document.createElement('p'), { textContent: line })),
      Object.assign(document.createElement('p'), {
        className: 'hint',
        textContent:
          'The settled picture: each fish’s panic once the hunter has stayed where it is for a few seconds. Play starts from a calm school and runs the same steps slowed down. The fish are held still here; in the tank they flee, spread and follow while the wave travels.',
      })
    );
  }

  // Play: the engine's steps from a calm school, at a quarter speed.
  function stopPlay() {
    if (!playing) return;
    cancelAnimationFrame(playing.frame);
    playing = null;
    play.textContent = '▶ Play';
  }
  function startPlay() {
    if (!params) return;
    const state = calmState(fish.length, params.weights);
    playing = { state, t: 0, last: performance.now(), carry: 0, frame: 0 };
    play.textContent = '■ Stop';
    hunterPresent = true;
    result = panicWaveStep(fish, hunter, params, state);
    const tick = (now) => {
      if (!playing) return;
      playing.carry += Math.min(0.1, (now - playing.last) / 1000) * PLAY_SPEED;
      playing.last = now;
      while (playing.carry >= params.dt) {
        playing.carry -= params.dt;
        playing.t += params.dt;
        hunterPresent = playing.t < PLAY_HUNTER_SECONDS;
        result = panicWaveStep(fish, hunterPresent ? hunter : null, params, playing.state);
      }
      draw();
      if (playing.t >= PLAY_HUNTER_SECONDS + PLAY_FADE_SECONDS) {
        stopPlay();
        draw();
        return;
      }
      playing.frame = requestAnimationFrame(tick);
    };
    draw();
    playing.frame = requestAnimationFrame(tick);
  }
  play.addEventListener('click', () => {
    if (playing) {
      stopPlay();
      draw();
    } else {
      startPlay();
    }
  });

  function showDragLabel(text, sx, sy) {
    dragLabel.textContent = text;
    dragLabel.setAttribute('x', Math.max(6, Math.min(SIZE - 80, sx + 12)).toFixed(1));
    dragLabel.setAttribute('y', Math.max(14, Math.min(SIZE - 6, sy - 12)).toFixed(1));
    dragLabel.style.display = '';
  }

  svg.addEventListener('pointerdown', (event) => {
    const target = event.target;
    if (target === hunterHandle) dragging = { mode: 'hunter', moved: false };
    else {
      const tipFish = fish.findIndex((f) => f.tipHandle === target);
      const moveFish = fish.findIndex((f) => f.handle === target);
      if (tipFish >= 0) dragging = { mode: 'heading', index: tipFish, moved: false };
      else if (moveFish >= 0) dragging = { mode: 'move', index: moveFish, moved: false };
      else {
        if (selected >= 0) {
          selected = -1;
          draw();
        }
        return;
      }
    }
    stopPlay();
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging || !params) return;
    const { sx, sy, x, y } = toWorld(event);
    const limit = (CENTER - 8) / SCALE;
    const clampX = (v) => Math.max(-limit, Math.min(limit, v));
    dragging.moved = true;
    if (dragging.mode === 'hunter') {
      hunter.x = clampX(x);
      hunter.y = clampX(y);
    } else if (dragging.mode === 'heading') {
      const f = fish[dragging.index];
      if (Math.hypot(x - f.x, y - f.y) > 1e-4) f.heading = Math.atan2(y - f.y, x - f.x);
    } else {
      fish[dragging.index].x = clampX(x);
      fish[dragging.index].y = clampX(y);
      const p = result?.panic[dragging.index] ?? 0;
      showDragLabel(`panic ${p.toFixed(2)}`, sx, sy);
    }
    draw();
  });
  const release = () => {
    if (!dragging) return;
    // A click on a fish without moving it selects it (or clears the selection).
    if (!dragging.moved && dragging.mode !== 'hunter') {
      selected = selected === dragging.index ? -1 : dragging.index;
    }
    dragging = null;
    svg.classList.remove('is-dragging');
    dragLabel.style.display = 'none';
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
        caption.replaceChildren(
          Object.assign(document.createElement('p'), { className: 'hint', textContent: 'No school hunts another in this tank, so nothing scares anyone.' })
        );
        return;
      }
      svg.style.display = '';
      controls.hidden = false;
      const first = params === null;
      preyIndex = pair.preyIndex;
      const prey = config.schools[preyIndex];
      const relations = config.relations;
      const dt = config.runtime.fixedDt ?? 1 / 60;
      const nextParams = {
        threatRadius: prey.threatRadius,
        sensingBoost: relations.panicSensingBoost ?? 0,
        gain: relations.panicDirectGain ?? 0,
        reach: prey.panicReach ?? prey.alarmRadius,
        fov: prey.panicFov ?? 360,
        rise: relations.panicRiseTime ?? 0,
        fade: relations.panicFadeTime ?? 1,
        dt,
        hunterColor: config.schools[pair.hunterIndex].color,
      };
      const changed =
        first || ROWS.some((row) => nextParams[row.key] !== params[row.key]) || nextParams.dt !== params.dt;
      if (!changed) return;
      nextParams.weights = panicRiseWeights(nextParams.rise, dt);
      params = nextParams;
      for (const { row, input, readout } of Object.values(rows)) {
        if (document.activeElement !== input) input.value = String(params[row.key]);
        readout.textContent = format(row, params[row.key]);
      }
      if (first) sync();
      else if (!playing) draw();
    },
    highlight() {},
  };
}
