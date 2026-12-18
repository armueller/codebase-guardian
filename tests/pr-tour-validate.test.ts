import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { HAS_NVIM, startNvim, makeFixture, sampleTour, writeTour, type Nvim, type Fixture } from './helpers/nvim-harness.js';

describe('pr-tour tour validation', { skip: !HAS_NVIM && 'nvim not on PATH' }, () => {
  let fx: Fixture;
  let nv: Nvim;
  before(() => {
    fx = makeFixture();
    nv = startNvim(fx.headRoot);
  });
  after(() => {
    nv?.stop();
    fx?.cleanup();
  });

  const validateFile = (p: string) =>
    nv.lua<{ ok: boolean; err?: string; dropped: string[]; warnings: string[]; stops?: any[] }>(`
      local T = require('pr-tour.tour')
      local raw, read_err = T.read([==[${p}]==])
      if not raw then return { ok = false, err = read_err, dropped = {}, warnings = {} } end
      local t, err, dropped, warnings = T.validate(raw)
      return { ok = t ~= nil, err = err, dropped = dropped, warnings = warnings, stops = t and t.stops or nil }`);
  const validate = (tour: unknown) => validateFile(writeTour(fx.root, tour));

  it('accepts a tour covering every view', () => {
    const r = validate(sampleTour(fx));
    assert.equal(r.ok, true, r.err);
    assert.deepEqual(r.dropped, []);
    assert.equal(r.stops!.length, 5);
  });

  it('defaults baseFile to file and resolves both sides', () => {
    const s = validate(sampleTour(fx)).stops![0];
    assert.equal(s.paths.base, `${fx.baseRoot}/src/modified.ts`);
    assert.equal(s.paths.head, `${fx.headRoot}/src/modified.ts`);
    assert.equal(s.focus, 'head');
    assert.equal(s.endLine, 7);
  });

  it('uses baseFile for renames and focuses the base side for deleted files', () => {
    const stops = validate(sampleTour(fx)).stops!;
    assert.equal(stops[1].paths.base, `${fx.baseRoot}/src/old-name.ts`);
    assert.equal(stops[3].focus, 'base');
    assert.equal(stops[3].paths.head, undefined);
  });

  it('drops bad notes with reasons but keeps the stop', () => {
    const t = sampleTour(fx);
    t.stops[0].notes = [
      { side: 'head', line: 300, kind: 'explain', text: 'past EOF' },
      { side: 'head', line: 2, kind: 'finding', text: 'no severity' },
      { side: 'head', line: 2, kind: 'explain', text: '' },
      { side: 'base', line: 2, kind: 'shout', text: 'bad kind' },
      { side: 'head', line: 2, kind: 'explain', text: 'good' },
    ];
    t.stops[2].notes = [{ side: 'base', line: 1, kind: 'explain', text: 'head-only view' }];
    const r = validate(t);
    assert.equal(r.ok, true);
    assert.equal(r.stops![0].notes.length, 1);
    assert.deepEqual(r.dropped, [
      'stop 1 note 1 dropped: line 300 is outside the head file (22 lines)',
      'stop 1 note 2 dropped: finding needs severity low|med|high',
      'stop 1 note 3 dropped: text is required',
      'stop 1 note 4 dropped: unknown kind: shout',
      "stop 3 note 1 dropped: side 'base' is not shown by view 'head'",
    ]);
  });

  it('drops a stop whose file is missing, and an added file shown as split', () => {
    const t = sampleTour(fx);
    t.stops.push({ title: 'ghost', file: 'src/nope.ts', view: 'head', line: 1, notes: [] });
    t.stops.push({ title: 'added split', file: 'src/added.ts', baseFile: null, view: 'split', line: 1, notes: [] });
    const r = validate(t);
    assert.equal(r.stops!.length, 5);
    assert.deepEqual(r.dropped, [
      `stop 6 dropped: head file not found: ${fx.headRoot}/src/nope.ts`,
      "stop 7 dropped: view 'split' needs a base file (use view 'head' for added files)",
    ]);
  });

  it('drops a stop whose line is outside its focus file', () => {
    const t = sampleTour(fx);
    t.stops.push({ title: 'far', file: 'src/unchanged.ts', view: 'head', line: 99, notes: [] });
    assert.deepEqual(validate(t).dropped, ['stop 6 dropped: line 99 is outside the head file (12 lines)']);
  });

  it('keeps a stop with a bad endLine and reports the correction as a warning, not a drop', () => {
    const t = sampleTour(fx);
    t.stops[0].endLine = 2;
    t.stops[2].endLine = 50;
    const r = validate(t);
    assert.equal(r.stops![0].endLine, 6);
    assert.equal(r.stops![2].endLine, 12);
    assert.deepEqual(r.warnings, [
      'stop 1: endLine 2 is invalid; using line 6',
      'stop 3: endLine 50 is past the end; using 12',
    ]);
    assert.deepEqual(r.dropped, []);
  });

  it('reports an adjustment and a removal in separate lists', () => {
    const t = sampleTour(fx);
    t.stops[2].endLine = 50;
    t.stops[2].notes.push({ side: 'head', line: 99, kind: 'explain', text: 'past the end' });
    const r = validate(t);
    assert.deepEqual(r.warnings, ['stop 3: endLine 50 is past the end; using 12']);
    assert.deepEqual(r.dropped, ['stop 3 note 2 dropped: line 99 is outside the head file (12 lines)']);
  });

  it('has an empty warnings list when nothing was adjusted', () => {
    assert.deepEqual(validate(sampleTour(fx)).warnings, []);
  });

  describe('match anchors', () => {
    /** One head-view stop over src/long.ts (lines `const l1 = 1;` .. `const l70 = 70;`). */
    const longStop = (stop: object, notes: object[] = []) => ({
      ...sampleTour(fx),
      stops: [{ title: 'long', file: 'src/long.ts', view: 'head', line: 20, notes, ...stop }],
    });
    const note = (line: number, match: unknown, side = 'head') => ({ side, line, kind: 'explain', text: 'n', match });

    it('reports nothing when the line contains the match', () => {
      const r = validate(longStop({ match: 'l20 = 20' }, [note(30, 'const l30 ')]));
      assert.deepEqual([r.warnings, r.dropped], [[], []]);
      assert.deepEqual([r.stops![0].line, r.stops![0].notes[0].line], [20, 30]);
    });

    it('moves a note to the nearest matching line, below or above, with a warning', () => {
      const r = validate(longStop({}, [note(30, 'l33 = 33'), note(30, 'l27 = 27')]));
      assert.deepEqual(r.stops![0].notes.map((n: any) => n.line), [33, 27]);
      assert.deepEqual(r.warnings, [
        'stop 1 note 1: line 30 does not contain "l33 = 33"; moved to 33',
        'stop 1 note 2: line 30 does not contain "l27 = 27"; moved to 27',
      ]);
      assert.deepEqual(r.dropped, []);
    });

    it('moves a stop and its endLine together', () => {
      const r = validate(longStop({ line: 20, endLine: 24, match: 'l23 = 23' }));
      assert.deepEqual([r.stops![0].line, r.stops![0].endLine], [23, 27]);
      assert.deepEqual(r.warnings, ['stop 1: line 20 does not contain "l23 = 23"; moved to 23']);
    });

    it('clamps a moved endLine that runs past the end of the file', () => {
      const r = validate(longStop({ line: 60, endLine: 68, match: 'l65 = 65' }));
      assert.deepEqual([r.stops![0].line, r.stops![0].endLine], [65, 70]);
      assert.deepEqual(r.warnings, [
        'stop 1: line 60 does not contain "l65 = 65"; moved to 65',
        'stop 1: endLine 73 is past the end; using 70',
      ]);
    });

    it('picks the earlier line when two matches are equally near', () => {
      // "2;" ends lines 2, 12, 22, ...: from 17, lines 12 and 22 are both 5 away.
      const r = validate(longStop({}, [note(17, '2;')]));
      assert.equal(r.stops![0].notes[0].line, 12);
    });

    it('reaches exactly 10 lines and no further', () => {
      const r = validate(longStop({}, [note(30, 'l40 = 40'), note(30, 'l41 = 41'), note(30, 'not in the file')]));
      assert.deepEqual(r.stops![0].notes.map((n: any) => n.line), [40]);
      assert.deepEqual(r.dropped, [
        'stop 1 note 2 dropped: no line within 10 of 30 contains "l41 = 41"',
        'stop 1 note 3 dropped: no line within 10 of 30 contains "not in the file"',
      ]);
    });

    it('drops a stop whose match is nowhere near, and keeps the other stops', () => {
      const t = sampleTour(fx);
      t.stops[2].match = 'nowhere';
      const r = validate(t);
      assert.equal(r.stops!.length, 4);
      assert.deepEqual(r.dropped, ['stop 3 dropped: no line within 10 of 3 contains "nowhere"']);
    });

    it('checks a note against its own side, and a base-view stop against the base file', () => {
      // Head line 6 of modified.ts is `const inserted = true;`; base line 6 is `const m6 = 6;`.
      const t = sampleTour(fx);
      t.stops = [
        { title: 'split', file: 'src/modified.ts', view: 'split', line: 6, match: 'inserted',
          notes: [note(6, 'm6 = 6', 'base'), note(6, 'inserted', 'head'), note(4, 'm6 = 6', 'base')] },
        { title: 'base', file: 'src/modified.ts', view: 'base', line: 4, match: 'm6 = 6', notes: [] },
      ];
      const r = validate(t);
      assert.deepEqual(r.stops![0].notes.map((n: any) => [n.side, n.line]), [['base', 6], ['head', 6], ['base', 6]]);
      assert.equal(r.stops![1].line, 6);
      assert.deepEqual(r.warnings, [
        'stop 1 note 3: line 4 does not contain "m6 = 6"; moved to 6',
        'stop 2: line 4 does not contain "m6 = 6"; moved to 6',
      ]);
    });

    it('treats the match as plain text, not a pattern', () => {
      const r = validate(longStop({}, [note(30, 'l.. = 3.'), note(30, '%d+')]));
      assert.equal(r.stops![0].notes.length, 0);
      assert.equal(r.dropped.length, 2);
    });

    it('ignores a match that is not a non-empty string, with a warning', () => {
      const r = validate(longStop({ match: 7 }, [note(30, ''), note(31, { a: 1 }), note(32, null)]));
      assert.deepEqual(r.stops![0].notes.map((n: any) => n.line), [30, 31, 32]);
      assert.deepEqual(r.warnings, [
        'stop 1: match must be a non-empty string; ignored',
        'stop 1 note 1: match must be a non-empty string; ignored',
        'stop 1 note 2: match must be a non-empty string; ignored',
      ]);
      assert.deepEqual(r.dropped, []);
    });

    it('does not rescue a line that is outside the file', () => {
      const r = validate(longStop({}, [note(75, 'l70 = 70')]));
      assert.deepEqual(r.dropped, ['stop 1 note 1 dropped: line 75 is outside the head file (70 lines)']);
    });
  });

  it('fails on an unsupported version', () => {
    const r = validate({ ...sampleTour(fx), version: 2 });
    assert.equal(r.ok, false);
    assert.equal(r.err, 'unsupported tour version: 2');
  });

  it('fails when every stop is dropped', () => {
    const r = validate({ ...sampleTour(fx), stops: [{ view: 'nope', line: 1 }] });
    assert.equal(r.ok, false);
    assert.equal(r.err, 'every stop was dropped');
    assert.deepEqual(r.dropped, ['stop 1 dropped: unknown view: nope']);
    assert.deepEqual(r.warnings, []);
  });

  it('fails on invalid JSON', () => {
    const p = path.join(fx.root, 'broken.json');
    writeFileSync(p, '{nope');
    const r = validateFile(p);
    assert.equal(r.ok, false);
    assert.match(r.err!, /^tour file is not valid JSON/);
  });
});
