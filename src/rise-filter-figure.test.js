import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultConfig } from './experiment-config.js';
import { ExperimentSimulation } from './experiment-simulation.js';
import { riseAndFade } from './rise-filter-figure.js';

test('the rise figure draws the engine’s own panic, step for step', () => {
  const dt = 1 / 60;
  const config = createDefaultConfig();
  Object.assign(config.relations, { panicModel: 'wave', panicDirectGain: 1, panicRiseTime: 7 / 60, panicFadeTime: 0.75 });
  config.runtime.fixedDt = dt;
  const sim = new ExperimentSimulation({ scene: null, config, distanceField: { clearance: () => 1 } });
  sim.panic.fill(0);
  sim.panicTaps.fill(0);
  const figure = riseAndFade({ rise: 7 / 60, fade: 0.75, dt, lead: 4, on: 20, off: 30 });
  figure.panic.forEach((expected, step) => {
    sim.panicTapHead = (sim.panicTapHead + 1) % 64;
    sim.socialPanic[0] = 0;
    sim.threatLevel[0] = step >= 4 && step < 24 ? 1 : 0;
    const engine = sim._updatePanicWave(0, dt);
    assert.ok(Math.abs(engine - expected) < 1e-6, `step ${step}: engine ${engine}, figure ${expected}`);
  });
  // The filter alone falls in as many steps as it rose; panic does not.
  assert.ok(figure.filterOnly[24 + 7] < 1e-6);
  assert.ok(figure.panic[24 + 7] > 0.5);
});
