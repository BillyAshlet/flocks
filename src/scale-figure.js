/**
 * Tier 2's body-size figure: a table of every species' size, speed, turning
 * and radii, and the species side by side to scale with their tightest turn.
 *
 * The turn drawn is the one the turn-rate limit allows at cruise speed:
 * radius = cruise speed / turn rate. Under quarter-power scaling speed goes as
 * b^(1/4) and turn rate as b^(-3/4), so that radius grows as b, the same as
 * body length: measured in body lengths every species turns on the same
 * circle, until a floor stops the scaling. The switch "In body lengths"
 * scales each species by its own length to show it. The arc on each circle is
 * one second of cruising, so how far round it reaches is the turn rate.
 */

import {
  deriveSchool,
  effectiveTurnSpeed,
  sustainedSpeedScale,
  visualLength,
} from './experiment-model.js';

const SVG = 'http://www.w3.org/2000/svg';

/** Everything the table and the figure show for one species. */
export function speciesScale(config, school) {
  const length = visualLength(school.size, config.visual);
  const speedScale = sustainedSpeedScale(config, school);
  const cruise = school.cruiseSpeed * speedScale;
  const top = school.maxSpeed * speedScale;
  const turnRate = effectiveTurnSpeed(config, school);
  const turnRadius = cruise / turnRate;
  const derived = deriveSchool(config, school);
  const traits = config.traits;
  const unclamped = (exponent) => school.size ** -exponent;
  return {
    id: school.id,
    name: school.name,
    color: school.color,
    size: school.size,
    length,
    cruise,
    top,
    lengthsPerSecond: cruise / length,
    turnRate,
    turnRadius,
    turnRadiusLengths: turnRadius / length,
    // Radians swept in one second of cruising on the tightest circle.
    sweep: turnRate,
    radii: {
      separation: derived.separationRadius,
      alignment: derived.alignmentRadius,
      cohesion: derived.cohesionRadius,
    },
    speedAtFloor:
      Boolean(traits?.enabled) &&
      unclamped(traits.sizeSpeedPenaltyExponent) < traits.minSustainedSpeedFactor,
    turnAtFloor:
      Boolean(traits?.enabled) && unclamped(traits.sizeTurnPenaltyExponent) < traits.minTurnFactor,
  };
}

/**
 * Pixels per meter for each species: one shared scale in meters, or each
 * species by its own body length. Either way the largest circle (plus the
 * fish on it) fills `fitPx`.
 */
export function panelScales(rows, mode, fitPx) {
  const reach = (row) => row.turnRadius + row.length;
  if (mode === 'lengths') {
    const most = Math.max(...rows.map((row) => reach(row) / row.length));
    return rows.map((row) => fitPx / (most * row.length));
  }
  const most = Math.max(...rows.map(reach));
  return rows.map(() => fitPx / most);
}

/** SVG path of an arc on a circle of radius r around (cx, cy). */
export function arcPath(cx, cy, r, from, to) {
  const sweep = to - from;
  const span = Math.min(Math.abs(sweep), 2 * Math.PI - 1e-4) * Math.sign(sweep || 1);
  const end = from + span;
  const large = Math.abs(span) > Math.PI ? 1 : 0;
  const dir = span > 0 ? 1 : 0;
  const point = (angle) => `${(cx + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`;
  return `M ${point(from)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${large} ${dir} ${point(end)}`;
}

function cm(meters) {
  const value = meters * 100;
  return value >= 10 ? value.toFixed(0) : value.toFixed(1);
}

function fixed(value, digits = 2) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function make(tag, attrs = {}, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}

function html(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// One row per quantity, one column per species, and the last species over
// the first: under quarter-power scaling the ratio column is b to a power,
// which is the law without the formula.
const QUANTITIES = [
  { name: 'Body length', unit: 'cm', value: (row) => cm(row.length), ratio: (row) => row.length, law: 'b' },
  { name: 'Cruise speed', unit: 'cm/s', value: (row) => cm(row.cruise), ratio: (row) => row.cruise, law: 'b¹ᐟ⁴', floor: 'speedAtFloor' },
  { name: 'Body lengths per second', value: (row) => fixed(row.lengthsPerSecond, 1), ratio: (row) => row.lengthsPerSecond, law: 'b⁻³ᐟ⁴' },
  { name: 'Turn rate', unit: 'rad/s', value: (row) => fixed(row.turnRate, 2), ratio: (row) => row.turnRate, law: 'b⁻³ᐟ⁴', floor: 'turnAtFloor' },
  { name: 'Tightest turn', unit: 'cm', value: (row) => cm(row.turnRadius), ratio: (row) => row.turnRadius, law: 'b' },
  { name: 'Tightest turn', unit: 'body lengths', value: (row) => fixed(row.turnRadiusLengths, 2), ratio: (row) => row.turnRadiusLengths, law: 'same', key: true },
  { name: 'Separation radius', unit: 'cm', value: (row) => cm(row.radii.separation), ratio: (row) => row.radii.separation, law: 'b' },
  { name: 'Alignment radius', unit: 'cm', value: (row) => cm(row.radii.alignment), ratio: (row) => row.radii.alignment, law: 'b' },
  { name: 'Cohesion radius', unit: 'cm', value: (row) => cm(row.radii.cohesion), ratio: (row) => row.radii.cohesion, law: 'b' },
];

export function createScaleFigure() {
  const element = html('figure', 'scale-figure');

  // Table first: the numbers are what the section is about.
  const table = html('table', 'scale-table');
  const head = html('thead');
  table.append(head);
  const tableWrap = html('div', 'scale-table-wrap');
  tableWrap.append(table);

  // Switch between one scale in meters and each species by its own length.
  let mode = 'meters';
  const toggles = html('div', 'scale-toggles');
  toggles.setAttribute('role', 'group');
  toggles.setAttribute('aria-label', 'Draw to scale');
  const buttons = {};
  for (const [key, label] of [
    ['meters', 'In metres'],
    ['lengths', 'In body lengths'],
  ]) {
    const button = html('button', 'scale-toggle', label);
    button.type = 'button';
    button.addEventListener('click', () => {
      if (mode === key) return;
      mode = key;
      syncToggles();
      draw();
    });
    buttons[key] = button;
    toggles.append(button);
  }
  function syncToggles() {
    for (const [key, button] of Object.entries(buttons)) {
      button.setAttribute('aria-pressed', String(mode === key));
    }
  }
  syncToggles();

  const PANEL = 180;
  const HEIGHT = 230;
  const FIT = 74;
  const svg = make('svg', { viewBox: `0 0 ${PANEL * 2} ${HEIGHT}`, role: 'img' });
  svg.setAttribute('aria-label', 'Each species to scale with its tightest turn at cruise speed');
  const panelsLayer = make('g', {}, svg);
  const scaleBar = make('g', { class: 'scale-bar' }, svg);

  const caption = html('figcaption');

  element.append(tableWrap, toggles, svg, caption);

  let rows = [];
  let lastKey = '';
  const panels = [];

  function buildPanels(count) {
    panelsLayer.replaceChildren();
    panels.length = 0;
    const width = (PANEL * 2) / count;
    for (let i = 0; i < count; i += 1) {
      const cx = width * (i + 0.5);
      const cy = 112;
      const group = make('g', {}, panelsLayer);
      // Everything inside `world` is in meters around the circle's center and
      // scaled by a CSS transform, so switching modes animates.
      const world = make('g', { class: 'scale-world' }, group);
      world.style.transformOrigin = '0 0';
      const circle = make('circle', { class: 'turn-circle', cx: 0, cy: 0 }, world);
      const sweep = make('path', { class: 'turn-sweep' }, world);
      const fish = make('g', { class: 'scale-fish' }, world);
      const bodyShape = make('ellipse', {}, fish);
      const tail = make('path', {}, fish);
      const center = make('circle', { class: 'turn-center', r: 1.6 }, group);
      const name = make('text', { class: 'scale-name', x: cx, y: 218, 'text-anchor': 'middle' }, group);
      const detail = make('text', { class: 'scale-detail', x: cx, y: 18, 'text-anchor': 'middle' }, group);
      panels.push({ cx, cy, world, circle, sweep, fish, bodyShape, tail, center, name, detail });
    }
  }

  function draw() {
    if (!rows.length) return;
    if (panels.length !== rows.length) buildPanels(rows.length);
    const scales = panelScales(rows, mode, FIT);
    rows.forEach((row, i) => {
      const panel = panels[i];
      const k = scales[i];
      panel.world.style.transform = `translate(${panel.cx}px, ${panel.cy}px) scale(${k})`;
      const r = row.turnRadius;
      panel.circle.setAttribute('r', r);
      panel.circle.style.stroke = row.color;
      // The fish sits at the bottom of its circle heading right (counter-
      // clockwise in screen terms is a left turn; the drawing turns upward).
      const L = row.length;
      panel.bodyShape.setAttribute('cx', 0);
      panel.bodyShape.setAttribute('cy', 0);
      panel.bodyShape.setAttribute('rx', L * 0.42);
      panel.bodyShape.setAttribute('ry', L * 0.13);
      panel.tail.setAttribute(
        'd',
        `M ${-L * 0.36} 0 L ${-L * 0.5} ${-L * 0.12} L ${-L * 0.5} ${L * 0.12} Z`
      );
      panel.fish.setAttribute('transform', `translate(0 ${r})`);
      panel.fish.style.fill = row.color;
      // One second of cruising: from the bottom (π/2) turning toward −y.
      panel.sweep.setAttribute('d', arcPath(0, 0, r, Math.PI / 2, Math.PI / 2 - row.sweep));
      panel.sweep.style.stroke = row.color;
      panel.center.setAttribute('cx', panel.cx);
      panel.center.setAttribute('cy', panel.cy);
      panel.name.textContent = `${row.name} · b ${fixed(row.size, 2)}`;
      panel.name.style.fill = row.color;
      panel.detail.textContent =
        mode === 'lengths'
          ? `turn ${fixed(row.turnRadiusLengths, 1)} lengths${row.turnAtFloor ? ' (floor)' : ''}`
          : `turn ${cm(row.turnRadius)} cm`;
    });
    drawScaleBar(scales);
    caption.replaceChildren(
      html(
        'p',
        '',
        mode === 'lengths'
          ? 'Each species drawn at its own body length. The circles match: in body lengths every species turns on the same circle. What differs is the arc, one second of cruising: a larger fish gets less far round it.'
          : 'Drawn to one scale. Each circle is the tightest turn at cruise speed; the arc on it is one second of cruising. The larger fish swings a wider circle.'
      )
    );
    if (rows.some((row) => row.turnAtFloor || row.speedAtFloor)) {
      caption.append(
        html(
          'p',
          'hint',
          'A species marked “floor” is large enough that its turn rate stops falling with size, so its circle is no longer in step with its length.'
        )
      );
    }
  }

  function drawScaleBar(scales) {
    scaleBar.replaceChildren();
    if (mode === 'lengths') return;
    const k = scales[0];
    let meters = 0.01;
    for (const m of [0.01, 0.02, 0.05, 0.1, 0.2]) if (m * k <= 70) meters = m;
    const px = meters * k;
    const x = PANEL * 2 - 10 - px;
    const y = 196;
    make('path', { class: 'scale-rule', d: `M ${x} ${y - 3} V ${y} H ${x + px} V ${y - 3}` }, scaleBar);
    make('text', { class: 'scale-rule-label', x: x + px / 2, y: y - 6, 'text-anchor': 'middle' }, scaleBar)
      .textContent = `${Math.round(meters * 100)} cm`;
  }

  // Each quantity takes two rows, its name across the whole width and its
  // values under it, so the table fits the narrow text column.
  function renderTable() {
    const first = rows[0];
    const last = rows[rows.length - 1];
    const compare = rows.length > 1;
    const columns = rows.length + (compare ? 1 : 0);
    const headRow = html('tr');
    for (const row of rows) {
      const th = html('th', 'scale-species');
      th.style.setProperty('--species', row.color);
      th.append(html('span', 'scale-swatch'), document.createTextNode(row.name));
      th.append(html('span', 'scale-sub', `b = ${fixed(row.size, 2)}`));
      headRow.append(th);
    }
    if (compare) {
      const th = html('th', 'scale-ratio-head');
      th.append(html('span', 'scale-head', `${last.name} ÷ ${first.name}`));
      th.append(html('span', 'scale-sub', 'goes as'));
      headRow.append(th);
    }
    head.replaceChildren(headRow);
    // A <tbody> per quantity keeps its two rows together for styling.
    for (const old of table.querySelectorAll('tbody')) old.remove();
    for (const quantity of QUANTITIES) {
      const group = html('tbody', quantity.key ? 'is-key' : '');
      const labelRow = html('tr', 'scale-label-row');
      const label = html('th', 'scale-quantity');
      label.scope = 'colgroup';
      label.colSpan = columns;
      label.append(document.createTextNode(quantity.name));
      if (quantity.unit) label.append(html('span', 'scale-unit', ` ${quantity.unit}`));
      labelRow.append(label);
      const valueRow = html('tr', 'scale-value-row');
      for (const row of rows) {
        const td = html('td', '', quantity.value(row));
        if (quantity.floor && row[quantity.floor]) td.append(html('span', 'scale-floor', ' floor'));
        valueRow.append(td);
      }
      if (compare) {
        const ratio = quantity.ratio(last) / quantity.ratio(first);
        const td = html('td', 'scale-ratio');
        td.append(html('span', 'scale-times', `×${fixed(ratio, 2)}`));
        td.append(html('span', 'scale-law', ` ${quantity.law}`));
        valueRow.append(td);
      }
      group.append(labelRow, valueRow);
      table.append(group);
    }
  }

  function update(state) {
    const config = state?.config;
    if (!config?.schools?.length) return;
    rows = config.schools.map((school) => speciesScale(config, school));
    const key = JSON.stringify(rows);
    if (key === lastKey) return;
    lastKey = key;
    renderTable();
    draw();
  }

  return { element, update };
}
