/**
 * Tier 6's terrain figure: the tank seen from above, with its obstacles.
 * Drag a shape to move it; each has a row of sliders for its size (and turn,
 * and height for a ring); add or remove boxes, pillars and rings. The tank
 * gets a new distance field when a drag or a slider is let go.
 *
 * The shapes are the engine's (distance-field.js): a box is a stone resting
 * on the floor, a pillar runs from floor to ceiling, a ring is a panel with a
 * round hole. Seen from above a ring is a thin bar with a gap where the hole
 * is. Every shape blocks sight as well as swimming.
 */

import { MECHANISMS } from './mechanisms.js';
import { svgNode } from './neighbor-figure.js';

const WIDTH = 320;
const PAD = 12;
const STONE = '#d8d0c1';
const EDGE = '#8f887a';

const SPECS = {
  box: [
    { key: 'width', label: 'width', min: 0.1, max: 2.5, step: 0.05, unit: ' m' },
    { key: 'depth', label: 'depth', min: 0.1, max: 2, step: 0.05, unit: ' m' },
    { key: 'height', label: 'height', min: 0.1, max: 2.5, step: 0.05, unit: ' m' },
    { key: 'rotationY', label: 'turn', min: -Math.PI / 2, max: Math.PI / 2, step: 0.05, degrees: true },
  ],
  pillar: [{ key: 'radius', label: 'radius', min: 0.05, max: 0.8, step: 0.01, unit: ' m' }],
  ring: [
    { key: 'width', label: 'size', min: 0.4, max: 2.5, step: 0.05, unit: ' m' },
    { key: 'holeDiameter', label: 'hole', min: 0.1, max: 2, step: 0.05, unit: ' m' },
    { key: 'y', label: 'height', min: -1.5, max: 1.5, step: 0.05, unit: ' m' },
    { key: 'rotationY', label: 'turn', min: -Math.PI / 2, max: Math.PI / 2, step: 0.05, degrees: true },
  ],
};
const NAMES = { box: 'Stone', pillar: 'Pillar', ring: 'Ring' };

/** A new obstacle of `type`, near the middle of `tank`, resting on its floor. */
export function newObstacle(type, tank) {
  const floor = -tank.height / 2;
  if (type === 'pillar') return { enabled: true, type, x: 0, z: 0, radius: 0.2 };
  if (type === 'ring') {
    return {
      enabled: true,
      type,
      x: 0,
      y: 0,
      z: 0,
      rotationX: 0,
      rotationY: 0.9,
      rotationZ: 0,
      width: 1.2,
      height: 1.2,
      thickness: 0.1,
      holeDiameter: 0.75,
      frameDepth: 0.12,
    };
  }
  return {
    enabled: true,
    type: 'box',
    x: 0,
    y: floor + 0.3,
    z: 0,
    rotationX: 0,
    rotationY: 0,
    rotationZ: 0,
    width: 0.8,
    height: 0.6,
    depth: 0.6,
  };
}

/** Keeps a changed obstacle valid: a stone stays on the floor, a ring square and its hole inside it. */
export function settleObstacle(obstacle, tank) {
  const next = { ...obstacle };
  if (next.type === 'box') next.y = -tank.height / 2 + next.height / 2;
  if (next.type === 'ring') {
    next.height = next.width;
    next.holeDiameter = Math.min(next.holeDiameter, next.width - 0.1);
    const limit = tank.height / 2 - next.width / 2;
    next.y = Math.max(-limit, Math.min(limit, next.y));
  }
  return next;
}

export function createTerrainFigure({ onObstaclesChange } = {}) {
  const color = MECHANISMS.walls.color;
  const element = document.createElement('figure');
  element.className = 'neighbor-figure terrain-figure';
  const svg = svgNode('svg', { role: 'img' });
  svg.setAttribute('aria-label', 'The tank seen from above with its obstacles, which can be dragged.');
  const shapes = svgNode('g');
  const tankRect = svgNode('rect', { fill: 'var(--paper, #fff)', stroke: EDGE, 'stroke-width': 1.2, rx: 3 });
  const label = svgNode('text', { class: 'nf-label', 'text-anchor': 'end' });
  svg.append(tankRect, shapes, label);
  const addRow = document.createElement('div');
  addRow.className = 'layer-toggles terrain-add';
  for (const type of ['box', 'pillar', 'ring']) {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'rule-toggle', textContent: `+ ${NAMES[type]}` });
    button.style.setProperty('--mech-color', color);
    button.addEventListener('click', () => {
      if (!obstacles) return;
      const ids = new Set(Object.keys(obstacles));
      let n = 1;
      while (ids.has(`${type}-${n}`)) n += 1;
      obstacles = { ...obstacles, enabled: true, [`${type}-${n}`]: newObstacle(type, tank) };
      commit();
    });
    addRow.append(button);
  }
  const list = document.createElement('div');
  list.className = 'species-list terrain-list';
  const caption = document.createElement('figcaption');
  element.append(svg, addRow, list, caption);

  let config = null;
  let tank = null;
  let obstacles = null;
  let scale = 50;
  let height = 140;
  let dragging = null;

  const entries = () =>
    Object.entries(obstacles ?? {}).filter(([key, value]) => key !== 'enabled' && value && typeof value === 'object' && value.enabled);

  function commit() {
    onObstaclesChange?.(obstacles);
  }

  const toScreen = (x, z) => [WIDTH / 2 + x * scale, height / 2 + z * scale];

  function draw() {
    if (!tank) return;
    scale = (WIDTH - PAD * 2) / tank.width;
    height = tank.depth * scale + PAD * 2;
    svg.setAttribute('viewBox', `0 0 ${WIDTH} ${height.toFixed(1)}`);
    tankRect.setAttribute('x', PAD);
    tankRect.setAttribute('y', PAD);
    tankRect.setAttribute('width', (WIDTH - PAD * 2).toFixed(1));
    tankRect.setAttribute('height', (tank.depth * scale).toFixed(1));
    label.setAttribute('x', WIDTH - PAD - 4);
    label.setAttribute('y', height - PAD - 4);
    label.textContent = `${tank.width} × ${tank.depth} m, from above`;
    shapes.replaceChildren();
    for (const [id, o] of entries()) {
      const [sx, sy] = toScreen(o.x, o.z);
      const group = svgNode('g', { class: 'terrain-shape' });
      group.dataset.id = id;
      // Seen from above, a turn about the vertical axis by rotationY is a
      // turn on screen by the same angle (x right, z down).
      const turn = (-(o.rotationY ?? 0) * 180) / Math.PI;
      if (o.type === 'pillar') {
        group.append(svgNode('circle', { cx: sx, cy: sy, r: (o.radius * scale).toFixed(1), fill: STONE, stroke: EDGE, 'stroke-width': 1.2 }));
      } else if (o.type === 'box') {
        const w = o.width * scale;
        const d = o.depth * scale;
        group.append(
          svgNode('rect', { x: sx - w / 2, y: sy - d / 2, width: w, height: d, rx: 2, fill: STONE, stroke: EDGE, 'stroke-width': 1.2, transform: `rotate(${turn} ${sx} ${sy})` })
        );
      } else {
        const w = o.width * scale;
        const t = Math.max(3, o.thickness * 2 * scale);
        const hole = o.holeDiameter * scale;
        const side = (w - hole) / 2;
        const g = svgNode('g', { transform: `rotate(${turn} ${sx} ${sy})` });
        g.append(
          svgNode('rect', { x: sx - w / 2, y: sy - t / 2, width: side, height: t, fill: STONE, stroke: EDGE, 'stroke-width': 1 }),
          svgNode('rect', { x: sx + hole / 2, y: sy - t / 2, width: side, height: t, fill: STONE, stroke: EDGE, 'stroke-width': 1 }),
          svgNode('line', { x1: sx - hole / 2, x2: sx + hole / 2, y1: sy, y2: sy, stroke: EDGE, 'stroke-dasharray': '2 2', 'stroke-opacity': 0.6 })
        );
        group.append(g);
      }
      // A generous invisible handle, so small shapes are easy to grab.
      const grab = svgNode('circle', { cx: sx, cy: sy, r: Math.max(12, (o.radius ?? o.width / 2) * scale), fill: 'transparent', class: 'neighbor-handle' });
      grab.dataset.id = id;
      group.append(grab);
      const name = svgNode('text', { x: sx, y: sy + 3, 'text-anchor': 'middle', class: 'nf-label terrain-name', 'pointer-events': 'none' });
      name.textContent = id;
      group.append(name);
      shapes.append(group);
    }
  }

  function format(spec, value) {
    if (spec.degrees) return `${Math.round((value * 180) / Math.PI)}°`;
    return `${value.toFixed(2)}${spec.unit ?? ''}`;
  }

  function buildRows() {
    list.replaceChildren();
    for (const [id, o] of entries()) {
      const card = document.createElement('div');
      card.className = 'species-row';
      card.style.setProperty('--mech-color', color);
      const head = document.createElement('div');
      head.className = 'species-head';
      const name = Object.assign(document.createElement('span'), { className: 'species-name', textContent: `${NAMES[o.type] ?? o.type} · ${id}` });
      const spacer = Object.assign(document.createElement('span'), { className: 'species-derived' });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'radius-btn', textContent: '×', title: `Remove ${id}` });
      remove.addEventListener('click', () => {
        const next = { ...obstacles };
        delete next[id];
        obstacles = next;
        commit();
      });
      head.append(name, spacer, remove);
      card.append(head);
      for (const spec of SPECS[o.type] ?? []) {
        const line = document.createElement('div');
        line.className = 'radius-row';
        const tag = Object.assign(document.createElement('span'), { className: 'radius-tag', textContent: spec.label });
        const input = Object.assign(document.createElement('input'), { type: 'range', min: spec.min, max: spec.max, step: spec.step, value: o[spec.key] });
        input.setAttribute('aria-label', `${id} ${spec.label}`);
        const out = Object.assign(document.createElement('span'), { className: 'radius-value', textContent: format(spec, o[spec.key]) });
        input.addEventListener('input', () => {
          obstacles = { ...obstacles, [id]: settleObstacle({ ...obstacles[id], [spec.key]: Number(input.value) }, tank) };
          out.textContent = format(spec, Number(input.value));
          draw();
        });
        input.addEventListener('change', commit);
        line.append(tag, input, out);
        card.append(line);
      }
      list.append(card);
    }
    caption.replaceChildren(
      Object.assign(document.createElement('p'), {
        textContent: 'Drag a shape to move it. Fish steer around every shape the way they steer from the walls, and a shape between two fish hides each from the other: they do not school, hunt, sense or pass panic through it.',
      }),
      Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Each change rebuilds the tank’s distance field; the fish keep swimming.' })
    );
  }

  const pointer = (event) => {
    const box = svg.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * WIDTH;
    const sy = ((event.clientY - box.top) / box.height) * height;
    return { x: (sx - WIDTH / 2) / scale, z: (sy - height / 2) / scale };
  };
  svg.addEventListener('pointerdown', (event) => {
    const id = event.target?.dataset?.id;
    if (!id || !obstacles?.[id]) return;
    dragging = id;
    svg.classList.add('is-dragging');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const { x, z } = pointer(event);
    const limitX = tank.width / 2 - 0.05;
    const limitZ = tank.depth / 2 - 0.05;
    obstacles = {
      ...obstacles,
      [dragging]: { ...obstacles[dragging], x: Math.max(-limitX, Math.min(limitX, Number(x.toFixed(2)))), z: Math.max(-limitZ, Math.min(limitZ, Number(z.toFixed(2)))) },
    };
    draw();
  });
  const release = () => {
    if (!dragging) return;
    dragging = null;
    svg.classList.remove('is-dragging');
    commit();
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  return {
    element,
    update(state) {
      const next = state?.config;
      if (!next || next === config) return;
      const changed =
        !config ||
        JSON.stringify(next.obstacles) !== JSON.stringify(config.obstacles) ||
        ['width', 'height', 'depth'].some((key) => next.tank[key] !== config.tank[key]);
      config = next;
      if (!changed || dragging) return;
      tank = { width: next.tank.width, height: next.tank.height, depth: next.tank.depth };
      obstacles = structuredClone(next.obstacles);
      buildRows();
      draw();
    },
    highlight() {},
  };
}
