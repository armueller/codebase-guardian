import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import path from 'node:path';
import { HAS_NVIM, startNvim, makeFixture, sampleTour, writeTour, type Nvim, type Fixture } from './helpers/nvim-harness.js';

// Each tour pane says which side it shows, so old code is never read as new.
describe('pr-tour pane labels', { skip: !HAS_NVIM && 'nvim not on PATH' }, () => {
  let fx: Fixture;
  let nv: Nvim;
  let sha: string;
  before(() => {
    fx = makeFixture();
    sha = spawnSync('git', ['-C', fx.baseRoot, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  });
  after(() => fx?.cleanup());
  beforeEach(() => {
    nv = startNvim(fx.headRoot);
  });
  afterEach(() => nv?.stop());

  const load = (tour: unknown, stop = 1) => nv.api('load', `{ path = [==[${writeTour(fx.root, tour)}]==], stop = ${stop} }`);
  /** The text of each visible window's winbar in the current tab, left to right ('' = no bar). */
  const bars = () =>
    nv.lua<string[]>(`
      local out = {}
      for _, w in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if vim.api.nvim_win_get_config(w).relative == '' then
          local bar = vim.wo[w].winbar
          out[#out + 1] = bar == '' and '' or vim.api.nvim_eval_statusline(bar, { winid = w, use_winbar = true }).str
        end
      end
      return out`);

  it('labels both panes of a split stop, the before-side with its commit', () => {
    assert.equal(load(sampleTour(fx)).ok, true);
    assert.match(sha, /^[0-9a-f]{7,}$/);
    assert.deepEqual(bars(), [`BEFORE · src/modified.ts @ ${sha}`, 'AFTER · src/modified.ts']);
  });

  it('labels a renamed file with each side\'s own path', () => {
    load(sampleTour(fx), 2);
    assert.deepEqual(bars(), [`BEFORE · src/old-name.ts @ ${sha}`, 'AFTER · src/new-name.ts']);
  });

  it('labels single-pane stops and jumps by the side they show', () => {
    load(sampleTour(fx), 3);
    assert.deepEqual(bars(), ['AFTER · src/unchanged.ts']);
    load(sampleTour(fx), 4);
    assert.deepEqual(bars(), [`BEFORE · src/deleted.ts @ ${sha}`]);
    assert.equal(nv.api('jump', `{ file = 'src/modified.ts', line = 2, before = true }`).ok, true);
    assert.deepEqual(bars(), [`BEFORE · src/modified.ts @ ${sha}`]);
  });

  it('follows the buffer: a base file opened in the head pane reads BEFORE, an outside file reads nothing', () => {
    load(sampleTour(fx), 3);
    nv.lua(`vim.cmd.edit([==[${fx.baseRoot}/src/unchanged.ts]==]) return true`);
    assert.deepEqual(bars(), [`BEFORE · src/unchanged.ts @ ${sha}`]);
    nv.lua(`vim.cmd.edit([==[${fx.root}/outside.txt]==]) return true`);
    assert.deepEqual(bars(), ['']);
  });

  it('shows a literal percent sign in a file name', () => {
    cpSync(path.join(fx.headRoot, 'src/unchanged.ts'), path.join(fx.headRoot, 'src/100%done.ts'));
    const tour = sampleTour(fx);
    tour.stops = [{ title: 'Percent', file: 'src/100%done.ts', baseFile: null, view: 'head', line: 1, notes: [] }];
    assert.equal(load(tour).ok, true);
    assert.deepEqual(bars(), ['AFTER · src/100%done.ts']);
  });

  it('shows no bar in a tour without a before-side, also after a tour that had one', () => {
    load(sampleTour(fx));
    const { baseRoot: _unused, ...t } = sampleTour(fx);
    const r = load({ ...t, stops: t.stops.filter((s) => s.view === 'head') });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(bars(), ['']);
  });

  it('leaves the commit out when the before-side is not a git checkout', () => {
    const plain = path.join(fx.root, 'plain-base');
    cpSync(path.join(fx.baseRoot, 'src'), path.join(plain, 'src'), { recursive: true });
    const r = load({ ...sampleTour(fx), baseRoot: plain });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(bars(), ['BEFORE · src/modified.ts', 'AFTER · src/modified.ts']);
  });

  it('clear removes the bars and gives the reviewer\'s own winbar back', () => {
    nv.lua(`vim.o.winbar = 'MINE' return true`);
    load(sampleTour(fx), 3);
    assert.deepEqual(bars(), ['AFTER · src/unchanged.ts']);
    nv.lua(`vim.cmd('tabonly') return true`);
    assert.equal(nv.api('clear').ok, true);
    assert.deepEqual(bars(), ['MINE']);
  });
});
