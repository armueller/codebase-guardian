import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cli, git, makeFixture, type Fixture } from './helpers/nvim-harness.js';

// `pr-tour worktree add|remove`: the before-side checkout of a tour, made and
// removed with one command each. Needs git, not Neovim.
describe('pr-tour worktree', () => {
  let fx: Fixture;
  let baseSha: string;
  let headSha: string;
  /** Run `pr-tour worktree ...` from a directory. */
  const wt = (cwd: string, ...args: string[]) => cli(['worktree', ...args], {}, { cwd });

  before(() => {
    fx = makeFixture();
    baseSha = git(fx.baseRoot, 'rev-parse', 'HEAD');
    headSha = git(fx.headRoot, 'rev-parse', 'HEAD');
    // Dependency folders in the main checkout, none of them tracked by git.
    for (const dir of ['node_modules/dep', 'node_modules/dep/node_modules/inner', 'src/node_modules/local', 'packages/app/node_modules/x', '.venv/bin']) {
      mkdirSync(path.join(fx.repo, dir), { recursive: true });
    }
    writeFileSync(path.join(fx.repo, 'node_modules/dep/index.js'), 'module.exports = 1;\n');
  });
  after(() => fx?.cleanup());
  afterEach(() => {
    // Best effort: whatever a test left next to the main checkout goes, however it got there.
    for (const entry of readdirSync(fx.root).filter((e) => e.startsWith('repo-'))) {
      rmSync(path.join(fx.root, entry), { recursive: true, force: true });
    }
    git(fx.repo, 'worktree', 'prune');
  });

  it('add checks the commit out next to the main checkout, as <repo>-<name>', () => {
    const r = wt(fx.repo, 'add', 'step-base', baseSha);
    assert.equal(r.status, 0, r.stdout);
    const expected = path.join(fx.root, 'repo-step-base');
    assert.deepEqual(r.json, { ok: true, path: expected, sha: baseSha, reused: false, links: [] });
    assert.equal(git(expected, 'rev-parse', 'HEAD'), baseSha);
    assert.equal(git(expected, 'status', '--porcelain'), '');
  });

  it('add run from inside another worktree still places it next to the main checkout', () => {
    const r = wt(path.join(fx.headRoot, 'src'), 'add', 'pr-7-base', baseSha.slice(0, 10));
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.json.path, path.join(fx.root, 'repo-pr-7-base'));
    assert.equal(r.json.sha, baseSha);
  });

  it('add reuses a worktree already on that commit and refuses one on another commit', () => {
    wt(fx.repo, 'add', 'step-base', baseSha);
    const again = wt(fx.repo, 'add', 'step-base', baseSha);
    assert.equal(again.status, 0, again.stdout);
    assert.equal(again.json.reused, true);
    const other = wt(fx.repo, 'add', 'step-base', headSha);
    assert.equal(other.status, 1);
    assert.equal(
      other.json.error,
      `${path.join(fx.root, 'repo-step-base')} is on ${baseSha.slice(0, 7)}, not ${headSha.slice(0, 7)}; ask before removing it (pr-tour worktree remove step-base)`,
    );
    assert.equal(git(path.join(fx.root, 'repo-step-base'), 'rev-parse', 'HEAD'), baseSha);
  });

  it('add refuses a path that exists but is not a worktree of this repository', () => {
    mkdirSync(path.join(fx.root, 'repo-taken'));
    const r = wt(fx.repo, 'add', 'taken', baseSha);
    assert.equal(r.status, 1);
    assert.match(r.json.error, /repo-taken exists and is not a worktree of this repository/);
  });

  it('--link-deps links each dependency folder whose parent exists in the worktree', () => {
    const r = wt(fx.repo, 'add', 'step-base', baseSha, '--link-deps');
    assert.equal(r.status, 0, r.stdout);
    // packages/app is not in the commit, so its node_modules has nowhere to go;
    // the node_modules nested inside node_modules comes along with its parent.
    assert.deepEqual(r.json.links, ['.venv', 'node_modules', 'src/node_modules']);
    const w = r.json.path;
    for (const rel of r.json.links) assert.equal(lstatSync(path.join(w, rel)).isSymbolicLink(), true, rel);
    assert.equal(existsSync(path.join(w, 'node_modules/dep/index.js')), true);
    assert.equal(existsSync(path.join(w, 'packages')), false);
  });

  it('--link-deps on a reused worktree adds the links, once', () => {
    wt(fx.repo, 'add', 'step-base', baseSha);
    const first = wt(fx.repo, 'add', 'step-base', baseSha, '--link-deps');
    const second = wt(fx.repo, 'add', 'step-base', baseSha, '--link-deps');
    assert.deepEqual(first.json.links, ['.venv', 'node_modules', 'src/node_modules']);
    assert.deepEqual(second.json.links, first.json.links);
  });

  it('remove unlinks what add linked, removes the worktree, and leaves the main checkout whole', () => {
    const added = wt(fx.repo, 'add', 'step-base', baseSha, '--link-deps');
    const r = wt(fx.repo, 'remove', 'step-base');
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.json, { ok: true, removed: true, path: added.json.path, unlinked: ['.venv', 'node_modules', 'src/node_modules'] });
    assert.equal(existsSync(added.json.path), false);
    assert.equal(existsSync(path.join(fx.repo, 'node_modules/dep/index.js')), true);
    assert.equal(existsSync(path.join(fx.repo, 'src/node_modules/local')), true);
    assert.equal(existsSync(path.join(fx.repo, '.venv/bin')), true);
    assert.doesNotMatch(git(fx.repo, 'worktree', 'list'), /repo-step-base/);
  });

  it('remove refuses a worktree with changes and lists them', () => {
    const added = wt(fx.repo, 'add', 'step-base', baseSha, '--link-deps');
    const w = added.json.path;
    writeFileSync(path.join(w, 'src/unchanged.ts'), 'edited\n');
    writeFileSync(path.join(w, 'notes.txt'), 'new\n');
    const r = wt(fx.repo, 'remove', 'step-base');
    assert.equal(r.status, 1);
    assert.equal(r.json.error, `git would not remove ${w}: it has changes. Show them and ask; never force`);
    assert.deepEqual(r.json.status, [' M src/unchanged.ts', '?? notes.txt']);
    assert.equal(existsSync(path.join(w, 'notes.txt')), true);
    assert.equal(existsSync(path.join(fx.repo, 'node_modules/dep/index.js')), true);
  });

  it('remove never deletes a real folder that replaced a link', () => {
    const added = wt(fx.repo, 'add', 'step-base', baseSha, '--link-deps');
    const w = added.json.path;
    unlinkSync(path.join(w, 'src/node_modules'));
    mkdirSync(path.join(w, 'src/node_modules/real'), { recursive: true });
    writeFileSync(path.join(w, 'src/node_modules/real/keep.js'), '1\n');
    const r = wt(fx.repo, 'remove', 'step-base');
    assert.equal(r.status, 1);
    assert.deepEqual(r.json.unlinked, ['.venv', 'node_modules']);
    assert.equal(existsSync(path.join(w, 'src/node_modules/real/keep.js')), true);
  });

  it('remove of a name with no worktree succeeds and says nothing was removed', () => {
    const r = wt(fx.repo, 'remove', 'never-made');
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.json, { ok: true, removed: false, path: path.join(fx.root, 'repo-never-made') });
  });

  it('rejects bad names, commits and usage', () => {
    const nameError = /^worktree name may contain only letters, digits, '\.', '_' and '-', and must not start with '\.'/;
    for (const name of ['a/b', '..', '.hidden', 'has space']) {
      assert.match(wt(fx.repo, 'add', name, baseSha).json.error, nameError, name);
      assert.match(wt(fx.repo, 'remove', name).json.error, nameError, name);
    }
    assert.equal(wt(fx.repo, 'add', 'x', 'nope').json.error, 'not a commit in this repository: nope');
    const usage = /^usage: pr-tour worktree add <name> <sha> \[--link-deps\] \| remove <name>/;
    assert.match(wt(fx.repo).json.error, usage);
    assert.match(wt(fx.repo, 'add', 'x').json.error, usage);
    assert.match(wt(fx.repo, 'add', 'x', baseSha, '--frob').json.error, usage);
    assert.match(wt(fx.repo, 'remove').json.error, usage);
    assert.match(wt(fx.repo, 'prune', 'x').json.error, usage);
    assert.deepEqual(readdirSync(fx.root).filter((e) => e.startsWith('repo-')), []);
  });

  it('says so when run outside a git repository', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'prt-out-'));
    try {
      const r = wt(outside, 'add', 'x', baseSha);
      assert.equal(r.status, 1);
      assert.match(r.json.error, /^not inside a git repository: /);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
