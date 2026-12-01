/**
 * Tier 4's rise filter figure, drawn the way a filter is in a signals lab:
 * the filter's weights as stems, then its response to a step. Here the step
 * is a hunter arriving (panic input 0 to 1) and, later, leaving (1 to 0).
 *
 * The numbers are the engine's: the weights are panicRiseWeights at the
 * tank's step, and the response is panicWaveStep (the figure twin of
 * _updatePanicWave) run on one fish with a hunter on top of it. On the way
 * down a faint dashed line shows the filter alone, which would fall as fast
 * as it rose; the slow fade is what keeps panic up.
 */

import { MECHANISMS } from './mechanisms.js';
import { panicRiseWeights } from './experiment-simulation.js';
import { calmState, panicWaveStep } from './panic-wave-figure.js';
import { svgNode } from './neighbor-figure.js';

const WIDTH = 320;
const LEFT = 30;
const RIGHT = WIDTH - 10;
const TOP_Y = 14;
const TOP_H = 64;
const STEP_Y = 112;
const STEP_H = 92;
const HEIGHT = STEP_Y + STEP_H + 28;
const INPUT_COLOR = '#4a78b0';
// Steps of calm before the hunter arrives, and how long it stays, at least.
const LEAD_STEPS = 4;
const MIN_ON_STEPS = 18;

/**
 * The step response at time step `dt`: `lead` calm steps, the hunter for `on`
 * steps, then gone for `off`. Returns the input u, the panic p (filter, then
 * the slow fade), and the filter alone (what p would be without the fade).
 */
export function riseAndFade({ rise, fade, dt, lead = LEAD_STEPS, on, off }) {
  const weights = panicRiseWeights(rise, dt);
  const fish = [{ x: 0, y: 0, heading: 0 }];
  // A hunter on top of the fish, threat 1, gain 1: input exactly 1.
  const params = { threatRadius: 1, sensingBoost: 0, gain: 1, reach: 1, fov: 360, fade, dt, weights };
  const state = calmState(1, weights);
  const input = [];
  const panic = [];
  const filterOnly = [];
  const total = lead + on + off;
  for (let step = 0; step < total; step += 1) {
    const present = step >= lead && step < lead + on;
    const result = panicWaveStep(fish, present ? { x: 0, y: 0 } : null, params, state);
    input.push(result.input[0]);
    panic.push(result.panic[0]);
    let filtered = 0;
    for (let k = 0; k < weights.length; k += 1) filtered += weights[k] * (input[step - k] ?? 0);
    filterOnly.push(filtered);
  }
  return { weights, input, panic, filterOnly };
}

export function createRiseFilterFigure({ onParamChange, onParamReset } = {}) {
  const color = MECHANISMS.flee.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure rise-figure';

  const ROWS = [
    { key: 'rise', tag: 't rise', label: 'rise time', path: 'relations.panicRiseTime', min: 0, max: 1, step: 0.017 },
    { key: 'fade', tag: 't fade', label: 'fade time', path: 'relations.panicFadeTime', min: 0.05, max: 5, step: 0.05 },
  ];
  const controls = document.createElement('div');
  controls.className = 'radius-controls';
  const rows = {};
  let params = null;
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
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'radius-btn';
    reset.textContent = '↺';
    reset.title = 'Reset to this tier’s value';
    reset.addEventListener('click', () => {
      const value = onParamReset?.(row.path);
      if (Number.isFinite(value)) setLocal(row, value);
    });
    const tools = document.createElement('div');
    tools.className = 'radius-tools';
    tools.append(reset);
    input.addEventListener('input', () => {
      setLocal(row, Number(input.value));
      onParamChange?.(row.path, Number(input.value));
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
    entry.readout.textContent = `${value.toFixed(2)} s`;
    draw();
  }

  const svg = svgNode('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img' });
  svg.setAttribute('aria-label', 'The rise filter’s weights as stems, and the panic of one fish when a hunter arrives and later leaves.');
  const caption = document.createElement('figcaption');
  element.append(controls, svg, caption);

  const layers = {
    top: svgNode('g'),
    step: svgNode('g'),
  };
  svg.append(layers.top, layers.step);

  const text = (x, y, value, attrs = {}) => {
    const node = svgNode('text', { x, y, class: 'nf-label', ...attrs });
    node.textContent = value;
    return node;
  };
  const axes = (x0, x1, y, h, yTicks, title) => {
    const g = svgNode('g');
    g.append(
      svgNode('rect', { x: x0, y, width: x1 - x0, height: h, fill: 'none', stroke: 'currentColor', 'stroke-opacity': 0.25 }),
      text((x0 + x1) / 2, y - 4, title, { 'text-anchor': 'middle', class: 'nf-label rise-title' })
    );
    for (const [value, label] of yTicks) {
      const ty = y + h - value * h;
      g.append(svgNode('line', { x1: x0, x2: x1, y1: ty, y2: ty, stroke: 'currentColor', 'stroke-opacity': 0.08 }));
      if (label) g.append(text(x0 - 4, ty + 3, label, { 'text-anchor': 'end' }));
    }
    return g;
  };

  function draw() {
    if (!params) return;
    const dt = params.dt;
    const weights = panicRiseWeights(params.rise, dt);
    const n = weights.length;
    const on = Math.max(MIN_ON_STEPS, n * 3);
    const off = Math.max(24, Math.min(150, Math.round((params.fade * 2) / dt)));
    const response = riseAndFade({ rise: params.rise, fade: params.fade, dt, on, off });

    // Top: the weights, one stem per step.
    const maxW = Math.max(...weights);
    const top = layers.top;
    top.replaceChildren(axes(LEFT, RIGHT, TOP_Y, TOP_H, [[0, '0'], [1, maxW.toFixed(2)]], `Filter: ${n} weights h_k, summing to 1`));
    const topStep = Math.min(26, (RIGHT - LEFT - 20) / Math.max(n, 1));
    const topStart = (LEFT + RIGHT) / 2 - (topStep * (n - 1)) / 2;
    weights.forEach((w, k) => {
      const x = topStart + k * topStep;
      const y = TOP_Y + TOP_H - (w / maxW) * TOP_H;
      top.append(
        svgNode('line', { x1: x, x2: x, y1: TOP_Y + TOP_H, y2: y, stroke: INPUT_COLOR, 'stroke-width': 1.2 }),
        svgNode('circle', { cx: x, cy: y, r: 2.6, fill: 'var(--paper, #fff)', stroke: INPUT_COLOR, 'stroke-width': 1.2 })
      );
      if (n <= 13) top.append(text(x, TOP_Y + TOP_H + 10, String(k + 1), { 'text-anchor': 'middle' }));
    });

    // Bottom: two panels with their own time axis, so the short rise is not
    // squeezed by the long fade. Left: the hunter arrives. Right: it leaves.
    const step = layers.step;
    step.replaceChildren();
    const offAt = LEAD_STEPS + on;
    const mid = LEFT + (RIGHT - LEFT) * 0.42;
    const ticks = [[0, '0'], [0.5, '0.5'], [1, '1']];
    const panel = (x0, x1, from, to, title, ticksShown, mark, markLabel) => {
      step.append(axes(x0, x1, STEP_Y, STEP_H, ticksShown, title));
      const count = to - from;
      const sx = (x1 - x0 - 8) / Math.max(count - 1, 1);
      const xOf = (i) => x0 + 4 + (i - from) * sx;
      const yOf = (v) => STEP_Y + STEP_H - v * STEP_H;
      const small = count > 40;
      for (let i = from; i < to; i += 1) {
        const u = response.input[i];
        if (u > 0) step.append(svgNode('line', { x1: xOf(i), x2: xOf(i), y1: yOf(0), y2: yOf(u), stroke: INPUT_COLOR, 'stroke-width': small ? 0.8 : 1.1, 'stroke-opacity': 0.55 }));
      }
      if (mark >= from) {
        step.append(
          svgNode('line', { x1: xOf(mark), x2: xOf(mark), y1: STEP_Y, y2: STEP_Y + STEP_H, stroke: 'currentColor', 'stroke-opacity': 0.3, 'stroke-dasharray': '2 2' }),
          text(xOf(mark) + 3, STEP_Y + STEP_H + 11, markLabel)
        );
      }
      return { xOf, yOf, small };
    };

    const arrive = panel(LEFT, mid, 0, Math.min(offAt, LEAD_STEPS + n * 2 + 4), 'Hunter arrives', ticks, LEAD_STEPS, 'arrives');
    for (let i = 0; i < Math.min(offAt, LEAD_STEPS + n * 2 + 4); i += 1) {
      step.append(svgNode('circle', { cx: arrive.xOf(i), cy: arrive.yOf(response.panic[i]), r: 2.4, fill: 'none', stroke: color, 'stroke-width': 1.1 }));
    }
    const riseEnd = LEAD_STEPS + n - 1;
    step.append(
      svgNode('line', { x1: arrive.xOf(LEAD_STEPS), x2: arrive.xOf(riseEnd), y1: STEP_Y + STEP_H + 18, y2: STEP_Y + STEP_H + 18, stroke: color, 'stroke-width': 1.4 }),
      text(arrive.xOf(riseEnd) + 3, STEP_Y + STEP_H + 21, `${n} steps`, { fill: color })
    );

    const from = offAt - 4;
    const to = offAt + off;
    const leave = panel(mid + 14, RIGHT, from, to, 'Hunter leaves', [[0, ''], [0.5, ''], [1, '']], offAt, 'leaves');
    const dashed = response.filterOnly
      .map((v, i) => (i >= offAt - 1 && i < to ? `${i === offAt - 1 ? 'M' : 'L'} ${leave.xOf(i).toFixed(1)} ${leave.yOf(v).toFixed(1)}` : ''))
      .join(' ');
    step.append(svgNode('path', { d: dashed, fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '3 2', 'stroke-opacity': 0.6 }));
    for (let i = from; i < to; i += 1) {
      step.append(svgNode('circle', { cx: leave.xOf(i), cy: leave.yOf(response.panic[i]), r: leave.small ? 1.5 : 2.2, fill: 'none', stroke: color, 'stroke-width': 1 }));
    }
    // Legend, in the empty top right of the fade panel.
    const lx = RIGHT - 70;
    step.append(
      svgNode('line', { x1: lx, x2: lx, y1: STEP_Y + 16, y2: STEP_Y + 8, stroke: INPUT_COLOR, 'stroke-opacity': 0.7 }),
      text(lx + 6, STEP_Y + 15, 'input u'),
      svgNode('circle', { cx: lx, cy: STEP_Y + 26, r: 2.2, fill: 'none', stroke: color }),
      text(lx + 6, STEP_Y + 29, 'panic p'),
      svgNode('line', { x1: lx - 4, x2: lx + 3, y1: STEP_Y + 40, y2: STEP_Y + 40, stroke: color, 'stroke-dasharray': '3 2', 'stroke-opacity': 0.7 }),
      text(lx + 6, STEP_Y + 43, 'filter alone'),
      text(RIGHT, STEP_Y + STEP_H + 21, `${off} steps of ${(dt * 1000).toFixed(1)} ms`, { 'text-anchor': 'end' })
    );

    caption.replaceChildren(
      Object.assign(document.createElement('p'), {
        textContent: `Top: the ${weights.length} weights h_k, a triangle over the rise time that sums to one. Bottom: one fish’s panic (circles) when a hunter appears on top of it (input 1) and later leaves (input 0). Panic rises in an S-curve and reaches 1 after exactly ${weights.length} steps. When the hunter leaves, the filter alone (dashed) would drop just as fast; panic instead fades with time constant t fade.`,
      }),
      Object.assign(document.createElement('p'), {
        className: 'hint',
        textContent: 'Same weights and same steps as the tank. The same filter runs on panic passed on by a neighbor, so each hop of the wave takes about the rise time.',
      })
    );
  }

  return {
    element,
    update(state) {
      const config = state?.config;
      if (!config) return;
      const next = {
        rise: config.relations.panicRiseTime ?? 0,
        fade: config.relations.panicFadeTime ?? 1,
        dt: config.runtime.fixedDt ?? 1 / 60,
      };
      if (params && next.rise === params.rise && next.fade === params.fade && next.dt === params.dt) return;
      params = next;
      for (const { row, input, readout } of Object.values(rows)) {
        if (document.activeElement !== input) input.value = String(params[row.key]);
        readout.textContent = `${params[row.key].toFixed(2)} s`;
      }
      draw();
    },
    highlight() {},
  };
}
