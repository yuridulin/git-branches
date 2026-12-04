import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkoutBranch,
  createBranch,
  deleteBranch,
  fetchAll,
  pushBranch,
  setUpstream
} from '../git/commands';
import { loadRepoModel } from '../git/refs';
import { GitRunner } from '../git/runner';

const silentLogger = { command: () => undefined, output: () => undefined };

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
  }).trim();
}

function createFixture(): { root: string; bare: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'git-branches-test-'));
  const root = join(base, 'repo');
  const bare = join(base, 'remote.git');

  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test User');
  writeFileSync(join(root, 'a.txt'), 'one\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'Initial commit');
  git(root, 'branch', 'feature/x');
  git(root, 'tag', 'v1.0');

  execFileSync('git', ['init', '--bare', '-q', bare]);
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'push', '-q', 'origin', 'feature/x');
  git(root, 'fetch', '-q', 'origin');

  return {
    root,
    bare,
    cleanup: () => rmSync(base, { recursive: true, force: true })
  };
}

test('loadRepoModel reads head, branches, remotes and tags', async () => {
  const fixture = createFixture();
  try {
    const model = await loadRepoModel(fixture.root, new GitRunner(silentLogger));

    assert.equal(model.head.kind, 'branch');
    assert.equal(model.head.kind === 'branch' ? model.head.name : '', 'main');
    assert.ok(model.local.find((branch) => branch.name === 'main')?.current);

    const main = model.local.find((branch) => branch.name === 'main');
    assert.ok(main);
    assert.equal(main.upstream, 'origin/main');
    assert.equal(main.ahead, 0);
    assert.equal(main.behind, 0);

    assert.ok(model.local.find((branch) => branch.name === 'feature/x'));

    assert.deepEqual(model.remoteNames, ['origin']);

    const origin = model.remotes.find((group) => group.name === 'origin');
    assert.ok(origin);
    assert.ok(origin.branches.some((branch) => branch.name === 'main'));
    assert.ok(origin.branches.some((branch) => branch.name === 'feature/x'));

    assert.deepEqual(model.tags.map((tag) => tag.name), ['v1.0']);
  } finally {
    fixture.cleanup();
  }
});

test('checkout, create, upstream, push and delete update the repository', async () => {
  const fixture = createFixture();
  const runner = new GitRunner(silentLogger);
  try {
    const initial = await loadRepoModel(fixture.root, runner);
    const feature = initial.local.find((branch) => branch.name === 'feature/x');
    assert.ok(feature);

    await checkoutBranch(runner, fixture.root, feature);
    let model = await loadRepoModel(fixture.root, runner);
    assert.equal(model.head.kind === 'branch' ? model.head.name : '', 'feature/x');

    await createBranch(runner, fixture.root, 'feature/from-tag', 'v1.0');
    model = await loadRepoModel(fixture.root, runner);
    assert.ok(model.local.some((branch) => branch.name === 'feature/from-tag'));
    assert.equal(model.head.kind === 'branch' ? model.head.name : '', 'feature/from-tag');

    await setUpstream(runner, fixture.root, 'feature/from-tag', 'origin/feature/x');
    model = await loadRepoModel(fixture.root, runner);
    assert.equal(model.local.find((branch) => branch.name === 'feature/from-tag')?.upstream, 'origin/feature/x');

    await pushBranch(runner, fixture.root, 'feature/from-tag', 'origin', 'feature/from-tag', true);
    model = await loadRepoModel(fixture.root, runner);
    assert.equal(model.local.find((branch) => branch.name === 'feature/from-tag')?.upstream, 'origin/feature/from-tag');

    await fetchAll(runner, fixture.root, true);
    const target = model.local.find((branch) => branch.name === 'feature/x');
    assert.ok(target);
    await checkoutBranch(runner, fixture.root, target);
    await deleteBranch(runner, fixture.root, 'feature/from-tag', false);
    model = await loadRepoModel(fixture.root, runner);
    assert.equal(model.local.some((branch) => branch.name === 'feature/from-tag'), false);
  } finally {
    fixture.cleanup();
  }
});
