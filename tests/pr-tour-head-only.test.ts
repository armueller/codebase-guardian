import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { HAS_NVIM, startNvim, makeFixture, sampleTour, writeTour, layout, type Nvim, type Fixture } from './helpers/nvim-harness.js';

// A tour without baseRoot has no before-side: feature tours, and steps that only add code.
describe('pr-tour head-only tours', { skip: !HAS_NVIM && 'nvim not on PATH' }, () => {
  let fx: Fixture;
  let nv: Nvim;
  before(() => {
    fx = makeFixture();
  });
  after(() => fx?.cleanup());
  beforeEach(() => {
    nv = startNvim(fx.headRoot);
  });
  afterEach(() => nv?.stop());

  const load = (tour: unknown) => nv.api('load', `[==[${writeTour(fx.root, tour)}]==]`);
  /** The sample tour without a base root, keeping only the stops a head-only tour can show. */
  const headOnly = (baseRoot?: null) => {
    const { baseRoot: _unused, ...t } = sampleTour(fx);
    const tour: any = { ...t, stops: t.stops.filter((s) => s.view === 'head') };
    if (baseRoot === null) tour.baseRoot = null;
    return tour;
  };

  it('loads without baseRoot, absent or null, and leaves head files editable', () => {
    for (const tour of [headOnly(), headOnly(null)]) {
      const r = load(tour);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.stops, 2);
      assert.deepEqual(r.dropped, []);
      const l = layout(nv);
      assert.deepEqual(l.wins.map((w: any) => [w.name, w.modifiable, w.readonly]), [[`${fx.headRoot}/src/unchanged.ts`, true, false]]);
    }
  });

  it('drops split and base stops, saying the tour has no baseRoot', () => {
    const { baseRoot: _unused, ...tour } = sampleTour(fx);
    const r = load(tour);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.stops, 2);
    assert.deepEqual(r.dropped, [
      "stop 1 dropped: view 'split' shows the base side, but this tour has no baseRoot",
      "stop 2 dropped: view 'split' shows the base side, but this tour has no baseRoot",
      "stop 4 dropped: view 'base' shows the base side, but this tour has no baseRoot",
    ]);
  });

  it('still requires headRoot, and a baseRoot that is given must be a string', () => {
    const { headRoot: _unused, ...noHead } = sampleTour(fx);
    assert.equal(load(noHead).error, 'headRoot is required and must be a string');
    assert.equal(load({ ...sampleTour(fx), baseRoot: 7 }).error, 'baseRoot must be a string when given');
  });

  it('jump --before reports that there is no base side', () => {
    load(headOnly());
    const r = nv.api('jump', `{ file = 'src/unchanged.ts', line = 2, before = true }`);
    assert.deepEqual(r, { ok: false, error: 'this tour has no base side (no baseRoot)' });
    assert.equal(nv.api('jump', `{ file = 'src/added.ts', line = 2 }`).ok, true);
  });

  it('where reports the head side, and clear works', () => {
    load(headOnly());
    const w = nv.api('where');
    assert.deepEqual([w.side, w.file, w.stop], ['head', 'src/unchanged.ts', 1]);
    assert.deepEqual(nv.api('clear'), { ok: true, cleared: true });
  });

  it('a head-only tour loaded after a two-sided one stops treating the old base root as base', () => {
    load(sampleTour(fx));
    load({ ...headOnly(), title: 'Head only' });
    assert.equal(nv.lua(`return require('pr-tour.state').real_roots.base == nil`), true);
  });
});
