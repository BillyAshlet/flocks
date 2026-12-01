import test from 'node:test';
import assert from 'node:assert/strict';
import { blindEdgesPath, seenPath } from './fov-glyph.js';

test('a full view draws a disc and no blind edges', () => {
  assert.match(seenPath(360), /A 24 24 0 1 0/);
  assert.equal(blindEdgesPath(360), '');
});

test('the seen sector runs from the upper edge through the heading', () => {
  // 270 degrees: half 135, so the upper edge is up and behind, a large arc.
  const path = seenPath(270, 10);
  assert.match(path, /^M 40 29 L 32\.93 21\.93 A 10 10 0 1 1 32\.93 36\.07 Z$/);
  // 91 degrees: a small arc ahead of the fish.
  assert.match(seenPath(91, 10), / 0 0 1 /);
  assert.match(blindEdgesPath(270, 10), /^M 32\.93 21\.93 L 40 29 L 32\.93 36\.07$/);
});
