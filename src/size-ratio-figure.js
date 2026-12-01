/**
 * Tier 3's "who hunts whom" strip: body-size ratio (larger over smaller) on a
 * log axis, with the band where the larger fish hunts. Below k they are
 * peers; from k up to KMax the larger one hunts; past KMax the smaller one is
 * too small to chase. The hysteresis strips at both edges are where a hunt
 * already on keeps going (experiment-model.js: relationForRatio). Each pair
 * of schools is a marker at its ratio.
 *
 * k can be set here, by its slider or by dragging its edge on the strip.
 * KMax belongs to tier 5 and is only shown.
 */

import { MECHANISMS } from './mechanisms.js';
import { relationForRatio } from './experiment-model.js';
import { svgNode } from './neighbor-figure.js';

const WIDTH = 320;
const HEIGHT = 104;
const LEFT = 14;
const RIGHT = WIDTH - 14;
const BAND_Y = 40;
const BAND_H = 18;
const MIN_RATIO = 1;
const MAX_RATIO = 4;
const K_SPEC = { min: 1.01, max: 2, step: 0.01 };

/** Screen x of a size ratio on the log axis. */
export function ratioToX(ratio) {
  const t = Math.log(Math.max(MIN_RATIO, Math.min(MAX_RATIO, ratio))) / Math.log(MAX_RATIO / MIN_RATIO);
  return LEFT + t * (RIGHT - LEFT);
}

/** Size ratio at screen x, the inverse of ratioToX. */
export function xToRatio(x) {
  const t = Math.max(0, Math.min(1, (x - LEFT) / (RIGHT - LEFT)));
  return MIN_RATIO * (MAX_RATIO / MIN_RATIO) ** t;
}

/** Every pair of schools with different sizes, larger first. */
export function sizePairs(schools) {
  const pairs = [];
  for (let i = 0; i < schools.length; i += 1) {
    for (let j = 0; j < schools.length; j += 1) {
      if (i === j || !(schools[i].size > schools[j].size)) continue;
      pairs.push({ big: schools[i], small: schools[j], ratio: schools[i].size / schools[j].size });
    }
  }
  return pairs;
}

export function createSizeRatioFigure({ onParamChange, onParamReset } = {}) {
  const color = MECHANISMS.hunting.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure size-ratio-figure';

  const controls = document.createElement('div');
  controls.className = 'radius-controls';
  const row = document.createElement('div');
  row.className = 'radius-row';
  row.style.setProperty('--mech-color', color);
  const tag = document.createElement('span');
  tag.className = 'radius-tag';
  tag.textContent = 'k';
  tag.title = 'size ratio from which the larger fish hunts';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(K_SPEC.min);
  input.max = String(K_SPEC.max);
  input.step = String(K_SPEC.step);
  input.setAttribute('aria-label', 'size ratio from which the larger fish hunts');
  const readout = document.createElement('span');
  readout.className = 'radius-value';
  const tools = document.createElement('div');
  tools.className = 'radius-tools';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'radius-btn';
  reset.textContent = '↺';
  reset.title = 'Reset to this tier’s value';
  tools.append(reset);
  row.append(tag, input, readout, tools);
  controls.append(row);

  const svg = svgNode('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img' });
  svg.setAttribute('aria-label', 'Body-size ratio of each pair of schools against the band where the larger one hunts');
  const caption = document.createElement('figcaption');
  element.append(controls, svg, caption);

  const peer = svgNode('rect', { y: BAND_Y, height: BAND_H, fill: 'currentColor', 'fill-opacity': 0.06 });
  const hunt = svgNode('rect', { y: BAND_Y, height: BAND_H, fill: color, 'fill-opacity': 0.28 });
  const tooSmall = svgNode('rect', { y: BAND_Y, height: BAND_H, fill: 'currentColor', 'fill-opacity': 0.03 });
  const lowHyst = svgNode('rect', { y: BAND_Y, height: BAND_H, fill: color, 'fill-opacity': 0.12 });
  const highHyst = svgNode('rect', { y: BAND_Y, height: BAND_H, fill: color, 'fill-opacity': 0.12 });
  const frame = svgNode('rect', { x: LEFT, y: BAND_Y, width: RIGHT - LEFT, height: BAND_H, fill: 'none', stroke: 'currentColor', 'stroke-opacity': 0.25 });
  const kEdge = svgNode('line', { y1: BAND_Y - 6, y2: BAND_Y + BAND_H + 6, stroke: color, 'stroke-width': 2 });
  const kHandle = svgNode('rect', { y: BAND_Y - 8, width: 14, height: BAND_H + 16, fill: 'transparent', class: 'k-handle' });
  const maxEdge = svgNode('line', { y1: BAND_Y, y2: BAND_Y + BAND_H, stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '2 2' });
  const labels = svgNode('g', { class: 'nf-label' });
  const ticks = svgNode('g', { class: 'nf-label' });
  for (const value of [1, 1.5, 2, 3, 4]) {
    const x = ratioToX(value);
    ticks.append(
      svgNode('line', { x1: x, x2: x, y1: BAND_Y + BAND_H, y2: BAND_Y + BAND_H + 3, stroke: 'currentColor', 'stroke-opacity': 0.4 }),
      Object.assign(svgNode('text', { x, y: BAND_Y + BAND_H + 13, 'text-anchor': 'middle', class: 'size-tick' }), { textContent: `${value}×` })
    );
  }
  const markers = svgNode('g');
  svg.append(peer, tooSmall, hunt, lowHyst, highHyst, frame, maxEdge, kEdge, ticks, labels, markers, kHandle);

  let relations = null;
  let schools = [];
  let dragging = false;

  function text(x, y, value, anchor = 'middle', className = 'size-band-label') {
    const node = svgNode('text', { x, y, 'text-anchor': anchor, class: className });
    node.textContent = value;
    return node;
  }

  function draw() {
    if (!relations) return;
    const { k, hysteresis } = relations;
    const kMax = relations.KMax > k ? relations.KMax : MAX_RATIO;
    const xK = ratioToX(k);
    const xMax = ratioToX(kMax);
    const span = (rect, a, b) => {
      rect.setAttribute('x', Math.min(a, b).toFixed(1));
      rect.setAttribute('width', Math.max(0, Math.abs(b - a)).toFixed(1));
    };
    span(peer, LEFT, xK);
    span(hunt, xK, xMax);
    span(tooSmall, xMax, RIGHT);
    span(lowHyst, ratioToX(Math.max(1, k - hysteresis)), xK);
    span(highHyst, xMax, ratioToX(kMax + hysteresis));
    for (const line of [kEdge]) {
      line.setAttribute('x1', xK);
      line.setAttribute('x2', xK);
    }
    kHandle.setAttribute('x', xK - 7);
    maxEdge.setAttribute('x1', xMax);
    maxEdge.setAttribute('x2', xMax);
    labels.replaceChildren(
      text((LEFT + xK) / 2, BAND_Y + 12.5, 'peers'),
      text((xK + xMax) / 2, BAND_Y + 12.5, 'hunts', 'middle', 'size-band-label is-hunt'),
      text((xMax + RIGHT) / 2, BAND_Y + 12.5, 'too small'),
      text(xK, BAND_Y - 9, `k ${k.toFixed(2)}`, 'middle', 'size-edge-label'),
      text(xMax, BAND_Y - 9, `KMax ${kMax.toFixed(2)}`, 'middle', 'size-edge-label is-faint')
    );
    markers.replaceChildren();
    const pairs = sizePairs(schools);
    pairs.forEach((pair, index) => {
      const x = ratioToX(pair.ratio);
      const y = BAND_Y + BAND_H + 26 + (index % 2) * 11;
      const relation = relationForRatio(pair.ratio, relations);
      markers.append(
        svgNode('line', { x1: x, x2: x, y1: BAND_Y - 2, y2: y - 8, stroke: pair.big.color, 'stroke-width': 1.6 }),
        svgNode('circle', { cx: x, cy: BAND_Y + BAND_H / 2, r: 4, fill: pair.big.color, stroke: 'var(--paper, #fff)', 'stroke-width': 1.2 }),
        text(x, y, `${pair.big.name} ÷ ${pair.small.name} ${pair.ratio.toFixed(2)} · ${relation === 'pursuit' ? 'hunts' : relation === 'peer' ? 'peers' : 'ignores'}`, 'middle', 'size-pair-label')
      );
    });
    if (document.activeElement !== input) input.value = String(k);
    readout.textContent = k.toFixed(2);
    caption.replaceChildren(
      Object.assign(document.createElement('p'), {
        textContent:
          'Only the ratio of body sizes decides. From k up the larger fish hunts the smaller; past KMax (set at tier 5) the smaller is too small to chase. A hunt already on keeps going a little past both edges (the paler strips), so it does not flicker on and off at an edge. Drag k, or its edge on the strip.',
      })
    );
  }

  function setK(value) {
    if (!relations) return;
    const k = Math.max(K_SPEC.min, Math.min(K_SPEC.max, Number(value.toFixed(2))));
    relations = { ...relations, k };
    draw();
    onParamChange?.('relations.k', k);
  }
  input.addEventListener('input', () => setK(Number(input.value)));
  reset.addEventListener('click', () => {
    const value = onParamReset?.('relations.k');
    if (Number.isFinite(value) && relations) {
      relations = { ...relations, k: value };
      draw();
    }
  });
  const pointX = (event) => {
    const box = svg.getBoundingClientRect();
    return ((event.clientX - box.left) / box.width) * WIDTH;
  };
  kHandle.addEventListener('pointerdown', (event) => {
    dragging = true;
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (dragging) setK(xToRatio(pointX(event)));
  });
  const release = () => {
    dragging = false;
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  return {
    element,
    update(state) {
      const config = state?.config;
      if (!config) return;
      schools = config.schools ?? [];
      if (!dragging) relations = { ...config.relations };
      draw();
    },
    highlight() {},
  };
}
