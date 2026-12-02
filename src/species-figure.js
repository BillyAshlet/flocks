/**
 * Tier 5's species figure: the reader builds the tank's community. Each
 * species is a body size and a head count; everything else is derived from
 * the size (species.js). On top, the species sit on a body-size axis and the
 * food web is drawn from the size window: an arrow from each species to every
 * species it hunts. Below, one row per species and the tank's size.
 *
 * Dragging a size or a count only previews: the arrows and derived numbers
 * move at once, and the tank is rebuilt (the fish start over) when the
 * slider or the dot is let go. The count slider carries a tick at Damuth's
 * suggestion for that size in this tank; any count can be set.
 */

import { MECHANISMS } from './mechanisms.js';
import { effectiveMaxSpeed, effectiveTurnSpeed, relationBetween } from './experiment-model.js';
import { addedSpecies, speciesFromSize, suggestedCount } from './species.js';
import { tierConfig } from './tiers.js';
import { svgNode } from './neighbor-figure.js';

const WIDTH = 320;
const HEIGHT = 150;
const LEFT = 18;
const RIGHT = WIDTH - 18;
const AXIS_Y = 112;
const MIN_SIZE = 0.5;
// Up to 4 times Gold: bigger species need radii (cohesion, panic reach) so
// wide that the tank's neighbor grid gets slow.
const MAX_SIZE = 4;
const MAX_TOTAL = 2500;

export function sizeToX(size) {
  const t = Math.log(Math.max(MIN_SIZE, Math.min(MAX_SIZE, size)) / MIN_SIZE) / Math.log(MAX_SIZE / MIN_SIZE);
  return LEFT + t * (RIGHT - LEFT);
}

export function xToSize(x) {
  const t = Math.max(0, Math.min(1, (x - LEFT) / (RIGHT - LEFT)));
  return MIN_SIZE * (MAX_SIZE / MIN_SIZE) ** t;
}

/** Every hunter -> prey pair among `schools` under `relations` (fresh, no hysteresis). */
export function foodWeb(schools, relations) {
  const links = [];
  schools.forEach((hunter, i) => {
    schools.forEach((prey, j) => {
      if (i !== j && relationBetween(hunter, prey, relations) === 'pursuit') links.push({ hunter: i, prey: j });
    });
  });
  return links;
}

const TANK_ROWS = [
  { key: 'width', label: 'tank width', min: 1, max: 12, step: 0.1 },
  { key: 'height', label: 'tank height', min: 0.6, max: 7.2, step: 0.1 },
  { key: 'depth', label: 'tank depth', min: 0.4, max: 4.8, step: 0.1 },
];

export function createSpeciesFigure({ onParamChange, onSpeciesChange } = {}) {
  const color = MECHANISMS.hunting.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure species-figure';

  const svg = svgNode('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img' });
  svg.setAttribute('aria-label', 'The species on a body-size axis, with an arrow from each species to every species it hunts.');
  const defs = svgNode('defs');
  const uid = `sf${Math.random().toString(36).slice(2, 8)}`;
  const marker = svgNode('marker', { id: `${uid}-head`, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  marker.append(svgNode('path', { d: 'M 0 0 L 8 4 L 0 8 Z', fill: color }));
  defs.append(marker);
  const axis = svgNode('g', { class: 'nf-label' });
  const arcs = svgNode('g', { 'pointer-events': 'none' });
  const dots = svgNode('g');
  svg.append(defs, axis, arcs, dots);
  axis.append(svgNode('line', { x1: LEFT, x2: RIGHT, y1: AXIS_Y, y2: AXIS_Y, stroke: 'currentColor', 'stroke-opacity': 0.3 }));
  for (const value of [0.5, 1, 2, 4]) {
    const x = sizeToX(value);
    const tick = svgNode('text', { x, y: AXIS_Y + 30, 'text-anchor': 'middle', class: 'size-tick' });
    tick.textContent = `${value}`;
    axis.append(svgNode('line', { x1: x, x2: x, y1: AXIS_Y + 18, y2: AXIS_Y + 21, stroke: 'currentColor', 'stroke-opacity': 0.4 }), tick);
  }
  const axisLabel = svgNode('text', { x: RIGHT, y: AXIS_Y + 30, 'text-anchor': 'end', class: 'size-tick' });
  axisLabel.textContent = 'body size ×';
  axis.append(axisLabel);

  // k and KMax: the size window that draws the arrows.
  const windowControls = document.createElement('div');
  windowControls.className = 'radius-controls';
  const windowRows = {};
  for (const row of [
    { key: 'k', tag: 'k', label: 'smallest size ratio that hunts', path: 'relations.k', min: 1.01, max: 2, step: 0.01 },
    { key: 'KMax', tag: 'KMax', label: 'largest size ratio still worth chasing', path: 'relations.KMax', min: 1.5, max: 8, step: 0.05 },
  ]) {
    const line = document.createElement('div');
    line.className = 'radius-row';
    line.style.setProperty('--mech-color', color);
    const tag = Object.assign(document.createElement('span'), { className: 'radius-tag', textContent: row.tag, title: row.label });
    const input = Object.assign(document.createElement('input'), { type: 'range', min: row.min, max: row.max, step: row.step });
    input.setAttribute('aria-label', row.label);
    const readout = Object.assign(document.createElement('span'), { className: 'radius-value' });
    input.addEventListener('input', () => {
      const value = Number(input.value);
      relations = { ...relations, [row.key]: value };
      readout.textContent = value.toFixed(2);
      draw();
      onParamChange?.(row.path, value);
    });
    line.append(tag, input, readout);
    windowRows[row.key] = { input, readout };
    windowControls.append(line);
  }

  const list = document.createElement('div');
  list.className = 'species-list';
  const add = Object.assign(document.createElement('button'), { type: 'button', className: 'rule-toggle species-add', textContent: '+ Add species' });
  const tankControls = document.createElement('div');
  tankControls.className = 'radius-controls species-tank';
  const total = Object.assign(document.createElement('p'), { className: 'hint species-total' });
  const caption = document.createElement('figcaption');
  element.append(svg, windowControls, list, add, tankControls, total, caption);

  let config = null;
  let relations = null;
  let schools = [];
  let tank = null;
  let template = null;
  let dragging = null;
  const rows = [];
  const tankRows = {};

  for (const row of TANK_ROWS) {
    const line = document.createElement('div');
    line.className = 'radius-row';
    line.style.setProperty('--mech-color', MECHANISMS.walls.color);
    const tag = Object.assign(document.createElement('span'), { className: 'radius-tag', textContent: row.key[0].toUpperCase(), title: row.label });
    const input = Object.assign(document.createElement('input'), { type: 'range', min: row.min, max: row.max, step: row.step });
    input.setAttribute('aria-label', row.label);
    const readout = Object.assign(document.createElement('span'), { className: 'radius-value' });
    input.addEventListener('input', () => {
      tank = { ...tank, [row.key]: Number(input.value) };
      readout.textContent = `${Number(input.value).toFixed(1)} m`;
      draw();
    });
    input.addEventListener('change', () => commit({ tank }));
    line.append(tag, input, readout);
    tankRows[row.key] = { input, readout };
    tankControls.append(line);
  }

  add.addEventListener('click', () => {
    if (!schools.length) return;
    commit({ schools: [...schools, addedSpecies(schools, tank)] });
  });

  // A species of `size` keeping the identity and count of `school`.
  const resized = (school, size) =>
    speciesFromSize(template, size, {
      id: school.id,
      name: school.name,
      color: school.color,
      count: school.count,
      spawnRegion: school.spawnRegion,
    });

  function commit(change) {
    onSpeciesChange?.(change);
  }

  function buildRows() {
    list.replaceChildren();
    rows.length = 0;
    schools.forEach((school, index) => {
      const card = document.createElement('div');
      card.className = 'species-row';
      card.style.setProperty('--mech-color', school.color);
      const head = document.createElement('div');
      head.className = 'species-head';
      const swatch = Object.assign(document.createElement('span'), { className: 'species-swatch' });
      const name = Object.assign(document.createElement('span'), { className: 'species-name', textContent: school.name });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'radius-btn', textContent: '×', title: `Remove ${school.name}` });
      remove.disabled = schools.length <= 1;
      remove.addEventListener('click', () => commit({ schools: schools.filter((_, i) => i !== index) }));
      const derived = Object.assign(document.createElement('span'), { className: 'species-derived' });
      head.append(swatch, name, derived, remove);

      const sizeLine = document.createElement('div');
      sizeLine.className = 'radius-row';
      const sizeTag = Object.assign(document.createElement('span'), { className: 'radius-tag', textContent: 'size', title: 'body size, Gold = 1' });
      const sizeInput = Object.assign(document.createElement('input'), {
        type: 'range',
        min: Math.log2(MIN_SIZE),
        max: Math.log2(MAX_SIZE),
        step: 0.01,
        value: Math.log2(school.size),
      });
      sizeInput.setAttribute('aria-label', `${school.name} body size`);
      const sizeOut = Object.assign(document.createElement('span'), { className: 'radius-value' });
      sizeInput.addEventListener('input', () => {
        schools[index] = resized(schools[index], Number((2 ** Number(sizeInput.value)).toFixed(2)));
        draw();
      });
      sizeInput.addEventListener('change', () => commit({ schools }));
      sizeLine.append(sizeTag, sizeInput, sizeOut);

      const countLine = document.createElement('div');
      countLine.className = 'radius-row species-count';
      const countTag = Object.assign(document.createElement('span'), { className: 'radius-tag', textContent: 'count', title: 'how many fish' });
      const countWrap = Object.assign(document.createElement('div'), { className: 'species-count-wrap' });
      const countInput = Object.assign(document.createElement('input'), { type: 'range', min: 1, step: 1 });
      countInput.setAttribute('aria-label', `${school.name} head count`);
      const tick = Object.assign(document.createElement('span'), { className: 'species-tick' });
      countWrap.append(countInput, tick);
      const countOut = Object.assign(document.createElement('span'), { className: 'radius-value' });
      countInput.addEventListener('input', () => {
        const count = Number(countInput.value);
        schools[index] = { ...schools[index], count, targetNeighbors: Math.max(1, Math.min(8, count - 1)) };
        draw();
      });
      countInput.addEventListener('change', () => commit({ schools }));
      countLine.append(countTag, countWrap, countOut);

      card.append(head, sizeLine, countLine);
      list.append(card);
      rows.push({ sizeInput, sizeOut, countInput, countOut, tick, derived });
    });
  }

  function draw() {
    if (!config) return;
    const preview = { ...config, schools, tank: { ...config.tank, ...tank } };
    const links = foodWeb(schools, relations);

    arcs.replaceChildren();
    for (const { hunter, prey } of links) {
      const x1 = sizeToX(schools[hunter].size);
      const x2 = sizeToX(schools[prey].size);
      const lift = 14 + Math.abs(x1 - x2) * 0.32;
      const mid = (x1 + x2) / 2;
      arcs.append(
        svgNode('path', {
          d: `M ${x1.toFixed(1)} ${AXIS_Y - 9} Q ${mid.toFixed(1)} ${(AXIS_Y - 9 - lift * 2).toFixed(1)} ${x2.toFixed(1)} ${AXIS_Y - 9}`,
          fill: 'none',
          stroke: color,
          'stroke-width': 1.4,
          'stroke-opacity': 0.75,
          'marker-end': `url(#${uid}-head)`,
        })
      );
    }
    dots.replaceChildren();
    schools.forEach((school, index) => {
      const x = sizeToX(school.size);
      const dot = svgNode('circle', { cx: x, cy: AXIS_Y, r: 7, fill: school.color, stroke: 'var(--paper, #fff)', 'stroke-width': 1.5, class: 'species-dot' });
      dot.dataset.index = String(index);
      const label = svgNode('text', { x, y: AXIS_Y + 18, 'text-anchor': 'middle', class: 'nf-label species-label', fill: school.color });
      label.textContent = school.name;
      dots.append(dot, label);
    });

    let sum = 0;
    schools.forEach((school, index) => {
      const row = rows[index];
      if (!row) return;
      sum += school.count;
      const suggested = suggestedCount(school.size, preview.tank);
      const max = Math.max(600, suggested * 2, school.count);
      row.countInput.max = String(max);
      if (document.activeElement !== row.countInput) row.countInput.value = String(school.count);
      row.countOut.textContent = String(school.count);
      row.tick.style.left = `${((suggested - 1) / Math.max(max - 1, 1)) * 100}%`;
      row.tick.title = `By scaling: about ${suggested}`;
      row.tick.dataset.label = `≈${suggested}`;
      if (document.activeElement !== row.sizeInput) row.sizeInput.value = String(Math.log2(school.size));
      row.sizeOut.textContent = `${school.size.toFixed(2)}×`;
      const speed = effectiveMaxSpeed(preview, school);
      const turn = effectiveTurnSpeed(preview, school);
      row.derived.textContent = `${speed.toFixed(2)} m/s · ${turn.toFixed(1)} rad/s · sees ${school.cohesionRadius.toFixed(2)} m`;
    });
    for (const row of TANK_ROWS) {
      const entry = tankRows[row.key];
      if (document.activeElement !== entry.input) entry.input.value = String(tank[row.key]);
      entry.readout.textContent = `${tank[row.key].toFixed(1)} m`;
    }
    for (const [key, entry] of Object.entries(windowRows)) {
      if (document.activeElement !== entry.input) entry.input.value = String(relations[key]);
      entry.readout.textContent = relations[key].toFixed(2);
    }
    total.textContent = `${sum} fish in all${sum > MAX_TOTAL ? ' · many fish: the tank may run slowly' : ''}.`;
    caption.replaceChildren(
      Object.assign(document.createElement('p'), {
        textContent: `${links.length} hunting link${links.length === 1 ? '' : 's'}. A species hunts another when it is between k and KMax times bigger; the arrows follow from the sizes alone. Drag a dot or a size slider to change a species: its speed, turning and every radius follow from its size. The tick on each count slider is what the scaling law suggests for that size in this tank (Damuth’s law: fewer of bigger fish); any count can be set.`,
      }),
      Object.assign(document.createElement('p'), {
        className: 'hint',
        textContent: 'Changing a species or the tank restarts the fish. Fish do not breed or starve here, so hunting only thins the prey; press Reset fish to start again.',
      })
    );
  }

  const pointX = (event) => {
    const box = svg.getBoundingClientRect();
    return ((event.clientX - box.left) / box.width) * WIDTH;
  };
  svg.addEventListener('pointerdown', (event) => {
    const index = event.target?.dataset?.index;
    if (index === undefined) return;
    dragging = Number(index);
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (dragging === null) return;
    schools[dragging] = resized(schools[dragging], Number(xToSize(pointX(event)).toFixed(2)));
    draw();
  });
  const release = () => {
    if (dragging === null) return;
    dragging = null;
    commit({ schools });
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  return {
    element,
    update(state) {
      const next = state?.config;
      if (!next || next === config) return;
      const rebuilt =
        !config ||
        next.schools.length !== schools.length ||
        next.schools.some((school, i) => school.id !== schools[i]?.id || school.size !== schools[i]?.size || school.count !== schools[i]?.count) ||
        TANK_ROWS.some(({ key }) => next.tank[key] !== config.tank[key]);
      config = next;
      relations = { ...next.relations };
      if (dragging !== null) return;
      if (rebuilt) {
        schools = next.schools.map((school) => ({ ...school }));
        tank = { width: next.tank.width, height: next.tank.height, depth: next.tank.depth };
        // New sizes are scaled from Gold as it is now (with any panel edits),
        // or from tier 5's Gold if the reader removed it.
        template =
          next.schools.find((school) => school.id === 'gold') ??
          tierConfig(5).schools.find((school) => school.id === 'gold');
        buildRows();
      }
      draw();
    },
    highlight() {},
  };
}
