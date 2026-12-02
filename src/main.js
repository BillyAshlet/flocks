/**
 * flocks — entry point.
 *
 * Boots the aquarium lab: one Three.js scene, the fixed-step world clock,
 * the boid simulation, the camera controller and the parameter panel.
 * Routes: `/` is the home page (the full ecosystem, view only),
 * `/tier/1` … `/tier/6` are the research tiers, and `/tier/0` and `/tier/7`
 * are the overview and the outlook around them (see chapters.js).
 */
import * as THREE from 'three';
import '@fontsource-variable/source-serif-4';
import { TANK, notifyTankChange } from './world.js';
import { createScene, SCENE_BACKGROUND } from './scene.js';
import {
  createDefaultConfig,
  deepClone,
  exportConfigJson,
  getPath,
  importConfigJson,
  setPath,
  validateConfig,
} from './experiment-config.js';
import { createSimClient } from './sim-client.js';
import { SchoolRenderer } from './school-renderer.js';
import { ExperimentCameraController } from './experiment-camera.js';
import { createExperimentDebug } from './experiment-debug.js';
import { createObstacleRenderer } from './obstacle-renderer.js';
import { TimeShortcutController } from './time-shortcuts.js';
import { SchoolVisualizer } from './school-visualizer.js';
import { TIER_COUNT, fitObstaclesToTank, tierConfig, tierPanelScope } from './tiers.js';
import {
  CHAPTERS,
  FIRST_CHAPTER,
  chapterByNumber,
  chapterHref,
  neighborChapter,
} from './chapters.js';
import { renderPaper } from './paper.js';
import { renderHome } from './home.js';

const startup = document.getElementById('startup-status');
const app = document.getElementById('app');
const stageElement = document.getElementById('stage');

function parseRoute(pathname) {
  const match = pathname.match(/^\/tier\/(\d+)\/?$/);
  if (match && chapterByNumber(Number(match[1]))) {
    return { page: 'tier', number: Number(match[1]) };
  }
  return { page: 'home' };
}

function routePath(route) {
  return route.page === 'tier' ? `/tier/${route.number}` : '/';
}

function setStartup(message, state = 'loading') {
  startup.textContent = message;
  startup.dataset.state = state;
  startup.hidden = false;
}

function syncTank(config) {
  Object.assign(TANK, {
    width: config.tank.width,
    height: config.tank.height,
    depth: config.tank.depth,
  });
  notifyTankChange();
}

function restoreDefaultSchoolLayout(stage) {
  const defaults = createDefaultConfig();
  for (const school of stage.schools) {
    const original = defaults.schools.find((item) => item.id === school.id);
    if (!original) continue;
    school.spawnRegion = deepClone(original.spawnRegion);
    school.initialHeading = deepClone(original.initialHeading);
  }
}

function applyProjectPreset(stage) {
  if (stage.runtime.project === 'aquarium') {
    Object.assign(stage.tank, {
      preset: 'aquarium',
      width: 6,
      height: 3.6,
      depth: 2.4,
    });
    stage.obstacles.enabled = false;
    stage.runtime.mode = 'steady';
    stage.traits.enabled = false;
    stage.ecology.enabled = true;
    stage.plankton.enabled = true;
    restoreDefaultSchoolLayout(stage);
  } else if (stage.runtime.project === 'ecology') {
    Object.assign(stage.tank, {
      preset: 'ecology',
      width: 3,
      height: 1.8,
      depth: 1.2,
    });
    stage.obstacles.enabled = false;
    stage.runtime.mode = 'ecology';
    stage.traits.enabled = true;
    stage.ecology.enabled = true;
    stage.plankton.enabled = true;
    restoreDefaultSchoolLayout(stage);
  }
}

function applyTankPreset(stage) {
  if (['aquarium', 'ecology'].includes(stage.tank.preset)) {
    stage.runtime.project = stage.tank.preset;
    applyProjectPreset(stage);
  }
}

async function bootstrap() {
  setStartup('Starting simulation…');
  let route = parseRoute(window.location.pathname);
  // The tier whose configuration a route runs: the overview, outlook and home
  // run the full ecosystem.
  const runsFor = (next) =>
    next.page === 'tier' ? chapterByNumber(next.number).runs : TIER_COUNT;
  let current = tierConfig(runsFor(route));
  let stage = deepClone(current);
  syncTank(current);

  const presentation = createScene(stageElement);
  const { renderer, scene, camera } = presentation;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;
  scene.add(
    new THREE.HemisphereLight('#eaf6ff', '#8d806d', 2.1),
    new THREE.DirectionalLight('#fff4dc', 1.45)
  );
  scene.children.at(-1).position.set(1.5, 2.2, 2.4);

  // The first step says how many fish there are, so the meshes wait for it.
  const sim = await createSimClient(current, {
    search: window.location.search,
  });
  let view = sim.view ?? (await sim.ready);
  // The engine only computes; this draws what it computed, once per frame.
  // `view` is that step seen from outside: the readers never touch the engine.
  const schoolRenderer = new SchoolRenderer(scene);
  schoolRenderer.rebuild(view);
  // Obstacles are drawn from the config the drawn step belongs to.
  const obstacleRenderer = createObstacleRenderer(scene);
  obstacleRenderer.sync(view.config);
  const cameraController = new ExperimentCameraController({
    camera,
    renderer,
    presentation,
    scene,
    view,
    pickMesh: () => schoolRenderer.mesh,
    setHiddenFish: (index) => sim.setHiddenFish(index),
  });
  let debug = null;
  let timeShortcuts = null;

  // The home page is view only: no panel, no fish picking, no time keys.
  function syncPresentation() {
    const onTier = route.page === 'tier';
    app.dataset.page = route.page;
    app.dataset.chapter = route.page === 'tier' ? chapterByNumber(route.number).kind : '';
    app.dataset.project = current.runtime.project;
    app.dataset.developer = onTier ? '1' : '';
    app.dataset.timeKeys = onTier ? '1' : '';
    sim.setLocomotionPreview(false);
    scene.background?.set?.(SCENE_BACKGROUND);
    presentation.setTankChambers(null);
    cameraController.setInteractionEnabled(onTier);
    timeShortcuts?.setEnabled(onTier);
  }

  const controller = {
    // Set per route; narrows the parameter panel to one tier.
    panelScope: null,
    get current() {
      return current;
    },
    get stage() {
      return stage;
    },
    setStage(next) {
      const result = validateConfig(next);
      if (!result.valid) throw new Error(result.errors.join('\n'));
      stage = deepClone(next);
      return result;
    },
    applyConfig(mode = 'rebuildScene', sourcePath = '') {
      if (sourcePath === 'runtime.project') applyProjectPreset(stage);
      if (sourcePath === 'tank.preset') applyTankPreset(stage);
      const result = validateConfig(stage);
      if (!result.valid) throw new Error(result.errors.join('\n'));
      current = deepClone(stage);
      if (mode !== 'live' && mode !== 'reset') syncTank(current);
      sim.applyConfig(current, mode);
      view = sim.view ?? view;
      // Both the rebuild and the new colors are picked up in the loop, when
      // the first step built from this config arrives. Until then the page
      // keeps drawing the step it has, with the config that step belongs to.
      if (mode === 'rebuildField') cameraController.exitView(true);
      if (result.warnings.length) {
        console.warn('[flocks config]', ...result.warnings);
      }
      syncPresentation();
      return { config: current, warnings: result.warnings };
    },
    reset() {
      sim.reset(current.runtime.seed);
      view = sim.view ?? view;
      cameraController.exitView(true);
      return sim.metrics();
    },
    // The defaults of the tier on screen. Using the full default config here
    // once turned tier 1 into the whole ecosystem.
    restoreDefaults() {
      stage = tierConfig(runsFor(route));
      // Tiers 5 and 6 share their species, so both go back to the defaults.
      if (sharesSpecies(route)) sharedSpecies = speciesOf(stage);
      return this.applyConfig('rebuildScene');
    },
    exportConfig() {
      return exportConfigJson(stage);
    },
    importConfig(text) {
      const imported = importConfigJson(text);
      stage = imported.config;
      this.applyConfig('rebuildScene');
      return imported;
    },
    addSchool(sourceIndex = stage.schools.length - 1) {
      const template = deepClone(
        stage.schools[sourceIndex] ?? stage.schools.at(-1)
      );
      let number = stage.schools.length + 1;
      const ids = new Set(stage.schools.map((school) => school.id));
      while (ids.has(`school-${number}`)) number += 1;
      const palette = ['#7e6db0', '#53a078', '#b16d8a', '#687e9f'];
      template.id = `school-${number}`;
      template.name = `School ${number}`;
      template.color = palette[(number - 1) % palette.length];
      template.count = 40;
      template.size = Number((template.size * 1.25).toFixed(2));
      template.targetNeighbors = Math.min(8, template.count - 1);
      template.spawnRegion.centerX = 0;
      stage.schools.push(template);
      return this.applyConfig('rebuildScene');
    },
    removeSchool(index = stage.schools.length - 1) {
      if (stage.schools.length <= 1) {
        throw new Error('Keep at least one school.');
      }
      const safeIndex = Math.max(
        0,
        Math.min(stage.schools.length - 1, index)
      );
      stage.schools.splice(safeIndex, 1);
      return this.applyConfig('rebuildScene');
    },
  };

  const schoolVisualizer = new SchoolVisualizer(scene);
  timeShortcuts = new TimeShortcutController({
    root: stageElement,
    setTimeScale(value) {
      stage.runtime.timeScale = value;
      controller.applyConfig('live', 'runtime.timeScale');
      debug?.pane?.refresh();
      return current.runtime.timeScale;
    },
    onDoubleSpace() {
      cameraController.exitView(true);
    },
  });

  debug = createExperimentDebug({
    controller,
    simulation: sim,
    vfxStats: () => schoolRenderer.vfxStats(),
  });

  const labReset = document.getElementById('lab-reset');
  const tierSteps = document.getElementById('tier-steps');
  const tierPrev = document.getElementById('tier-prev');
  const tierNext = document.getElementById('tier-next');
  // The same previous and next again at mid-height on the tank's edges.
  const stagePrev = document.getElementById('stage-prev');
  const stageNext = document.getElementById('stage-next');
  const paper = document.getElementById('paper');
  const panelToggle = document.getElementById('panel-toggle');

  // One link per chapter, all alike; the current one is marked, not the rest.
  // A chapter on another page (the Echo Cartography bonus) is a plain link.
  // The application page (Echo Cartography) is left out: it is not a stage of
  // flocks, and a slot or even a small pill here made it read as one. It is
  // reached from the outlook, whose next leads to it.
  for (const tier of CHAPTERS) {
    if (tier.kind === 'bonus') continue;
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = chapterHref(tier);
    if (tier.number !== null) link.dataset.tier = String(tier.number);
    link.innerHTML = '<span class="step-number"></span><span class="step-title"></span>';
    link.querySelector('.step-number').textContent = tier.label ?? String(tier.number);
    link.querySelector('.step-title').textContent = tier.title;
    link.title = tier.title;
    if (!tier.href) {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        goToTier(tier.number);
      });
    }
    item.appendChild(link);
    tierSteps.appendChild(item);
  }

  // Dragging the paper's edge widens it, for formulas that do not fit.
  // Remembered per browser; storage can be missing (private mode), which only
  // means the width is not remembered.
  const PAPER_WIDTH_KEY = 'flocks.paperWidth';
  const resizer = document.getElementById('paper-resizer');
  function setPaperWidth(px) {
    if (px === null) {
      app.style.removeProperty('--paper-custom');
      return;
    }
    const panel = document.getElementById('panel-column').offsetWidth;
    const max = Math.max(320, window.innerWidth - panel - 320);
    app.style.setProperty('--paper-custom', `${Math.round(Math.min(max, Math.max(320, px)))}px`);
  }
  try {
    const saved = Number(localStorage.getItem(PAPER_WIDTH_KEY));
    if (saved > 0) setPaperWidth(saved);
  } catch {}
  resizer.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    app.dataset.resizing = '1';
  });
  resizer.addEventListener('pointermove', (event) => {
    if (app.dataset.resizing === '1') setPaperWidth(event.clientX);
  });
  const endResize = () => {
    if (app.dataset.resizing !== '1') return;
    app.dataset.resizing = '';
    try {
      localStorage.setItem(PAPER_WIDTH_KEY, String(paper.offsetWidth));
    } catch {}
  };
  resizer.addEventListener('pointerup', endResize);
  resizer.addEventListener('pointercancel', endResize);
  resizer.addEventListener('dblclick', () => {
    setPaperWidth(null);
    try {
      localStorage.removeItem(PAPER_WIDTH_KEY);
    } catch {}
  });

  function setPanelCollapsed(collapsed) {
    app.dataset.panelCollapsed = collapsed ? '1' : '';
    panelToggle.textContent = collapsed ? '‹' : 'Hide ›';
    panelToggle.title = collapsed ? 'Show parameters' : 'Hide parameters';
    panelToggle.setAttribute('aria-expanded', String(!collapsed));
  }
  panelToggle.addEventListener('click', () => {
    setPanelCollapsed(app.dataset.panelCollapsed !== '1');
  });
  setPanelCollapsed(false);

  // A formula symbol opens its slider, bringing the panel back if folded.
  function openParameter(path) {
    if (app.dataset.panelCollapsed === '1') setPanelCollapsed(false);
    debug.revealParameter(path);
  }

  // Toggling a rule pill in the tier-1 figure opens or closes the matching
  // school-editor folders (and their 3D tank spheres) together.
  function syncFigureRules(activeRules, changed) {
    if (changed?.on && app.dataset.panelCollapsed === '1') setPanelCollapsed(false);
    debug.syncRuleFolders(activeRules, changed);
  }

  // Radius mini-sliders under the tier-1 rule pills write straight to the
  // school being edited and refresh the right-hand panel.
  function setFigureRadius(field, value) {
    const index = Math.min(debug.selectedSchool, stage.schools.length - 1);
    const school = stage.schools[index];
    if (!school) return;
    school[field] = value;
    controller.applyConfig('live', `schools.${index}.${field}`);
    debug?.pane?.refresh();
  }

  // Figures that set parameters outside the school being edited (Tier 3's
  // hunter figure sets the hunter's radii and the global hunting weights)
  // write by full path.
  function setFigureParam(path, value) {
    setPath(stage, path, value);
    controller.applyConfig('live', path);
    debug?.pane?.refresh();
  }

  // Tier 5's species figure replaces the whole list of schools (and the
  // tank's size) at once; that needs a new tank and new school tabs.
  function setFigureSpecies({ schools, tank } = {}) {
    const before = { schools: stage.schools, tank: { ...stage.tank } };
    if (schools) stage.schools = deepClone(schools);
    if (tank) Object.assign(stage.tank, tank);
    try {
      controller.applyConfig('rebuildScene');
    } catch (error) {
      // A rejected change must not stay in the stage.
      stage.schools = before.schools;
      stage.tank = before.tank;
      console.warn('[flocks species]', error.message);
      return;
    }
    debug?.rebuildPane();
  }

  // Tier 6's terrain figure replaces the obstacles at once; the distance
  // field is rebuilt for them.
  function setFigureObstacles(obstacles) {
    const before = stage.obstacles;
    stage.obstacles = deepClone(obstacles);
    try {
      controller.applyConfig('rebuildField');
    } catch (error) {
      stage.obstacles = before;
      console.warn('[flocks obstacles]', error.message);
      return;
    }
    debug?.rebuildPane();
  }

  function resetFigureParam(path) {
    const fallback = getPath(tierConfig(runsFor(route)), path);
    if (!Number.isFinite(fallback)) return null;
    setFigureParam(path, fallback);
    return fallback;
  }

  function resetFigureRadius(field) {
    const index = Math.min(debug.selectedSchool, stage.schools.length - 1);
    const school = stage.schools[index];
    if (!school) return null;
    const defaults = tierConfig(runsFor(route));
    const fallback =
      defaults.schools.find((item) => item.id === school.id) ??
      defaults.schools[index] ??
      defaults.schools[0];
    if (!fallback || !Number.isFinite(fallback[field])) return null;
    school[field] = fallback[field];
    controller.applyConfig('live', `schools.${index}.${field}`);
    debug?.pane?.refresh();
    return current.schools[index]?.[field] ?? fallback[field];
  }

  // The paper's live values read the school being edited in the panel.
  let paperView = null;
  function paperState() {
    const index = Math.min(debug.selectedSchool, current.schools.length - 1);
    const school = current.schools[index];
    const derived = sim.view.derived?.schools?.[index];
    return school && derived ? { config: current, school, derived } : null;
  }

  function renderChrome() {
    const onTier = route.page === 'tier';
    labReset.hidden = !onTier;
    paperView?.dispose();
    const tier = onTier ? chapterByNumber(route.number) : null;
    for (const link of tierSteps.querySelectorAll('a')) {
      if (tier && Number(link.dataset.tier) === tier.number) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
    if (!onTier) {
      paperView = null;
      tierPrev.disabled = true;
      tierNext.disabled = false;
      syncStageArrows();
      renderHome(paper, { onChapter: goToTier });
      document.title = 'flocks';
      return;
    }
    tierPrev.disabled = !neighborChapter(tier, -1);
    tierNext.disabled = !neighborChapter(tier, 1);
    syncStageArrows();
    tierSteps
      .querySelector('a[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    paperView = renderPaper(paper, tier, TIER_COUNT, {
      onParameter: openParameter,
      onRulesChange: syncFigureRules,
      onRadiusChange: setFigureRadius,
      onRadiusReset: resetFigureRadius,
      onParamChange: setFigureParam,
      onParamReset: resetFigureParam,
      onSpeciesChange: setFigureSpecies,
      onObstaclesChange: setFigureObstacles,
      getState: paperState,
      onChapter: goToTier,
      onHome: () => showRoute({ page: 'home' }, { push: true }),
    });
    document.title = `flocks · ${tier.title}`;
  }

  // What each page was last running, keyed by its path, so a parameter tuned
  // on one tier is still there after visiting another. Lives only as long as
  // the page: a reload starts every tier from its defaults again.
  const configsByPath = new Map();

  // Every route change rebuilds the scene from that tier's configuration.
  // Home runs the final tier so visitors first see the full ecosystem.
  // Tiers 5 and 6 share one community: the species (size, count, and any
  // panel edits to them), the tank's size and the size window (k, KMax). What
  // a reader builds in tier 5 is what tier 6 puts among its obstacles, and
  // back. Taken from the tier being left, given to the one entered.
  const SPECIES_TIERS = [5, 6];
  let sharedSpecies = null;
  function sharesSpecies(where) {
    return where?.page === 'tier' && SPECIES_TIERS.includes(where.number);
  }
  function speciesOf(config) {
    return {
      schools: deepClone(config.schools),
      tank: { width: config.tank.width, height: config.tank.height, depth: config.tank.depth },
      k: config.relations.k,
      KMax: config.relations.KMax,
    };
  }
  function withSharedSpecies(config, shared) {
    const from = { width: config.tank.width, height: config.tank.height, depth: config.tank.depth };
    config.schools = deepClone(shared.schools);
    Object.assign(config.tank, shared.tank);
    config.relations.k = shared.k;
    config.relations.KMax = shared.KMax;
    fitObstaclesToTank(config, from);
  }

  function showRoute(next, { push = false } = {}) {
    configsByPath.set(routePath(route), deepClone(current));
    // Leaving tier 5 or 6: their species, tank and size window are the
    // reader's, and the other of the two takes them over.
    if (sharesSpecies(route)) sharedSpecies = speciesOf(current);
    route = next;
    const number = runsFor(route);
    controller.panelScope = tierPanelScope(number);
    const kept = configsByPath.get(routePath(route));
    stage = kept ? deepClone(kept) : tierConfig(number);
    if (sharesSpecies(route) && sharedSpecies) withSharedSpecies(stage, sharedSpecies);
    controller.applyConfig('rebuildScene');
    if (route.page === 'tier') debug.rebuildPane();
    renderChrome();
    if (push) history.pushState(null, '', routePath(route));
    sim.resetTiming(performance.now());
  }

  // Only tier pages draw overlays; the panel decides which (see the visual
  // rows in experiment-debug.js).
  function visibleLayers() {
    if (route.page !== 'tier' || !debug) return [];
    return debug
      .visualLayersBySchool(current.schools.length)
      .map((layers) => layers ?? {});
  }

  function goToTier(number) {
    showRoute({ page: 'tier', number }, { push: true });
  }

  // Previous and next follow reading order, which includes the bonus page.
  function goToChapter(chapter) {
    if (!chapter) return;
    if (chapter.href) window.location.assign(chapter.href);
    else goToTier(chapter.number);
  }
  function syncStageArrows() {
    const current = route.page === 'tier' ? chapterByNumber(route.number) : null;
    const previous = current ? neighborChapter(current, -1) : null;
    const next = current ? neighborChapter(current, 1) : chapterByNumber(FIRST_CHAPTER);
    stagePrev.disabled = tierPrev.disabled;
    stageNext.disabled = tierNext.disabled;
    stagePrev.title = previous ? `Previous: ${previous.title}` : '';
    stageNext.title = next ? `Next: ${next.title}` : '';
  }
  stagePrev.addEventListener('click', () => tierPrev.click());
  stageNext.addEventListener('click', () => tierNext.click());
  // A mouse wheel scrolls the one-row chapter bar sideways.
  tierSteps.addEventListener(
    'wheel',
    (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (tierSteps.scrollWidth <= tierSteps.clientWidth) return;
      event.preventDefault();
      tierSteps.scrollLeft += event.deltaY;
    },
    { passive: false }
  );
  tierPrev.addEventListener('click', () =>
    goToChapter(neighborChapter(chapterByNumber(route.number), -1))
  );
  tierNext.addEventListener('click', () =>
    goToChapter(
      route.page === 'tier'
        ? neighborChapter(chapterByNumber(route.number), 1)
        : chapterByNumber(FIRST_CHAPTER)
    )
  );
  for (const link of document.querySelectorAll('[data-route]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      showRoute(parseRoute(link.getAttribute('href')), { push: true });
    });
  }
  window.addEventListener('popstate', () => {
    showRoute(parseRoute(window.location.pathname));
  });

  // Same path as "reset current project" in the panel: rebuilds the
  // simulation only and never touches the staged parameters.
  labReset.addEventListener('click', () => {
    controller.reset();
    sim.resetTiming(performance.now());
  });

  showRoute(route);

  const experimentApi = {
    stageConfig(next) {
      if (next === undefined) return deepClone(stage);
      return controller.setStage(next);
    },
    applyConfig(nextOrMode, maybeMode) {
      if (nextOrMode && typeof nextOrMode === 'object') {
        controller.setStage(nextOrMode);
        const result = controller.applyConfig(maybeMode ?? 'rebuildScene');
        debug?.rebuildPane();
        return result;
      }
      return controller.applyConfig(nextOrMode ?? 'rebuildScene');
    },
    exportConfig: () => controller.exportConfig(),
    importConfig(text) {
      const result = controller.importConfig(text);
      debug?.rebuildPane();
      return result;
    },
    reset: () => controller.reset(),
    metrics: () => sim.metrics(),
    simStats: () => sim.stats(),
    goToTier,
    goHome: () => showRoute({ page: 'home' }, { push: true }),
  };
  Object.defineProperties(experimentApi, {
    config: { enumerable: true, get: () => current },
    staged: { enumerable: true, get: () => stage },
  });
  window.experiment = experimentApi;

  // A hidden page stops its render loop; the engine must stop with it.
  document.addEventListener('visibilitychange', () => {
    sim.setRunning(!document.hidden);
    if (!document.hidden) sim.resetTiming(performance.now());
  });
  sim.setRunning(!document.hidden);

  let drawnGeneration = view.generation;
  let drawnConfig = view.config;
  let lastFrame = performance.now();
  let lastPaperUpdate = 0;
  let smoothedFrameMs = 16.7;
  renderer.setAnimationLoop((nowMs) => {
    const realDt = Math.min(0.1, Math.max(0, (nowMs - lastFrame) / 1000));
    lastFrame = nowMs;
    smoothedFrameMs += ((realDt * 1000 || 16.7) - smoothedFrameMs) * 0.06;
    sim.setRenderFps(1000 / smoothedFrameMs);
    presentation.updateOrientation();
    presentation.updateCamera();
    // Drawing is per frame, not per simulation step: at 8x the school is
    // stepped eight times but drawn once.
    view = sim.step(nowMs, {
      timeScale: current.runtime.timeScale,
      fixedDt: current.runtime.fixedDt,
    }) ?? view;
    obstacleRenderer.sync(view.config);
    if (view.generation !== drawnGeneration) {
      drawnGeneration = view.generation;
      drawnConfig = view.config;
      schoolRenderer.rebuild(view);
      cameraController.onSimulationRebuilt(view);
    } else if (view.config !== drawnConfig) {
      drawnConfig = view.config;
      schoolRenderer.applyConfig(view);
    }
    // Everyone reads the same step: the renderer, the camera and the visuals.
    cameraController.view = view;
    schoolRenderer.update(view, realDt);
    cameraController.update(realDt);
    renderer.render(scene, camera);
    cameraController.renderPreview();
    schoolVisualizer.update(
      view,
      current,
      visibleLayers(),
      cameraController.selected
    );
    debug.update(nowMs);
    if (paperView && nowMs - lastPaperUpdate > 150) {
      lastPaperUpdate = nowMs;
      paperView.update();
    }
  });
  setStartup('Ready', 'ready');
  setTimeout(() => {
    startup.hidden = true;
  }, 900);
}

bootstrap().catch((error) => {
  console.error(error);
  setStartup(`Failed to start: ${error.message}`, 'error');
});
