/**
 * The figure beside the speed and turning sliders: the tightest circle each
 * species can swim, drawn to one scale. A body-size cost that is hard to see in
 * two numbers shows up here as the size of a circle.
 *
 * The solid circle is at cruising speed. The first version drew only top speed,
 * but measuring tier 2 showed fish rarely go near it (Gold: median speed 0.20,
 * 99th percentile 0.27, top 0.46), so that circle was one they almost never swim.
 * The turning limit itself held in that measurement: away from the walls no fish
 * turned faster than its rate. At a wall the hard boundary can break the circle.
 */
import { t } from './experiment-i18n.js';
import {
  effectiveMaxSpeed,
  effectiveTurnSpeed,
  sustainedSpeedScale,
} from './experiment-model.js';

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 240;
const HEIGHT = 190;
const FISH_X = 30;
const FISH_Y = 95;
// One scale for everything, and it never rescales: a slider that widens a turn
// has to make the circle grow, even past the edge of the figure.
const UNITS_TO_PX = 400;
const SPEED_TO_PX = 200;

const circleRadius = (speed, turn) => (turn > 0 ? speed / turn : Infinity);

/** Largest circle first, so smaller ones draw on top and stay visible. */
export function turningCircles(config) {
  return config.schools
    .map((school) => {
      const cruise = school.cruiseSpeed * sustainedSpeedScale(config, school);
      const top = effectiveMaxSpeed(config, school);
      const turn = effectiveTurnSpeed(config, school);
      return {
        name: school.name,
        color: school.color,
        cruise,
        top,
        turn,
        radius: circleRadius(cruise, turn),
        topRadius: circleRadius(top, turn),
      };
    })
    .sort((a, b) => b.topRadius - a.topRadius);
}

function svgNode(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function circleNode(radius, color, attributes) {
  const px = radius * UNITS_TO_PX;
  return svgNode('circle', { cx: FISH_X + px, cy: FISH_Y, r: px, stroke: color, ...attributes });
}

function drawCircles(svg, circles) {
  svg.replaceChildren();
  for (const { color, radius, topRadius } of circles) {
    if (Number.isFinite(topRadius)) {
      svg.append(circleNode(topRadius, color, { fill: 'none', 'stroke-width': 1, 'stroke-dasharray': '3 3' }));
    }
    if (Number.isFinite(radius)) {
      svg.append(circleNode(radius, color, { fill: color, 'fill-opacity': 0.14, 'stroke-width': 1.5 }));
    }
  }
  for (const { color, cruise } of [...circles].sort((a, b) => b.cruise - a.cruise)) {
    const tip = FISH_Y - cruise * SPEED_TO_PX;
    svg.append(
      svgNode('line', { x1: FISH_X, y1: FISH_Y, x2: FISH_X, y2: tip, stroke: color, 'stroke-width': 2.5 }),
      svgNode('path', { d: `M ${FISH_X} ${tip - 6} l -4 7 h 8 z`, fill: color })
    );
  }
  svg.append(svgNode('circle', { cx: FISH_X, cy: FISH_Y, r: 3, fill: 'currentColor' }));
}

function drawTable(table, circles) {
  table.replaceChildren();
  const head = table.insertRow();
  for (const label of ['', t('cruise'), t('turn'), t('circle radius'), t('at top speed')]) {
    head.append(Object.assign(document.createElement('th'), { textContent: label }));
  }
  const number = (value) => (Number.isFinite(value) ? value.toFixed(2) : '∞');
  for (const { name, color, cruise, turn, radius, topRadius } of circles) {
    const row = table.insertRow();
    const nameCell = row.insertCell();
    nameCell.textContent = name;
    nameCell.style.color = color;
    for (const value of [cruise, turn, radius, topRadius]) {
      row.insertCell().textContent = number(value);
    }
  }
}

export function createTurnFigure() {
  const element = document.createElement('figure');
  element.className = 'turn-figure';
  const svg = svgNode('svg', {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    role: 'img',
    'aria-label': t('turn figure label'),
  });
  const table = document.createElement('table');
  const caption = document.createElement('figcaption');
  caption.textContent = t('turn figure caption');
  element.append(svg, table, caption);

  let drawn = null;
  return {
    element,
    update(config) {
      const circles = turningCircles(config);
      const key = JSON.stringify(circles);
      if (key === drawn) return;
      drawn = key;
      drawCircles(svg, circles);
      drawTable(table, circles);
    },
  };
}
