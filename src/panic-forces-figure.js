/**
 * Tier 4's "what panic does" figure: one fish at one instant, like the
 * tier 1 figure, with a slider for its panic. It draws the three things
 * panic changes, as arrows that add up:
 *
 *   separation  its usual direction, as long as w_s x (1 + K p^n)
 *   follow      the heading of seen neighbors more scared than it, within
 *               their reach, as long as w_f x the largest difference
 *   flee        straight away from a hunter it senses, as long as w_e x T
 *
 * Neighbors keep their own panic (their color); they and the hunter can be
 * dragged. Raising this fish's panic lengthens separation steeply and
 * shortens following, since fewer neighbors are more scared than it.
 *
 * As in the tier 1 figure, an arrow is the direction a rule asks for times
 * its weight, not the force steer() returns, and the total force cap is left
 * out. The fish's panic is set by hand here; in the tank it comes from the
 * hunter and its neighbors (the two figures above). Two more things are left
 * out: the sideways part of fleeing (it points out of this 2D view, see
 * experiment-simulation.js: _directedRelation) and aiming at where the hunter
 * is about to be (the hunter here does not move). Alignment and cohesion are
 * unchanged by panic and not drawn.
 */

import { MECHANISMS } from './mechanisms.js';
import { hunterAndPrey } from './hunt-figure.js';
import {
  arrowNodes,
  blindWedgePath,
  combineRuleVectors,
  fishPath,
  inFieldOfView,
  niceScaleLength,
  placeArrow,
  ruleDirections,
  svgNode,
} from './neighbor-figure.js';

const SIZE = 300;
const CENTER = SIZE / 2;
const EPSILON = 1e-9;
const SCALE = 340; // pixels per meter
const WEIGHT_TO_PX = 26;
const MAX_ARROW = CENTER - 16;
const FISH_LENGTH = 22;
const FOCAL_LENGTH = 26;
const HUNTER_LENGTH = 30;
const RESULTANT_COLOR = '#161412';
const FOLLOW_COLOR = '#2a2a2a';
const CALM = [168, 160, 148];

// Neighbors around a fish at the origin facing +x, in meters, each with its
// own panic. One scared fish ahead, one behind in the blind wedge of a 200°
// panic cone, the rest calmer.
const START = [
  { x: 0.09, y: 0.06, heading: 0.9, panic: 0.9 },
  { x: -0.07, y: -0.11, heading: 0.6, panic: 0.8 },
  { x: 0.12, y: -0.08, heading: 0.1, panic: 0.25 },
  { x: -0.03, y: 0.13, heading: 0.15, panic: 0 },
  { x: 0.2, y: 0.13, heading: 0.45, panic: 0.55 },
];

/**
 * The panic forces on a fish at the origin facing +x with panic `p`.
 * neighbors: [{x, y, heading, panic}]; hunter: {x, y} or null.
 * params: separationRadius, separationFov, separationForm, neighborLimit,
 * separationWeight, K, n, followWeight, reach, panicFov, threatRadius,
 * sensingBoost, evadeWeight.
 * Returns each force as {dir, length} in weight units (or null), the
 * separation multiplier, the threat T, and per neighbor whether it is
 * followed and why not.
 */
export function panicForces(neighbors, hunter, p, params) {
  const rules = ruleDirections(neighbors, {
    separationRadius: params.separationRadius,
    alignmentRadius: params.separationRadius,
    cohesionRadius: params.separationRadius,
    separationFov: params.separationFov,
    separationForm: params.separationForm,
    neighborLimit: params.neighborLimit,
  });
  const multiplier = 1 + params.K * Math.max(0, p) ** params.n;
  const separation = rules.separation
    ? { dir: rules.separation, length: params.separationWeight * multiplier }
    : null;

  let fx = 0;
  let fy = 0;
  let lead = 0;
  const followed = neighbors.map(({ x, y, heading, panic }) => {
    const more = panic - p;
    if (!(more > 0)) return 'calmer';
    if (Math.hypot(x, y) >= params.reach * panic) return 'out of reach';
    if (!inFieldOfView(x, y, params.panicFov)) return 'unseen';
    fx += Math.cos(heading) * more;
    fy += Math.sin(heading) * more;
    lead = Math.max(lead, more);
    return 'followed';
  });
  const fl = Math.hypot(fx, fy);
  const follow = fl > EPSILON ? { dir: [fx / fl, fy / fl], length: params.followWeight * lead } : null;

  let threat = 0;
  let flee = null;
  if (hunter) {
    const d = Math.hypot(hunter.x, hunter.y);
    const radius = params.threatRadius * (1 + params.sensingBoost * p);
    if (d < radius) {
      threat = 1 - d / radius;
      const away = d > EPSILON ? [-hunter.x / d, -hunter.y / d] : [1, 0];
      flee = { dir: away, length: params.evadeWeight * threat };
    }
  }
  return { separation, follow, flee, multiplier, threat, followed, separationShares: rules.shares.map((s) => s.separation) };
}

function mix(color, p) {
  const t = Math.max(0, Math.min(1, p));
  const target = [0, 2, 4].map((k) => parseInt(color.slice(1 + k, 3 + k), 16));
  return `rgb(${CALM.map((c, k) => Math.round(c + (target[k] - c) * t)).join(',')})`;
}

const ROWS = [
  { key: 'p', tag: 'p', label: 'this fish’s panic (set by hand)', local: true, min: 0, max: 1, step: 0.01 },
  { key: 'K', tag: 'K', label: 'separation boost', path: 'relations.panicSeparationBoost', min: 0, max: 20, step: 0.1 },
  { key: 'n', tag: 'n', label: 'separation power', path: 'relations.panicSeparationPower', min: 1, max: 4, step: 0.1 },
  { key: 'followWeight', tag: 'w f', label: 'follow weight', path: 'relations.panicFollowWeight', min: 0, max: 20, step: 0.1 },
  { key: 'evadeWeight', tag: 'w e', label: 'flee weight', path: 'relations.evadeWeight', min: 0, max: 20, step: 0.05 },
];
const LAYERS = ['separation', 'follow', 'flee'];
const LABELS = { separation: 'Separation', follow: 'Follow', flee: 'Flee' };

export function createPanicForcesFigure({ onParamChange, onParamReset } = {}) {
  const color = MECHANISMS.flee.color;
  const sepColor = MECHANISMS.separation.color;
  const layerColor = { separation: sepColor, follow: FOLLOW_COLOR, flee: color };
  const element = document.createElement('figure');
  element.className = 'neighbor-figure forces-figure';

  const shown = { separation: true, follow: true, flee: true };
  const toggles = document.createElement('div');
  toggles.className = 'layer-toggles';
  const buttons = {};
  for (const layer of LAYERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rule-toggle';
    button.style.setProperty('--mech-color', layerColor[layer]);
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

  const controls = document.createElement('div');
  controls.className = 'radius-controls';
  const rows = {};
  let params = null;
  const format = (row, value) => (Number.isFinite(value) ? value.toFixed(2) : '—');
  for (const row of ROWS) {
    const line = document.createElement('div');
    line.className = 'radius-row';
    line.style.setProperty('--mech-color', row.key === 'K' || row.key === 'n' ? sepColor : row.key === 'followWeight' ? FOLLOW_COLOR : color);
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
    if (!row.local) {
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
    }
    input.addEventListener('input', () => {
      setLocal(row, Number(input.value));
      if (!row.local) onParamChange?.(row.path, Number(input.value));
    });
    line.append(tag, input, readout, tools);
    rows[row.key] = { row, input, readout };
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

  const hint = document.createElement('p');
  hint.className = 'drag-hint';
  hint.textContent = 'Slide p, this fish’s panic · drag a neighbor or the hunter';
  const svg = svgNode('svg', {
    viewBox: `0 0 ${SIZE} ${SIZE}`,
    role: 'img',
    'aria-label': 'One fish with a few neighbors and a hunter; arrows show its separation, following and fleeing at the panic set by the slider, and their sum.',
  });
  const caption = document.createElement('figcaption');
  element.append(toggles, controls, hint, svg, caption);

  const uid = `pf${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgNode('defs');
  const mask = svgNode('mask', { id: `${uid}-cone`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: SIZE, height: SIZE });
  const cut = svgNode('path', { fill: '#000' });
  mask.append(svgNode('rect', { x: 0, y: 0, width: SIZE, height: SIZE, fill: '#fff' }), cut);
  defs.append(mask);
  const plate = svgNode('rect', { x: 0.5, y: 0.5, width: SIZE - 1, height: SIZE - 1, rx: 14, class: 'nf-plate', 'pointer-events': 'none' });
  const sepRing = svgNode('circle', { cx: CENTER, cy: CENTER, fill: sepColor, 'fill-opacity': 0.06, stroke: sepColor, 'stroke-width': 1.2, 'stroke-dasharray': '4 3', 'pointer-events': 'none' });
  const panicCone = svgNode('circle', { cx: CENTER, cy: CENTER, r: CENTER * 1.5, fill: MECHANISMS.alarm.color, 'fill-opacity': 0.05, mask: `url(#${uid}-cone)`, 'pointer-events': 'none' });
  const threatRing = svgNode('circle', { fill: 'none', stroke: color, 'stroke-width': 1.1, 'stroke-dasharray': '5 3', 'pointer-events': 'none' });
  const links = svgNode('g', { 'pointer-events': 'none' });
  const neighborsLayer = svgNode('g');
  const arrows = svgNode('g', { 'pointer-events': 'none' });
  const arrowFor = {
    separation: arrowNodes(sepColor, 2.8),
    follow: arrowNodes(FOLLOW_COLOR, 2.8),
    flee: arrowNodes(color, 2.8),
  };
  const result = arrowNodes(RESULTANT_COLOR, 3.4);
  const sumGuides = [0, 1, 2].map(() => svgNode('line', { 'stroke-width': 1.2, 'stroke-dasharray': '4 3', 'stroke-opacity': 0.75 }));
  arrows.append(...sumGuides);
  for (const a of Object.values(arrowFor)) arrows.append(a.line, a.head);
  arrows.append(result.line, result.head);
  const focal = svgNode('path', { stroke: 'var(--paper, #fff)', 'stroke-width': 1, 'pointer-events': 'none' });
  const focalLabel = svgNode('text', { class: 'nf-label', 'pointer-events': 'none', 'text-anchor': 'middle' });
  const hunterNode = svgNode('path', { stroke: 'var(--paper, #fff)', 'stroke-width': 1, 'pointer-events': 'none' });
  const hunterHandle = svgNode('circle', { r: 18, fill: 'transparent', class: 'neighbor-handle' });
  const scaleBar = svgNode('g', { class: 'nf-scale', 'pointer-events': 'none' });
  const scaleLine = svgNode('path', { fill: 'none', 'stroke-width': 1.2 });
  const scaleText = svgNode('text', { class: 'nf-label' });
  scaleBar.append(scaleLine, scaleText);
  svg.append(defs, plate, panicCone, sepRing, threatRing, links, neighborsLayer, hunterNode, hunterHandle, focal, focalLabel, arrows, scaleBar);

  const neighbors = START.map((start) => {
    const item = svgNode('g', { class: 'neighbor-item' });
    const body = svgNode('path', { stroke: 'var(--paper, #fff)', 'stroke-width': 0.8, class: 'neighbor-body', 'pointer-events': 'none' });
    const label = svgNode('text', { class: 'nf-label', 'pointer-events': 'none', 'text-anchor': 'middle' });
    const handle = svgNode('circle', { r: 14, fill: 'transparent', class: 'neighbor-handle' });
    item.append(body, label, handle);
    neighborsLayer.append(item);
    const link = svgNode('line', { stroke: FOLLOW_COLOR, 'stroke-width': 1.2 });
    links.append(link);
    return { ...start, item, body, label, handle, link };
  });
  const hunter = { x: -0.2, y: -0.16 };
  let dragging = null;
  let arrowsScaled = false;

  const toScreen = (x, y) => [CENTER + x * SCALE, CENTER - y * SCALE];
  const toWorld = (event) => {
    const box = svg.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * SIZE;
    const sy = ((event.clientY - box.top) / box.height) * SIZE;
    return { x: (sx - CENTER) / SCALE, y: (CENTER - sy) / SCALE };
  };

  function sync() {
    for (const layer of LAYERS) buttons[layer].setAttribute('aria-pressed', String(shown[layer]));
    draw();
  }

  function draw() {
    if (!params) return;
    const forces = panicForces(neighbors, shown.flee ? hunter : null, params.p, params);

    sepRing.setAttribute('r', (params.separationRadius * SCALE).toFixed(1));
    sepRing.style.display = shown.separation ? '' : 'none';
    cut.setAttribute('d', params.panicFov < 360 ? blindWedgePath(params.panicFov, SIZE * 1.5) : '');
    panicCone.style.display = shown.follow ? '' : 'none';
    focal.setAttribute('d', fishPath(CENTER, CENTER, 0, FOCAL_LENGTH));
    focal.setAttribute('fill', mix(color, params.p));
    focalLabel.setAttribute('x', CENTER);
    focalLabel.setAttribute('y', CENTER + 20);
    focalLabel.textContent = `p ${params.p.toFixed(2)}`;

    neighbors.forEach((n, i) => {
      const [sx, sy] = toScreen(n.x, n.y);
      n.body.setAttribute('d', fishPath(sx, sy, n.heading, FISH_LENGTH));
      n.body.setAttribute('fill', mix(color, n.panic));
      n.handle.setAttribute('cx', sx);
      n.handle.setAttribute('cy', sy);
      n.label.setAttribute('x', sx);
      n.label.setAttribute('y', sy + 16);
      n.label.textContent = n.panic.toFixed(2);
      const isFollowed = shown.follow && forces.followed[i] === 'followed';
      n.link.style.display = isFollowed ? '' : 'none';
      if (isFollowed) {
        n.link.setAttribute('x1', CENTER);
        n.link.setAttribute('y1', CENTER);
        n.link.setAttribute('x2', sx);
        n.link.setAttribute('y2', sy);
        n.link.setAttribute('stroke-opacity', (0.2 + 0.8 * (n.panic - params.p)).toFixed(2));
      }
      n.body.setAttribute('stroke', isFollowed ? FOLLOW_COLOR : 'var(--paper, #fff)');
    });

    const [hx, hy] = toScreen(hunter.x, hunter.y);
    hunterNode.setAttribute('d', fishPath(hx, hy, Math.atan2(-hunter.y, -hunter.x), HUNTER_LENGTH));
    hunterNode.setAttribute('fill', params.hunterColor);
    threatRing.setAttribute('cx', hx);
    threatRing.setAttribute('cy', hy);
    threatRing.setAttribute('r', (params.threatRadius * (1 + params.sensingBoost * params.p) * SCALE).toFixed(1));
    for (const node of [hunterNode, threatRing, hunterHandle]) node.style.display = shown.flee ? '' : 'none';
    hunterHandle.setAttribute('cx', hx);
    hunterHandle.setAttribute('cy', hy);

    // Arrows: weight units to pixels; all shrink by one factor if the longest
    // or the sum would leave the frame, so the sum still checks.
    const parts = LAYERS.filter((layer) => shown[layer] && forces[layer]).map((layer) => ({
      layer,
      vector: forces[layer].dir.map((v) => v * forces[layer].length * WEIGHT_TO_PX),
    }));
    const raw = parts.reduce((s, { vector }) => [s[0] + vector[0], s[1] + vector[1]], [0, 0]);
    const longest = Math.max(Math.hypot(...raw), ...parts.map(({ vector }) => Math.hypot(...vector)), 0);
    const fit = longest > MAX_ARROW ? MAX_ARROW / longest : 1;
    arrowsScaled = fit < 1;
    for (const layer of LAYERS) {
      const part = parts.find((entry) => entry.layer === layer);
      placeArrow(arrowFor[layer], part ? forces[layer].dir : null, part ? forces[layer].length * WEIGHT_TO_PX * fit : 0);
    }
    const scaled = parts.map(({ layer, vector }) => ({ rule: layerColor[layer], vector: vector.map((v) => v * fit) }));
    const { sum, guides } = combineRuleVectors(scaled);
    sumGuides.forEach((line, i) => {
      const side = guides[i];
      line.style.display = side ? '' : 'none';
      if (!side) return;
      line.setAttribute('stroke', side.rule);
      line.setAttribute('x1', (CENTER + side.from[0]).toFixed(1));
      line.setAttribute('y1', (CENTER - side.from[1]).toFixed(1));
      line.setAttribute('x2', (CENTER + side.to[0]).toFixed(1));
      line.setAttribute('y2', (CENTER - side.to[1]).toFixed(1));
    });
    const sumLength = sum ? Math.hypot(...sum) : 0;
    placeArrow(result, sumLength > EPSILON ? [sum[0] / sumLength, sum[1] / sumLength] : null, sumLength, CENTER, CENTER, 10);

    const meters = niceScaleLength(SCALE);
    scaleLine.setAttribute('d', `M 14 ${SIZE - 18} V ${SIZE - 14} H ${(14 + meters * SCALE).toFixed(1)} V ${SIZE - 18}`);
    scaleText.textContent = meters >= 1 ? `${meters} m` : `${Math.round(meters * 100)} cm`;
    scaleText.setAttribute('x', 14);
    scaleText.setAttribute('y', SIZE - 21);
    renderCaption(forces);
  }

  let lastCaption = '';
  function renderCaption(forces) {
    const lines = [];
    if (shown.separation) {
      lines.push(
        forces.separation
          ? `Separation: the usual push away from neighbors inside the dashed circle, now ${forces.multiplier.toFixed(2)} times as strong (1 + K p^n). At p 0.5 that is ${(1 + params.K * 0.5 ** params.n).toFixed(2)} times, at p 1 it is ${(1 + params.K).toFixed(2)}: only the most scared fish burst apart.`
          : 'Separation: no neighbor inside the dashed circle, so nothing to push away from, however scared.'
      );
    }
    if (shown.follow) {
      const counts = { followed: 0, calmer: 0, unseen: 0, 'out of reach': 0 };
      for (const reason of forces.followed) counts[reason] += 1;
      let text = `Follow: ${counts.followed} neighbor${counts.followed === 1 ? '' : 's'} more scared than this fish and in its view (linked); the black arrow is their headings, weighted by how much more scared, as long as w_f times the largest difference.`;
      if (counts.calmer) text += ` ${counts.calmer} ${counts.calmer === 1 ? 'is' : 'are'} not more scared, so not followed.`;
      if (counts.unseen) text += ` ${counts.unseen} ${counts.unseen === 1 ? 'is' : 'are'} more scared but behind, in the blind wedge of the panic cone.`;
      if (counts['out of reach']) text += ` ${counts['out of reach']} ${counts['out of reach'] === 1 ? 'is' : 'are'} beyond reach.`;
      lines.push(text);
    }
    if (shown.flee) {
      lines.push(
        forces.flee
          ? `Flee: the hunter is inside this fish’s threat radius (dashed, a little larger when it is scared), threat ${forces.threat.toFixed(2)}; it flees straight away, w_e times the threat.`
          : 'Flee: the hunter is outside this fish’s threat radius, so it does not flee from it; drag the hunter closer.'
      );
    }
    if (arrowsScaled) lines.push('The arrows are long, so all are drawn shorter by the same factor to fit; their proportions and sum are unchanged.');
    const text = lines.join('\n');
    if (text === lastCaption) return;
    lastCaption = text;
    caption.replaceChildren(
      ...lines.map((line) => Object.assign(document.createElement('p'), { textContent: line })),
      Object.assign(document.createElement('p'), {
        className: 'hint',
        textContent:
          'One instant, with this fish’s panic set by hand; in the tank it comes from the hunter and the neighbors, as in the figures above. Arrows are direction times weight, as in tier 1. Alignment and cohesion are unchanged by panic and not drawn; the sideways part of fleeing points out of this flat view.',
      })
    );
  }

  svg.addEventListener('pointerdown', (event) => {
    const target = event.target;
    if (target === hunterHandle) dragging = { hunter: true };
    else {
      const n = neighbors.find((entry) => entry.handle === target);
      if (!n) return;
      dragging = { neighbor: n };
    }
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging || !params) return;
    const { x, y } = toWorld(event);
    const limit = (CENTER - 10) / SCALE;
    const target = dragging.hunter ? hunter : dragging.neighbor;
    target.x = Math.max(-limit, Math.min(limit, x));
    target.y = Math.max(-limit, Math.min(limit, y));
    draw();
  });
  const release = () => {
    if (!dragging) return;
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
      const pair = hunterAndPrey(config);
      const prey = config.schools[pair ? pair.preyIndex : 0];
      const relations = config.relations;
      const next = {
        p: params?.p ?? 0.5,
        separationRadius: prey.separationRadius,
        separationFov: prey.separationFov ?? 360,
        separationForm: config.perception.separationFalloff,
        neighborLimit: config.perception.neighborLimit ?? 0,
        separationWeight: prey.separationWeight,
        K: relations.panicSeparationBoost ?? 0,
        n: relations.panicSeparationPower ?? 2,
        followWeight: relations.panicFollowWeight ?? 0,
        reach: prey.panicReach ?? prey.alarmRadius,
        panicFov: prey.panicFov ?? 360,
        threatRadius: prey.threatRadius,
        sensingBoost: relations.panicSensingBoost ?? 0,
        evadeWeight: relations.evadeWeight,
        hunterColor: pair ? config.schools[pair.hunterIndex].color : '#7a2a2a',
      };
      const first = params === null;
      if (!first && Object.keys(next).every((key) => next[key] === params[key])) return;
      params = next;
      for (const { row, input, readout } of Object.values(rows)) {
        if (document.activeElement !== input) input.value = String(params[row.key]);
        readout.textContent = format(row, params[row.key]);
      }
      if (first) sync();
      else draw();
    },
    highlight() {},
  };
}
