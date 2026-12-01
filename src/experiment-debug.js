import { Pane } from 'tweakpane';
import {
  createDefaultConfig,
  createParameterRegistry,
  getPath,
  setPath,
} from './experiment-config.js';
import {
  getLanguage,
  t,
  toggleLanguage,
  translateOptions,
} from './experiment-i18n.js';
import {
  VISUALS,
  allVisualLayers,
  visualOffered,
  visualsForField,
  visualsForPath,
} from './school-visualizer.js';
import { panelGroup, parameterCategory } from './parameter-categories.js';
import { mechanismFor, MECHANISMS } from './mechanisms.js';
import { createFovGlyph } from './fov-glyph.js';

// The read-only "actual radius" rows switch the same spheres as their factors.
const VISUAL_FOR_DERIVED_RADIUS = {
  separationRadius: 'separation',
  alignmentRadius: 'alignment',
  cohesionRadius: 'cohesion',
};

function niceRangeNumber(value) {
  return Number.parseFloat(value.toPrecision(8));
}

export function zoomRangeWindow(state, value, factor, limits) {
  const hardWidth = limits.max - limits.min;
  const minimumWidth = Math.min(
    hardWidth,
    Math.max(limits.step * 2, Number.EPSILON)
  );
  const width = Math.max(
    minimumWidth,
    Math.min(hardWidth, (state.max - state.min) * factor)
  );
  let min = value - width / 2;
  let max = value + width / 2;
  if (min < limits.min) {
    max += limits.min - min;
    min = limits.min;
  }
  if (max > limits.max) {
    min -= max - limits.max;
    max = limits.max;
  }
  min = Math.max(limits.min, min);
  max = Math.min(limits.max, max);
  const precisionStep =
    limits.step === 1
      ? 1
      : Math.min(
          limits.step,
          10 ** Math.floor(Math.log10(Math.max(width, Number.EPSILON) / 100))
        );
  return {
    min: niceRangeNumber(min),
    max: niceRangeNumber(max),
    step: niceRangeNumber(precisionStep),
  };
}

// Key order here is the tab order: tabs are rendered with Object.entries(PROJECTS).
// To reorder tabs, move the entries; do not add a separate ordering array.
const PROJECTS = {
  aquarium: {
    eyebrow: 'MAIN PROJECT',
    title: 'Aquarium',
    description: 'Size decides predator and prey in real time; energy and plankton are on, starvation is permanent.',
    dashboard: 'LIVE FOOD WEB',
  },
  ecology: {
    eyebrow: 'SUB-EXPERIMENT 02',
    title: 'Ecology run',
    description: 'Depletable plankton, real hunger and two-layer predation; ends when one population remains.',
    dashboard: 'ECOLOGY LEDGER',
  },
};

const HUNTING_FIELDS = new Set(['huntSenseRadius', 'lockRadius', 'huntFov']);
// Maps the tier-1 figure's rule toggles to their school-editor folder keys.
const RULE_FOLDER_KEYS = {
  separation: 'school:分离 · Separation',
  alignment: 'school:对齐 · Alignment',
  cohesion: 'school:凝聚 · Cohesion',
};

// Every section starts closed; see the folder rules in createExperimentDebug.
export const SCHOOL_SECTIONS = [
  {
    title: '身份与形态',
    fields: ['id', 'name', 'color', 'count', 'size'],
  },
  {
    title: '运动',
    fields: ['cruiseSpeed', 'maxSpeed', 'turnSpeed'],
  },
  {
    title: '生态角色',
    // metabolismMultiplier had a schema entry but no section, so it never
    // reached the panel.
    fields: ['grazeRate', 'metabolismMultiplier'],
  },
  // Each rule's radius sits beside its own field of view and its weight. The cohesion folder also holds
  // the switch for how the cohesion radius is set; only the field that mode
  // uses is shown (see radiusFieldShown).
  {
    title: '分离 · Separation',
    fields: ['separationRadius', 'separationFov', 'separationWeight'],
  },
  {
    title: '对齐 · Alignment',
    fields: ['alignmentRadius', 'alignmentFov', 'alignmentWeight'],
  },
  {
    title: '凝聚 · Cohesion',
    fields: ['cohesionRadius', 'targetNeighbors', 'cohesionFov', 'cohesionWeight'],
    derivedRadius: 'cohesionRadius',
    globalPaths: ['perception.radiusMode'],
  },
  // Panic and hunting radii, per species like the three above. Each folder
  // shows only once its tier has the mechanism.
  {
    title: '捕猎 · Hunting',
    fields: ['huntSenseRadius', 'lockRadius', 'huntFov'],
  },
  {
    title: '恐慌 · Panic',
    fields: [
      'threatRadius',
      'startleRadius',
      'releaseRadius',
      'alarmRadius',
      'relayRadius',
      'panicReach',
      'signalRadius',
      'panicFov',
    ],
  },
  {
    title: '出生布局',
    fields: ['spawnRegion', 'initialHeading'],
  },
];

export const SCHOOL_EMBEDDED_GLOBAL_PATHS = new Set(
  SCHOOL_SECTIONS.flatMap((section) => section.globalPaths ?? [])
);

const MAP_GROUPS = new Set([
  '障碍距离场',
  'Advanced · Distance Field',
  '障碍',
]);
const ECOLOGY_GROUPS = new Set([
  'Trait Coupling',
  '生态能量',
  '浮游资源',
]);
const CAPTURE_GROUPS = new Set(['捕食', '捕获特效']);

function downloadText(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

const inChinese = () => getLanguage() === 'zh';

function relationGlyph(relation) {
  return (
    inChinese()
      ? { pursuit: '追', evade: '逃', peer: '同', ignore: '·' }
      : { pursuit: 'P', evade: 'E', peer: '=', ignore: '·' }
  )[relation];
}

function relationLabel(relation) {
  return (
    inChinese()
      ? { pursuit: '捕食', evade: '逃逸', peer: '同级', ignore: '忽略' }
      : { pursuit: 'hunts', evade: 'flees', peer: 'peer', ignore: 'ignores' }
  )[relation];
}

function roleLabel(relations = []) {
  const pursuit = relations.includes('pursuit');
  const evade = relations.includes('evade');
  const zh = inChinese();
  if (pursuit && evade) return zh ? '双重角色：捕食者 + 被捕食者' : 'predator and prey';
  if (pursuit) return zh ? '捕食者' : 'predator';
  if (evade) return zh ? '被捕食者' : 'prey';
  return zh ? '同级群体' : 'peer';
}

function groupVisible(project, group) {
  if (MAP_GROUPS.has(group) || group.startsWith('障碍 ·')) {
    // Obstacle controls belong to a later tier that is not in this build.
    return false;
  }
  if (ECOLOGY_GROUPS.has(group)) {
    return project === 'aquarium' || project === 'ecology';
  }
  if (CAPTURE_GROUPS.has(group)) return true;
  return group !== '项目';
}

export function createExperimentDebug({
  controller,
  simulation,
  // Effect counts live in the renderer; the engine no longer draws.
  vfxStats = () => ({ particles: 0, corpses: 0 }),
}) {
  let pane = null;
  // The open school editor, so a color edit can retint it without a rebuild.
  let schoolEditorElement = null;
  let selectedSchoolIndex = 0;
  let roleState = null;
  let roleBindings = [];
  let boidState = null;
  let boidBindings = [];
  let visualRows = [];
  // Visuals the user switched off for the school being edited.
  const visualsOff = new Set();
  let shownVisuals = allVisualLayers(false);
  const rangeWindows = new Map();
  const defaultConfig = createDefaultConfig();
  const holder = document.getElementById('panel-holder');
  const panelNote = document.getElementById('panel-note');

  // Folder rules. Every folder starts closed and only one opens at a time:
  // opening a folder closes the one open before, unless that one is pinned.
  // Run controls are the exception, always open. Pins and the open folder are
  // remembered by key, so switching school or language keeps them.
  const pinnedKeys = new Set();
  let openKey = null;
  let leafFolders = [];
  const folderApis = new WeakMap();
  // Parameter path -> its row, for opening a slider from a formula symbol.
  let rowsByPath = new Map();
  // Cone drawings under field-of-view rows, re-read in update().
  let fovGlyphs = [];
  let targetRow = null;
  let adjustingFolds = false;
  const dashboard = document.createElement('section');
  dashboard.id = 'experiment-dashboard';
  dashboard.setAttribute('aria-label', 'Live school relations and metrics');
  dashboard.innerHTML = `
    <header>
      <span id="dashboard-kind">LIVE FOOD WEB</span>
      <strong id="probe-state" aria-live="polite">running</strong>
    </header>
    <pre id="experiment-metrics">…</pre>
  `;
  (document.getElementById('stage') ?? document.getElementById('app')).appendChild(dashboard);
  const dashboardKind = dashboard.querySelector('#dashboard-kind');
  const stateLabel = dashboard.querySelector('#probe-state');
  const metricsText = dashboard.querySelector('#experiment-metrics');
  let lastUpdate = 0;

  function projectMeta() {
    return (
      PROJECTS[controller.stage.runtime.project] ?? PROJECTS.aquarium
    );
  }

  function switchProject(project) {
    if (project === controller.stage.runtime.project) return;
    controller.stage.runtime.project = project;
    controller.applyConfig('rebuildScene', 'runtime.project');
    selectedSchoolIndex = Math.min(
      selectedSchoolIndex,
      controller.stage.schools.length - 1
    );
    rebuildPane();
  }

  function addProjectSwitcher() {
    const current = controller.stage.runtime.project;
    const meta = projectMeta();
    const switcher = document.createElement('section');
    switcher.id = 'project-switcher';
    switcher.innerHTML = `
      <header>
        <span>${meta.eyebrow}</span>
        <strong>${meta.title}</strong>
      </header>
      <div class="project-tabs" role="tablist" aria-label="Projects">
        ${Object.entries(PROJECTS)
          .map(
            ([id, item]) => `
              <button
                type="button"
                role="tab"
                data-project="${id}"
                aria-selected="${id === current}"
              >${item.title}</button>
            `
          )
          .join('')}
      </div>
      <p>${meta.description}</p>
    `;
    for (const button of switcher.querySelectorAll('[data-project]')) {
      button.addEventListener('click', () => {
        switchProject(button.dataset.project);
      });
    }
    holder.appendChild(switcher);
  }

  // Language is display-only and never enters the config, so "reset current project"
  // and "restore defaults" leave it alone; switching only needs a panel rebuild.
  function addLanguageToggle(root) {
    const title =
      getLanguage() === 'en' ? 'Language · English → 中文' : '语言 · 中文 → English';
    root.addButton({ title }).on('click', () => {
      toggleLanguage();
      rebuildPane();
    });
  }

  // Resetting the fish and restoring the parameters are separate: a reader
  // who tuned something may want to rerun it without losing the tuning.
  function addRunFolder(root) {
    const run = root.addFolder({ title: t('运行'), expanded: true });
    run.element.classList.add('is-run');
    run.addButton({ title: t('重置鱼群') }).on('click', () => {
      controller.reset();
    });
    run.addButton({ title: t('恢复默认参数') }).on('click', () => {
      controller.restoreDefaults();
      rangeWindows.clear();
      selectedSchoolIndex = 0;
      rebuildPane();
    });
    return run;
  }

  function addConfigButtons(root) {
    const actions = root.addFolder({ title: t('配置文件'), expanded: false });
    registerLeaf(actions, 'config');
    actions.addButton({ title: t('导出 JSON') }).on('click', () => {
      downloadText(
        `experiment-${controller.stage.runtime.seed}.json`,
        controller.exportConfig()
      );
    });
    actions.addButton({ title: t('导入 JSON') }).on('click', () => {
      const text = window.prompt(
        inChinese() ? '粘贴完整 ExperimentConfig JSON' : 'Paste a complete ExperimentConfig JSON'
      );
      if (!text) return;
      try {
        controller.importConfig(text);
        rangeWindows.clear();
        selectedSchoolIndex = 0;
        rebuildPane();
      } catch (error) {
        window.alert(error.message);
      }
    });
    actions.addButton({ title: t('保存到浏览器') }).on('click', () => {
      localStorage.setItem(
        'experiment-config-v2',
        controller.exportConfig()
      );
    });
    actions.addButton({ title: t('读取浏览器配置') }).on('click', () => {
      const text = localStorage.getItem('experiment-config-v2');
      if (!text) return;
      controller.importConfig(text);
      rangeWindows.clear();
      selectedSchoolIndex = 0;
      rebuildPane();
    });
    actions.addButton({ title: t('复制 seed') }).on('click', () => {
      navigator.clipboard?.writeText(String(controller.stage.runtime.seed));
    });
    actions.addButton({ title: t('导出实验报告') }).on('click', () => {
      downloadText(
        `experiment-report-${controller.stage.runtime.seed}.json`,
        JSON.stringify(simulation.metrics(), null, 2)
      );
    });
  }

  function bindSpec(folder, spec) {
    const keys = spec.path.split('.');
    const key = keys.pop();
    const parent = keys.reduce(
      (value, part) => value[part],
      controller.stage
    );
    const isNumeric =
      typeof parent[key] === 'number' &&
      spec.min !== undefined &&
      !spec.options;
    const initialRange = isNumeric
      ? { min: spec.min, max: spec.max, step: spec.step }
      : null;
    let range = isNumeric
      ? { ...(rangeWindows.get(spec.path) ?? initialRange) }
      : null;
    if (
      isNumeric &&
      (parent[key] < range.min || parent[key] > range.max)
    ) {
      range = { ...initialRange };
      rangeWindows.delete(spec.path);
    }
    const configuredDefault = getPath(defaultConfig, spec.path);
    const defaultValue =
      configuredDefault === undefined ? parent[key] : configuredDefault;
    let binding = null;
    // A field-of-view row carries a small drawing of its cone underneath.
    const mechanism = key.endsWith('Fov') ? mechanismFor(spec.path) : null;
    const glyph = mechanism ? createFovGlyph(MECHANISMS[mechanism].color) : null;
    if (glyph) fovGlyphs.push({ glyph, read: () => parent[key] });

    function bindingOptions(index) {
      const options = { label: t(spec.label) };
      if (isNumeric) {
        options.min = range.min;
        options.max = range.max;
        options.step = range.step;
      }
      if (spec.options) options.options = translateOptions(spec.options);
      if (index !== undefined && index >= 0) options.index = index;
      return options;
    }

    function applyChange(event) {
      if (spec.applyMode !== 'live' && !event.last) return;
      try {
        controller.applyConfig(spec.applyMode, spec.path);
        if (
          spec.path === `schools.${selectedSchoolIndex}.color` &&
          schoolEditorElement?.isConnected
        ) {
          schoolEditorElement.style.setProperty('--school-color', parent[key]);
        }
        if (spec.path === 'tank.preset' || spec.path === 'perception.radiusMode') {
          setTimeout(rebuildPane, 0);
        } else if (
          spec.path.endsWith('.name') ||
          spec.path.endsWith('.id') ||
          spec.path.endsWith('.count')
        ) {
          setTimeout(rebuildPane, 0);
        }
      } catch (error) {
        setPath(
          controller.stage,
          spec.path,
          getPath(controller.current, spec.path)
        );
        window.alert(error.message);
        if (
          isNumeric &&
          (parent[key] < range.min || parent[key] > range.max)
        ) {
          range = { ...initialRange };
          rangeWindows.delete(spec.path);
          rebuildBinding();
        } else {
          binding.refresh();
        }
      }
    }

    function addLabelButton(label, text, title, action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'param-btn';
      button.textContent = text;
      button.title = title;
      button.setAttribute('aria-label', title);
      button.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
      });
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        action();
      });
      label.appendChild(button);
    }

    function decorate() {
      const label = binding.element.querySelector('.tp-lblv_l');
      if (!label) return;
      const zh = inChinese();
      label.title = isNumeric
        ? zh
          ? `当前量程 ${range.min}–${range.max} · 安全范围 ${spec.min}–${spec.max} · 默认 ${defaultValue}`
          : `range ${range.min}–${range.max} · safe ${spec.min}–${spec.max} · default ${defaultValue}`
        : zh
          ? `默认 ${defaultValue}`
          : `default ${defaultValue}`;
      addLabelButton(
        label,
        '↺',
        zh
          ? `恢复默认值 ${defaultValue} 和完整量程`
          : `Reset to default ${defaultValue} and full range`,
        resetParameter
      );
      if (!isNumeric) return;
      addLabelButton(label, '+', zh ? '缩小量程，以当前值为中心' : 'Narrow the range around the current value', () =>
        zoom(0.5)
      );
      addLabelButton(label, '−', zh ? '扩大量程，以当前值为中心' : 'Widen the range around the current value', () =>
        zoom(2)
      );
    }

    function attach() {
      binding.on('change', applyChange);
      decorate();
      if (isNewSpec(spec)) markNew(binding.element);
      if (isIntroducedSpec(spec)) colorFolder(folder, spec);
      rowsByPath.set(spec.path, binding.element);
      wireVisualRow(binding.element, visualKeysForSpec(spec));
      if (glyph) {
        // Inside the row, on a line of its own: as a sibling the panel
        // library put it after the next row.
        binding.element.classList.add('has-fov-glyph');
        binding.element.append(glyph.element);
        glyph.set(parent[key]);
        binding.on('change', () => glyph.set(parent[key]));
      }
    }

    function rebuildBinding() {
      const index = folder.children.indexOf(binding);
      binding?.dispose();
      binding = folder.addBinding(parent, key, bindingOptions(index));
      attach();
    }

    function zoom(factor) {
      range = zoomRangeWindow(range, parent[key], factor, {
        min: spec.min,
        max: spec.max,
        step: spec.step,
      });
      rangeWindows.set(spec.path, range);
      rebuildBinding();
    }

    function resetParameter() {
      parent[key] = defaultValue;
      if (isNumeric) {
        range = { ...initialRange };
        rangeWindows.delete(spec.path);
        rebuildBinding();
      } else {
        binding.refresh();
      }
      applyChange({ value: parent[key], last: true });
    }

    binding = folder.addBinding(parent, key, bindingOptions());
    attach();
    return binding;
  }

  function addSchoolEditor(root, registry) {
    selectedSchoolIndex = Math.max(
      0,
      Math.min(
        selectedSchoolIndex,
        controller.stage.schools.length - 1
      )
    );
    const schools = controller.stage.schools;
    const school = schools[selectedSchoolIndex];
    const editor = root.addFolder({
      title: `${t('鱼群')} ${selectedSchoolIndex + 1}/${schools.length} · ${school.name}`,
      expanded: true,
    });
    // The school's own tone, so it is clear whose numbers these are.
    editor.element.classList.add('school-editor');
    editor.element.style.setProperty('--school-color', school.color);
    schoolEditorElement = editor.element;
    if (schools.length > 1) {
      editor
        .addButton({ title: t('← 上一个鱼群') })
        .on('click', () => {
          selectedSchoolIndex =
            (selectedSchoolIndex - 1 + schools.length) % schools.length;
          rebuildPane();
        });
      editor
        .addButton({ title: t('下一个鱼群 →') })
        .on('click', () => {
          selectedSchoolIndex =
            (selectedSchoolIndex + 1) % schools.length;
          rebuildPane();
        });
    }
    if (controller.panelScope?.allowSchoolEditing ?? true) {
      const addButton = editor.addButton({ title: t('+ 新增鱼群（复制当前）') });
      addButton.on('click', () => {
        controller.addSchool(selectedSchoolIndex);
        selectedSchoolIndex = controller.stage.schools.length - 1;
        rebuildPane();
      });
      const removeButton = editor.addButton({ title: t('− 删除当前鱼群') });
      removeButton.on('click', () => {
        try {
          controller.removeSchool(selectedSchoolIndex);
          selectedSchoolIndex = Math.min(
            selectedSchoolIndex,
            controller.stage.schools.length - 1
          );
          rebuildPane();
        } catch (error) {
          window.alert(error.message);
        }
      });
      if (controller.panelScope?.isNewSchoolEditing) {
        markNew(addButton.element);
        markNew(removeButton.element);
      }
    }

    roleState = {
      role: t('计算中…'),
      relations: '—',
      derived: '—',
    };
    // Roles only mean something when there is someone to hunt or flee.
    const showRoles =
      schools.length > 1 && controller.stage.relations.enabled !== false;
    roleBindings = !showRoles ? [] : [
      editor.addBinding(roleState, 'role', {
        label: t('体型自动角色'),
        readonly: true,
      }),
      editor.addBinding(roleState, 'relations', {
        label: t('对其他鱼群'),
        readonly: true,
      }),
      editor.addBinding(roleState, 'derived', {
        label: t('派生感知'),
        readonly: true,
      }),
    ];
    boidState = {
      separationRadius: '—',
      alignmentRadius: '—',
      cohesionRadius: '—',
    };
    boidBindings = [];

    const prefix = `schools.${selectedSchoolIndex}.`;
    const specs = registry.filter((spec) => spec.path.startsWith(prefix));
    for (const section of SCHOOL_SECTIONS) {
      const sectionSpecs = specs.filter((spec) => {
        const relative = spec.path.slice(prefix.length);
        return section.fields.some(
          (field) =>
            (relative === field || relative.startsWith(`${field}.`)) &&
            schoolFieldVisible(field) &&
            radiusFieldShown(field)
        );
      });
      if (
        sectionSpecs.length === 0 &&
        !section.derivedRadius &&
        !section.globalPaths?.length
      ) {
        continue;
      }
      const folder = editor.addFolder({ title: t(section.title) });
      registerLeaf(folder, `school:${section.title}`);
      if (section.derivedRadius && radiusComputed()) {
        const radiusBinding = folder.addBinding(boidState, section.derivedRadius, {
          label: t('actual radius'),
          readonly: true,
        });
        boidBindings.push(radiusBinding);
        wireVisualRow(
          radiusBinding.element,
          offeredVisuals([VISUAL_FOR_DERIVED_RADIUS[section.derivedRadius]])
        );
      }
      if (!section.globalAfterFields) {
        for (const path of section.globalPaths ?? []) {
          const globalSpec = registry.find((spec) => spec.path === path);
          if (globalSpec) bindSpec(folder, globalSpec);
        }
      }
      for (const spec of sectionSpecs) bindSpec(folder, spec);
      if (section.globalAfterFields) {
        for (const path of section.globalPaths ?? []) {
          const globalSpec = registry.find((spec) => spec.path === path);
          if (globalSpec) bindSpec(folder, globalSpec);
        }
      }
    }
  }

  // Visuals follow the panel. A row that shapes something in the tank (a
  // radius sphere, the blind cone, the look-ahead ray...) shows it while the
  // row is on screen, that is, while every folder around it is expanded, for
  // the school being edited. Clicking the row's name turns it off; clicking
  // again turns it back on. Expanding a folder turns its visuals on again.
  function offeredVisuals(keys) {
    return keys.filter((key) => key && visualOffered(key, controller.panelScope));
  }

  function visualKeysForSpec(spec) {
    const match = /^schools\.\d+\.([^.]+)$/.exec(spec.path);
    return offeredVisuals(
      match ? visualsForField(match[1]) : visualsForPath(spec.path)
    );
  }

  function rowOnScreen(element) {
    for (let node = element.parentElement; node && node !== holder; node = node.parentElement) {
      if (node.classList.contains('tp-fldv') && !node.classList.contains('tp-fldv-expanded')) {
        return false;
      }
      if (node.classList.contains('tp-rotv') && !node.classList.contains('tp-rotv-expanded')) {
        return false;
      }
    }
    return element.isConnected;
  }

  function wireVisualRow(element, keys) {
    const label = element?.querySelector('.tp-lblv_l');
    if (!label || keys.length === 0) return;
    element.classList.add('vis-row');
    element.style.setProperty('--vis-color', VISUALS[keys[0]].color);
    const names = keys.map((key) => t(VISUALS[key].label)).join(', ');
    label.title = `${label.title ? `${label.title}\n` : ''}${
      inChinese() ? `点击隐藏/显示：${names}` : `Click to hide or show: ${names}`
    }`;
    label.addEventListener('click', (event) => {
      if (event.target.closest('.param-btn')) return;
      const allOn = keys.every((key) => shownVisuals[key]);
      for (const key of keys) {
        if (allOn) visualsOff.add(key);
        else visualsOff.delete(key);
      }
      refreshVisualRows();
    });
    visualRows.push({ element, keys });
    refreshVisualRows();
  }

  function refreshVisualRows() {
    visualRows = visualRows.filter((row) => row.element.isConnected);
    shownVisuals = allVisualLayers(false);
    for (const row of visualRows) {
      if (!rowOnScreen(row.element)) continue;
      for (const key of row.keys) {
        if (!visualsOff.has(key)) shownVisuals[key] = true;
      }
    }
    for (const row of visualRows) {
      row.element.classList.toggle(
        'vis-on',
        row.keys.some((key) => shownVisuals[key])
      );
    }
  }

  // Folders open and close through Tweakpane's own buttons; watch their class.
  const foldObserver = new MutationObserver((mutations) => {
    let changed = false;
    for (const mutation of mutations) {
      const node = mutation.target;
      const folder = node.classList.contains('tp-fldv') || node.classList.contains('tp-rotv');
      if (!folder) continue;
      changed = true;
      const expanded =
        node.classList.contains('tp-fldv-expanded') ||
        node.classList.contains('tp-rotv-expanded');
      const wasExpanded = /tp-(fldv|rotv)-expanded/.test(mutation.oldValue ?? '');
      if (expanded && !wasExpanded) {
        for (const row of visualRows) {
          if (node.contains(row.element)) {
            for (const key of row.keys) visualsOff.delete(key);
          }
        }
      }
    }
    if (changed) refreshVisualRows();
  });
  foldObserver.observe(holder, {
    attributes: true,
    attributeFilter: ['class'],
    attributeOldValue: true,
    subtree: true,
  });

  function registerLeaf(api, key) {
    folderApis.set(api.element, api);
    leafFolders.push({ key, api });
    api.expanded = pinnedKeys.has(key) || key === openKey;
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'fold-pin';
    pin.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 1.5 14.5 5.5 12.3 6.2 9.6 8.9 10 12.4 8.6 13.8 5.9 11.1 2.5 14.5 1.5 13.5 4.9 10.1 2.2 7.4 3.6 6 7.1 6.4 9.8 3.7Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
    const syncPin = () => {
      const pinned = pinnedKeys.has(key);
      api.element.classList.toggle('is-pinned', pinned);
      const label = inChinese()
        ? pinned ? '取消固定' : '固定展开'
        : pinned ? 'Unpin' : 'Pin open';
      pin.title = label;
      pin.setAttribute('aria-label', label);
      pin.setAttribute('aria-pressed', String(pinned));
    };
    pin.addEventListener('click', (event) => {
      event.stopPropagation();
      if (pinnedKeys.has(key)) {
        pinnedKeys.delete(key);
        // Back to an ordinary open folder, which may only be the one.
        if (api.expanded && openKey !== null && openKey !== key) {
          setExpanded(api, false);
        } else if (api.expanded) {
          openKey = key;
        }
      } else {
        pinnedKeys.add(key);
        if (openKey === key) openKey = null;
        setExpanded(api, true);
      }
      syncPin();
    });
    api.element.classList.add('has-pin');
    api.element.appendChild(pin);
    syncPin();
    api.on('fold', (event) => {
      if (adjustingFolds) return;
      if (event.expanded) {
        if (!pinnedKeys.has(key)) openKey = key;
        for (const other of leafFolders) {
          if (other.api === api || pinnedKeys.has(other.key)) continue;
          if (other.api.expanded) setExpanded(other.api, false);
        }
      } else {
        // Closing a pinned folder unpins it.
        if (pinnedKeys.delete(key)) syncPin();
        if (openKey === key) openKey = null;
      }
      if (targetRow && !rowOnScreen(targetRow)) clearTarget();
    });
  }

  function setExpanded(api, expanded) {
    adjustingFolds = true;
    api.expanded = expanded;
    adjustingFolds = false;
  }

  function clearTarget() {
    targetRow?.classList.remove('is-target');
    targetRow = null;
  }

  // Hunting radii only mean something on a school that hunts. When the school
  // being edited hunts no one (at tiers 3 and 4 the first school is the prey),
  // a click on one of them switches the editor to the first school that does.
  function huntingSchoolIndex() {
    const matrix = simulation.metrics().relationMatrix ?? [];
    if (matrix[selectedSchoolIndex]?.includes('pursuit')) return selectedSchoolIndex;
    const index = matrix.findIndex((row) => row.includes('pursuit'));
    return index >= 0 ? index : selectedSchoolIndex;
  }

  // Syncs the school editor's Separation / Alignment / Cohesion folders with
  // the tier-1 neighbor figure's active rule toggles so multiple rule folders
  // (and their 3D tank spheres) can stay open together without breaking the
  // single-folder rule for manual clicks.
  function syncRuleFolders(activeRules, changed) {
    const activeKeys = new Set(
      activeRules.map((rule) => RULE_FOLDER_KEYS[rule]).filter(Boolean)
    );
    const ruleKeySet = new Set(Object.values(RULE_FOLDER_KEYS));
    const foldersByKey = new Map(leafFolders.map((entry) => [entry.key, entry]));

    // Ensure enclosing folders (Fish / school editor) are open when at least
    // one rule is active.
    if (activeKeys.size > 0) {
      for (const key of activeKeys) {
        const entry = foldersByKey.get(key);
        if (!entry) continue;
        const ancestors = [];
        for (
          let node = entry.api.element.parentElement;
          node && node !== holder;
          node = node.parentElement
        ) {
          const api = folderApis.get(node);
          if (api) ancestors.unshift(api);
        }
        for (const api of ancestors) {
          if (!api.expanded) setExpanded(api, true);
        }
      }
    }

    // Close any unpinned non-active folder; open every active rule folder.
    for (const entry of leafFolders) {
      if (activeKeys.has(entry.key)) {
        if (!entry.api.expanded) setExpanded(entry.api, true);
      } else if (!pinnedKeys.has(entry.key) && entry.api.expanded) {
        // When all rule toggles are switched off, only collapse the three rule
        // folders so an unrelated folder the reader opened stays put.
        if (activeKeys.size > 0 || ruleKeySet.has(entry.key)) {
          setExpanded(entry.api, false);
        }
      }
    }

    if (activeKeys.size > 0) {
      const focusKey = changed?.on
        ? RULE_FOLDER_KEYS[changed.rule]
        : [...activeKeys].at(-1);
      if (focusKey && !pinnedKeys.has(focusKey)) openKey = focusKey;
      const focusEntry = focusKey ? foldersByKey.get(focusKey) : null;
      if (focusEntry && changed?.on) {
        setTimeout(() => {
          focusEntry.api.element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }, 240);
      }
    } else if (ruleKeySet.has(openKey)) {
      openKey = null;
    }
    clearTarget();
  }

  // Opens the folder holding a parameter and scrolls it into view. A school
  // field (`schools.*.x`) means the school being edited, except a hunting
  // radius (see huntingSchoolIndex). Returns false when this tier's panel does
  // not show the parameter.
  function revealParameter(path) {
    const field = /^schools\.\*\.(.+)$/.exec(path)?.[1];
    if (HUNTING_FIELDS.has(field)) {
      const hunter = huntingSchoolIndex();
      if (hunter !== selectedSchoolIndex) {
        selectedSchoolIndex = hunter;
        rebuildPane();
      }
    }
    const concrete = path.replace(/^schools\.\*\./, `schools.${selectedSchoolIndex}.`);
    const row = rowsByPath.get(concrete);
    if (!row?.isConnected) return false;
    const chain = [];
    for (let node = row.parentElement; node && node !== holder; node = node.parentElement) {
      const api = folderApis.get(node);
      if (api) chain.unshift(api);
    }
    // Outer folders first, so the leaf's own fold event closes the others.
    for (const api of chain) api.expanded = true;
    clearTarget();
    targetRow = row;
    const mechanism = mechanismFor(path);
    if (mechanism) row.style.setProperty('--mech-color', MECHANISMS[mechanism].color);
    row.classList.add('is-target');
    // Wait for the folder's opening animation before measuring.
    setTimeout(() => {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 240);
    return true;
  }

  // Tier 1 introduces every mechanism it shows; later tiers only their new
  // core parameters. Display and engine settings are never a tier's subject.
  function isIntroducedSpec(spec) {
    const scope = controller.panelScope;
    if (!scope) return false;
    if (['display', 'internal', 'run'].includes(parameterCategory(spec))) return false;
    return scope.firstTier || isNewSpec(spec);
  }

  // A folder holding an introduced parameter takes its mechanism's color.
  function colorFolder(folder, spec) {
    const mechanism = mechanismFor(spec.path);
    if (!mechanism || folder.element.classList.contains('has-mech')) return;
    folder.element.classList.add('has-mech');
    folder.element.style.setProperty('--mech-color', MECHANISMS[mechanism].color);
  }

  // Highlight what this tier adds over the tier before it. The enclosing
  // folders get a marker too, so a new parameter inside a collapsed folder
  // is still visible.
  function markNew(element) {
    element.classList.add('is-new');
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (node.classList.contains('tp-fldv')) node.classList.add('has-new');
      if (node === holder) break;
    }
  }

  function isNewSpec(spec) {
    const scope = controller.panelScope;
    if (!scope?.isNewCoreGlobal) return false;
    // Display and engine settings are not what a tier teaches.
    if (['display', 'internal'].includes(parameterCategory(spec))) return false;
    const match = /^schools\.\d+\.([^.]+)/.exec(spec.path);
    return match
      ? scope.isNewCoreSchoolField(match[1])
      : scope.isNewCoreGlobal(spec);
  }

  // A research tier can narrow the panel to the parameters it introduces.
  // Without a scope the panel falls back to the per-project rules.
  function globalVisible(project, spec) {
    const scope = controller.panelScope;
    return scope ? scope.showGlobal(spec) : groupVisible(project, spec.group);
  }

  // A set cohesion radius and a target neighbor count are two ways to the
  // same radius; show the one perception.radiusMode uses.
  function radiusComputed() {
    return controller.stage.perception.radiusMode === 'neighbors';
  }

  function radiusFieldShown(field) {
    if (field === 'cohesionRadius') return !radiusComputed();
    if (field === 'targetNeighbors') return radiusComputed();
    return true;
  }

  function schoolFieldVisible(field) {
    return controller.panelScope?.showSchoolField(field) ?? true;
  }

  // Global parameters a reader can see here: not per-school, not already shown
  // inside a school's section, allowed by the tier, and not obstacles (that
  // tier is not in this build).
  function visibleGlobalSpecs(registry) {
    const project = controller.stage.runtime.project;
    return registry.filter(
      (spec) =>
        !spec.path.startsWith('schools.') &&
        spec.path !== 'runtime.project' &&
        !SCHOOL_EMBEDDED_GLOBAL_PATHS.has(spec.path) &&
        globalVisible(project, spec) &&
        parameterCategory(spec) !== 'obstacles'
    );
  }

  function addGroupFolders(root, specs) {
    const folders = new Map();
    for (const spec of specs) {
      const group = panelGroup(spec);
      let folder = folders.get(group);
      if (!folder) {
        folder = root.addFolder({ title: t(group) });
        registerLeaf(folder, `group:${group}`);
        folders.set(group, folder);
      }
      bindSpec(folder, spec);
    }
  }

  // Environment, Fish, More and Non-research only group the folders inside.
  function addContainer(root, title, expanded) {
    const folder = root.addFolder({ title, expanded });
    folderApis.set(folder.element, folder);
    return folder;
  }

  // Environment and fish are the model. Display and engine internals come
  // last and folded, so a reader who came for the rules does not wade through
  // camera damping and particle colors to find one.
  function addCategorizedParameters(root, registry, runFolder) {
    const globals = visibleGlobalSpecs(registry);
    // An unmapped group stays visible with the fish rather than disappearing;
    // parameter-categories.test.js keeps that from happening silently.
    const inCategory = (...names) =>
      globals.filter((spec) => names.includes(parameterCategory(spec) ?? 'fish'));
    const isDetail = (spec) => controller.panelScope?.isDetailGlobal(spec) ?? false;
    const research = (...names) => inCategory(...names).filter((spec) => !isDetail(spec));
    for (const spec of research('run')) bindSpec(runFolder, spec);
    const environment = research('environment');
    if (environment.length > 0) {
      addGroupFolders(addContainer(root, t('环境'), true), environment);
    }
    const fish = addContainer(root, t('鱼'), true);
    addSchoolEditor(fish, registry);
    addGroupFolders(fish, research('fish'));
    // A tier's details: research parameters, just not the ones to start with.
    const details = inCategory('run', 'environment', 'fish').filter(isDetail);
    if (details.length > 0) {
      addGroupFolders(addContainer(root, t('更多参数'), false), details);
    }
    const nonResearch = inCategory('display', 'internal');
    if (nonResearch.length > 0) {
      addGroupFolders(addContainer(root, t('非研究部分'), false), nonResearch);
    }
  }

  function rebuildPane() {
    // Structural changes intentionally destroy the whole pane. The project
    // switcher and selected-school editor therefore cannot retain listeners.
    pane?.dispose();
    holder.replaceChildren();
    // A rebuilt panel is a freshly opened one: its visuals start on again.
    visualRows = [];
    visualsOff.clear();
    shownVisuals = allVisualLayers(false);
    leafFolders = [];
    rowsByPath = new Map();
    fovGlyphs = [];
    targetRow = null;
    const scope = controller.panelScope;
    if (!scope) addProjectSwitcher();
    const meta = projectMeta();
    pane = new Pane({
      title: `${scope?.eyebrow ?? meta.eyebrow} · ${t('参数')}`,
      container: holder,
    });
    renderPanelNote();
    addLanguageToggle(pane);
    const runFolder = addRunFolder(pane);
    const registry = createParameterRegistry(controller.stage);
    addCategorizedParameters(pane, registry, runFolder);
    addConfigButtons(pane);
  }

  function renderPanelNote() {
    if (!panelNote) return;
    const first = controller.panelScope?.firstTier;
    panelNote.innerHTML = inChinese()
      ? `${first ? '<b>有颜色的文件夹</b>是这一级的机制' : '<b>粗体</b>是这一级新加的参数，所在的文件夹有颜色'}。一次只展开一个文件夹，点 📌 可以固定。点公式里的字母，会打开对应的滑块。`
      : `${first ? '<b>Colored folders</b> hold this tier’s mechanisms' : '<b>Bold</b> parameters are new at this tier; their folders are colored'}. One folder opens at a time; pin (📌) to keep one open. Click a symbol in a formula to open its slider.`;
  }

  function updateSelectedSchool(metrics) {
    const school = metrics.population[selectedSchoolIndex];
    const row = metrics.relationMatrix[selectedSchoolIndex];
    if (!school || !row || !roleState) return;
    roleState.role = roleLabel(row);
    roleState.relations = row
      .map((relation, index) => {
        if (index === selectedSchoolIndex) return null;
        return `${metrics.population[index].name}:${relationLabel(relation)}`;
      })
      .filter(Boolean)
      .join(' · ');
    roleState.derived =
      `size ${school.size.toFixed(2)} · threat ${school.threatRadius.toFixed(3)} · lock ${school.lockRadius.toFixed(3)}`;
    boidState.separationRadius =
      school.separationRadius.toFixed(3);
    boidState.alignmentRadius =
      school.alignmentRadius.toFixed(3);
    boidState.cohesionRadius =
      school.cohesionRadius.toFixed(3);
    for (const binding of roleBindings) binding.refresh();
    for (const binding of boidBindings) binding.refresh();
  }

  function update(nowMs) {
    if (nowMs - lastUpdate < 120) return;
    lastUpdate = nowMs;
    // The Tier 1 figure and the reset buttons change cones without a change
    // event on the row, so the drawings re-read their value here.
    for (const { glyph, read } of fovGlyphs) glyph.set(read());
    const metrics = simulation.metrics();
    const fx = vfxStats();
    const meta = PROJECTS[metrics.project] ?? PROJECTS.aquarium;
    const ecologyOn = controller.current.ecology.enabled !== false;
    const predationOn = controller.current.relations.enabled !== false;
    // Only what this tier has: no food web before hunting exists, no energy
    // before tier 5. It sits over the tank, so every extra line costs view.
    const foodWeb = predationOn && metrics.population.length > 1;
    dashboard.dataset.project = metrics.project;
    dashboardKind.textContent = foodWeb ? meta.dashboard : 'LIVE SCHOOLS';
    let stateText = 'running';
    if (metrics.project === 'aquarium') {
      stateText = foodWeb ? 'LIVE · SIZE ROLES' : 'LIVE';
    } else if (metrics.project === 'ecology') {
      stateText =
        metrics.ecology.state === 'winner'
          ? `WIN · ${metrics.ecology.winnerName}`
          : metrics.ecology.state === 'collapse'
            ? 'COLLAPSE · NO WINNER'
            : 'LIVE · ENERGY';
    }
    stateLabel.textContent = stateText;
    updateSelectedSchool(metrics);
    const matrix = metrics.relationMatrix
      .map(
        (row, index) =>
          `${metrics.population[index].name.padEnd(4, ' ')} ${row
            .map(relationGlyph)
            .join('  ')}`
      )
      .join('\n');
    const population = metrics.population
      .map((item) => {
        const ecology = ecologyOn
          ? ` E=${(item.averageEnergy * 100).toFixed(0)}% dead=${item.deaths.captured}/${item.deaths.starved}`
          : predationOn
            ? ` eaten=${item.deaths.captured}`
            : '';
        return `${item.name} ${item.alive}/${item.target} size=${item.size.toFixed(2)} r=${item.neighborRadius.toFixed(3)}${ecology}`;
      })
      .join('\n');
    const capture = metrics.predatorPairs
      .map((pair) => {
        const closure = Number.isFinite(pair.nominalClosureSeconds)
          ? `${pair.nominalClosureSeconds.toFixed(2)}s`
          : '∞';
        return `${pair.actor}→${pair.target} cap=${pair.captures}/${pair.chaseStarts} ${(pair.conversion * 100).toFixed(1)}% chase=${pair.averageChaseSeconds.toFixed(2)}s close=${closure}`;
      })
      .join('\n');
    const relationsTitle = inChinese()
      ? '体型派生关系（行作用于列）'
      : 'Relations by size (row acts on column) · P hunts · E flees · = peer';
    metricsText.textContent =
      population +
      (foodWeb ? `\n\n${relationsTitle}\n${matrix}` : '') +
      `${foodWeb && capture ? `\n${capture}` : ''}` +
      `${
        ecologyOn
          ? `

corpses=${fx.corpses} plankton bites=${metrics.ecology.plankton.consumed.toFixed(0)}` +
            (metrics.project === 'ecology'
              ? `
outcome=${metrics.ecology.state}${metrics.ecology.winnerName ? ` winner=${metrics.ecology.winnerName}` : ''}`
              : '')
          : ''
      }` +
      `\npairs=${metrics.pairCount} sim=${metrics.simulationMs.toFixed(1)}ms render=${metrics.renderFps.toFixed(0)}fps` +
      (predationOn
        ? `\ncaptures=${metrics.captures} fx=${fx.particles} deaths=permanent`
        : '') +
      `${metrics.warnings.length ? `\nwarning: ${metrics.warnings.join(' · ')}` : ''}`;
  }

  rebuildPane();
  return {
    update,
    rebuildPane,
    revealParameter,
    syncRuleFolders,
    // What the tank should draw: visuals for the school being edited only.
    visualLayersBySchool(schoolCount) {
      return Array.from({ length: schoolCount }, (_, index) =>
        index === selectedSchoolIndex ? shownVisuals : null
      );
    },
    dispose() {
      foldObserver.disconnect();
      pane?.dispose();
      dashboard.remove();
    },
    get pane() {
      return pane;
    },
    get selectedSchool() {
      return selectedSchoolIndex;
    },
  };
}
