/**
 * A small top-down picture of one view cone, drawn under each field-of-view
 * row in the panel: a fish in the middle facing right, the part it sees
 * filled in the mechanism's color, and the blind wedge behind it left empty
 * between two dashed edges. The angle alone, no neighbors: the Tier 1
 * figure is the place for those.
 */

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 132;
const HEIGHT = 58;
const CX = 40;
const CY = HEIGHT / 2;
const R = 24;

const point = (angle, r = R) => [CX + r * Math.cos(angle), CY - r * Math.sin(angle)];
const fmt = ([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/**
 * The seen part of a cone of `fovDegrees` (full angle) around a fish facing
 * +x, as an SVG path: a disc at 360 or more, else a sector from the upper
 * edge clockwise on screen through the heading to the lower edge.
 */
export function seenPath(fovDegrees, r = R) {
  if (!(fovDegrees < 360)) {
    return `M ${CX - r} ${CY} A ${r} ${r} 0 1 0 ${CX + r} ${CY} A ${r} ${r} 0 1 0 ${CX - r} ${CY} Z`;
  }
  const half = (Math.max(0, fovDegrees) * Math.PI) / 360;
  const large = fovDegrees > 180 ? 1 : 0;
  return `M ${CX} ${CY} L ${fmt(point(half, r))} A ${r} ${r} 0 ${large} 1 ${fmt(point(-half, r))} Z`;
}

/** The two edges of the blind wedge, or '' when the fish sees all round. */
export function blindEdgesPath(fovDegrees, r = R) {
  if (!(fovDegrees < 360)) return '';
  const half = (Math.max(0, fovDegrees) * Math.PI) / 360;
  return `M ${fmt(point(half, r))} L ${CX} ${CY} L ${fmt(point(-half, r))}`;
}

function node(tag, attributes = {}) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

/** A glyph in `color`; call set(fovDegrees) whenever the value may change. */
export function createFovGlyph(color) {
  const element = document.createElement('div');
  element.className = 'fov-glyph';
  const svg = node('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, width: WIDTH, height: HEIGHT, 'aria-hidden': 'true' });
  const ring = node('circle', {
    cx: CX,
    cy: CY,
    r: R,
    fill: 'none',
    stroke: color,
    'stroke-opacity': 0.25,
    'stroke-dasharray': '1.5 2.5',
  });
  const seen = node('path', { fill: color, 'fill-opacity': 0.22, stroke: color, 'stroke-width': 1.2 });
  const edges = node('path', {
    fill: 'none',
    stroke: color,
    'stroke-width': 1,
    'stroke-dasharray': '2 2',
    'stroke-linecap': 'round',
  });
  // The fish, facing +x, so "ahead" reads at a glance.
  const fish = node('path', {
    d: `M ${CX + 8} ${CY} Q ${CX + 1} ${CY - 3.6} ${CX - 4} ${CY} L ${CX - 8} ${CY - 3} L ${CX - 6.8} ${CY} L ${CX - 8} ${CY + 3} L ${CX - 4} ${CY} Q ${CX + 1} ${CY + 3.6} ${CX + 8} ${CY} Z`,
    fill: 'currentColor',
  });
  const label = node('text', { x: CX + R + 14, y: CY - 4, class: 'fov-glyph-label', fill: color });
  const sub = node('text', { x: CX + R + 14, y: CY + 10, class: 'fov-glyph-sub' });
  svg.append(ring, seen, edges, fish, label, sub);
  element.append(svg);

  let last = null;
  function set(fovDegrees) {
    const fov = Number.isFinite(fovDegrees) ? Math.min(360, Math.max(0, fovDegrees)) : 360;
    if (fov === last) return;
    last = fov;
    seen.setAttribute('d', seenPath(fov));
    edges.setAttribute('d', blindEdgesPath(fov));
    label.textContent = `sees ${Math.round(fov)}°`;
    sub.textContent = fov < 360 ? `blind ${Math.round(360 - fov)}° behind` : 'no blind cone';
  }
  return { element, set };
}
