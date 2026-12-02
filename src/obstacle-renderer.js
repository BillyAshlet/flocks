/**
 * Obstacles in the tank: boxes (stones), pillars (floor to ceiling) and rings
 * (a panel with a round hole to swim through). Drawn in the tank's own
 * language: warm off-white solids a shade darker than the panes, soft light
 * from above, the same edge lines as the tank, and a soft shadow on the
 * floor like the fish have. The shapes match distance-field.js exactly, so
 * what fish steer around and see past is what is drawn.
 *
 * The lights here light only the obstacles: everything else in the scene
 * uses unlit (basic) materials with its own shading.
 */

import * as THREE from 'three';
import { enabledObstacleSpecs } from './distance-field.js';

const STONE = '#d8d0c1';
const EDGE = '#8f887a';
const SHADOW_OPACITY = 0.16;

// A round soft shadow, darkest in the middle, drawn on a canvas once.
let shadowTexture = null;
function softShadowTexture() {
  if (shadowTexture) return shadowTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(60,52,40,1)');
  gradient.addColorStop(0.55, 'rgba(60,52,40,0.55)');
  gradient.addColorStop(1, 'rgba(60,52,40,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  shadowTexture = new THREE.CanvasTexture(canvas);
  return shadowTexture;
}

// The ring's panel: a rectangle with a round hole, and the lip around the
// hole, both extruded along local z and centered on it (distance-field.js).
function ringGeometries(obstacle) {
  const w = obstacle.width / 2;
  const h = obstacle.height / 2;
  const r = obstacle.holeDiameter / 2;
  const panel = new THREE.Shape();
  panel.moveTo(-w, -h);
  panel.lineTo(w, -h);
  panel.lineTo(w, h);
  panel.lineTo(-w, h);
  panel.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, r, 0, Math.PI * 2, true);
  panel.holes.push(hole);
  const panelGeometry = new THREE.ExtrudeGeometry(panel, { depth: obstacle.thickness, bevelEnabled: false, curveSegments: 48 });
  panelGeometry.translate(0, 0, -obstacle.thickness / 2);
  const lip = new THREE.Shape();
  lip.absarc(0, 0, r + obstacle.frameDepth, 0, Math.PI * 2, false);
  const lipHole = new THREE.Path();
  lipHole.absarc(0, 0, r, 0, Math.PI * 2, true);
  lip.holes.push(lipHole);
  const lipGeometry = new THREE.ExtrudeGeometry(lip, { depth: obstacle.thickness * 2, bevelEnabled: false, curveSegments: 48 });
  lipGeometry.translate(0, 0, -obstacle.thickness);
  return [panelGeometry, lipGeometry];
}

export function createObstacleRenderer(scene) {
  const group = new THREE.Group();
  group.name = 'obstacles';
  scene.add(group);
  const lights = new THREE.Group();
  const sky = new THREE.HemisphereLight('#fffaf0', '#b9ae9b', 1.15);
  const sun = new THREE.DirectionalLight('#ffffff', 0.85);
  sun.position.set(0.4, 1, 0.55);
  lights.add(sky, sun);
  scene.add(lights);
  const material = new THREE.MeshLambertMaterial({ color: STONE });
  const edgeMaterial = new THREE.LineBasicMaterial({ color: EDGE, transparent: true, opacity: 0.75 });
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: softShadowTexture(),
    transparent: true,
    opacity: SHADOW_OPACITY,
    depthWrite: false,
  });
  let lastKey = '';

  function clear() {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse((node) => node.geometry?.dispose());
    }
  }

  function add(geometry, position, rotation) {
    const holder = new THREE.Group();
    holder.position.copy(position);
    // distance-field.js undoes Z, then Y, then X; so the forward rotation
    // applies X first: Euler order ZYX (R = Rz Ry Rx).
    if (rotation) holder.rotation.set(rotation.x, rotation.y, rotation.z, 'ZYX');
    const mesh = new THREE.Mesh(geometry, material);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), edgeMaterial);
    holder.add(mesh, edges);
    group.add(holder);
  }

  function shadow(x, z, width, depth, floorY) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMaterial);
    plate.rotation.x = -Math.PI / 2;
    plate.position.set(x, floorY + 0.003, z);
    plate.scale.set(width * 1.6, depth * 1.6, 1);
    plate.renderOrder = 1;
    group.add(plate);
  }

  return {
    /** Rebuild when the obstacles or the tank change; cheap otherwise. */
    sync(config) {
      if (!config) return;
      const specs = enabledObstacleSpecs(config);
      const key = JSON.stringify([specs, config.tank.width, config.tank.height, config.tank.depth]);
      if (key === lastKey) return;
      lastKey = key;
      clear();
      const floorY = -config.tank.height / 2;
      for (const obstacle of specs) {
        if (obstacle.type === 'pillar') {
          const geometry = new THREE.CylinderGeometry(obstacle.radius, obstacle.radius, config.tank.height, 48, 1, true);
          add(geometry, new THREE.Vector3(obstacle.x, 0, obstacle.z), null);
          shadow(obstacle.x, obstacle.z, obstacle.radius * 2.4, obstacle.radius * 2.4, floorY);
          continue;
        }
        const position = new THREE.Vector3(obstacle.x, obstacle.y, obstacle.z);
        const rotation = { x: obstacle.rotationX ?? 0, y: obstacle.rotationY ?? 0, z: obstacle.rotationZ ?? 0 };
        if (obstacle.type === 'ring') {
          for (const geometry of ringGeometries(obstacle)) add(geometry, position, rotation);
          shadow(obstacle.x, obstacle.z, obstacle.width, obstacle.thickness * 4, floorY);
        } else {
          add(new THREE.BoxGeometry(obstacle.width, obstacle.height, obstacle.depth), position, rotation);
          shadow(obstacle.x, obstacle.z, obstacle.width, obstacle.depth, floorY);
        }
      }
    },
  };
}
