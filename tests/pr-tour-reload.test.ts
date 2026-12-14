import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { HAS_NVIM, startNvim, makeFixture, sampleTour, writeTour, layout, marks, type Nvim, type Fixture } from './helpers/nvim-harness.js';

// A fixture per test: these tests rewrite worktree files on disk.
describe('pr-tour reload', { skip: !HAS_NVIM && 'nvim not on PATH' }, () => {
  let fx: Fixture;
  let nv: Nvim;
  beforeEach(() => {
    fx = makeFixture();
    nv = startNvim(fx.headRoot);
  });
  afterEach(() => {
    nv?.stop();
    fx?.cleanup();
  });

  const load = (tour: unknown, stop?: number) => {
    const file = writeTour(fx.root, tour);
    return nv.api('load', stop === undefined ? `[==[${file}]==]` : `{ path = [==[${file}]==], stop = ${stop} }`);
  };
  const where = () => nv.api('where').stop;
  const firstLine = (file: string) =>
    nv.lua<string>(`return vim.api.nvim_buf_get_lines(vim.fn.bufnr([==[${file}]==]), 0, 1, false)[1]`);

  describe('which stop is shown', () => {
    it('keeps the current stop when the same tour is loaded again', () => {
      load(sampleTour(fx));
      nv.keys(']s');
      nv.keys(']s');
      const r = load(sampleTour(fx));
      assert.equal(r.stop, 3);
      assert.equal(where(), 3);
      assert.equal(layout(nv).current, `${fx.headRoot}/src/unchanged.ts`);
    });

    it('starts at stop 1 for a first load and for a tour with another title', () => {
      assert.equal(load(sampleTour(fx)).stop, 1);
      nv.keys(']s');
      const other = { ...sampleTour(fx), title: 'Another behavior' };
      assert.equal(load(other).stop, 1);
      assert.equal(where(), 1);
    });

    it('moves to the last stop when the reloaded tour is shorter', () => {
      load(sampleTour(fx));
      nv.keys(']s');
      nv.keys(']s');
      nv.keys(']s');
      const t = sampleTour(fx);
      t.stops = t.stops.slice(0, 2);
      assert.equal(load(t).stop, 2);
      assert.equal(where(), 2);
    });

    it('shows the requested stop, also on a first load', () => {
      assert.equal(load(sampleTour(fx), 4).stop, 4);
      assert.equal(where(), 4);
      assert.equal(load(sampleTour(fx), 2).stop, 2);
      assert.equal(where(), 2);
    });

    it('refuses a stop outside the tour and leaves the loaded tour alone', () => {
      load(sampleTour(fx));
      nv.keys(']s');
      const other = { ...sampleTour(fx), title: 'Another behavior' };
      for (const bad of [0, 6, 1.5]) {
        const r = load(other, bad);
        assert.equal(r.ok, false);
        assert.match(r.error, /outside the tour \(5 stops\)/);
      }
      assert.equal(where(), 2);
      assert.equal(nv.lua(`return require('pr-tour.state').tour.title`), 'Fixture tour');
      assert.ok(marks(nv, `${fx.headRoot}/src/new-name.ts`).length > 0, 'pins of the loaded tour stay');
    });
  });

  describe('files changed on disk', () => {
    it('re-reads a changed head file so notes sit on the current text', () => {
      const file = `${fx.headRoot}/src/modified.ts`;
      load(sampleTour(fx));
      writeFileSync(file, 'const rewritten = 1;\n'.repeat(30));
      const r = load(sampleTour(fx));
      assert.deepEqual(r.notReloaded, []);
      assert.equal(firstLine(file), 'const rewritten = 1;');
      assert.ok(marks(nv, file).some((m) => m.row === 5 && m.text === '◀ new line inserted'));
    });

    it('re-reads a changed file that is open but not part of the shown stop', () => {
      const file = `${fx.headRoot}/src/unchanged.ts`;
      load(sampleTour(fx), 3);
      load(sampleTour(fx), 1);
      writeFileSync(file, 'const rewritten = 1;\n'.repeat(30));
      load(sampleTour(fx));
      assert.equal(firstLine(file), 'const rewritten = 1;');
    });

    it('keeps unsaved edits and reports the file', () => {
      const file = `${fx.headRoot}/src/modified.ts`;
      load(sampleTour(fx));
      nv.lua(`vim.api.nvim_buf_set_lines(vim.fn.bufnr([==[${file}]==]), 0, 1, false, { 'EDITED' }) return true`);
      writeFileSync(file, 'const rewritten = 1;\n'.repeat(30));
      const r = load(sampleTour(fx));
      assert.equal(r.ok, true);
      assert.deepEqual(r.notReloaded, ['src/modified.ts']);
      assert.equal(firstLine(file), 'EDITED');
      assert.equal(nv.lua(`return vim.api.nvim_get_mode().blocking`), false);
      assert.deepEqual(load(sampleTour(fx)).notReloaded, ['src/modified.ts'], 'still reported on the next load');
      nv.lua(`vim.api.nvim_buf_call(vim.fn.bufnr([==[${file}]==]), function() vim.cmd('silent write!') end) return true`);
      assert.deepEqual(load(sampleTour(fx)).notReloaded, [], 'saved, so no longer reported');
    });

    it('re-reads a changed base file and keeps it read-only', () => {
      const file = `${fx.baseRoot}/src/modified.ts`;
      load(sampleTour(fx));
      writeFileSync(file, 'const rewritten = 1;\n'.repeat(30));
      load(sampleTour(fx));
      assert.equal(firstLine(file), 'const rewritten = 1;');
      const b = layout(nv).wins[0];
      assert.equal(b.modifiable, false);
      assert.equal(b.readonly, true);
    });

    it('does not report an unsaved buffer whose file did not change', () => {
      const file = `${fx.headRoot}/src/modified.ts`;
      load(sampleTour(fx));
      nv.lua(`vim.api.nvim_buf_set_lines(vim.fn.bufnr([==[${file}]==]), 0, 1, false, { 'EDITED' }) return true`);
      assert.deepEqual(load(sampleTour(fx)).notReloaded, []);
    });
  });
});
