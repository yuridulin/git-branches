import assert from 'node:assert/strict';
import test from 'node:test';
import { parseForEachRef, parseNameStatusZ, parseTrack } from '../git/parse';

test('parseTrack parses ahead/behind/gone', () => {
  assert.deepEqual(parseTrack('[ahead 2, behind 1]'), { ahead: 2, behind: 1, gone: false });
  assert.deepEqual(parseTrack('[ahead 12]'), { ahead: 12, behind: 0, gone: false });
  assert.deepEqual(parseTrack('[behind 4]'), { ahead: 0, behind: 4, gone: false });
  assert.deepEqual(parseTrack('[gone]'), { ahead: 0, behind: 0, gone: true });
  assert.deepEqual(parseTrack(''), { ahead: 0, behind: 0, gone: false });
});

test('parseForEachRef parses local, remote and tag refs', () => {
  const raw = [
    ' \0refs/heads/main\0main\0origin/main\0[ahead 2, behind 1]\0aaa1111\0Initial commit\0',
    '*\0refs/heads/feature/x\0feature/x\0\0\0bbb2222\0Feature work\0',
    ' \0refs/remotes/origin/HEAD\0origin/HEAD\0\0\0aaa1111\0Initial commit\0',
    ' \0refs/remotes/origin/main\0origin/main\0\0\0aaa1111\0Initial commit\0',
    ' \0refs/tags/v1.0\0v1.0\0\0\0aaa1111\0Release\0'
  ].join('\n');

  const refs = parseForEachRef(raw);
  assert.equal(refs.length, 4);

  const main = refs.find((ref) => ref.shortName === 'main');
  assert.ok(main);
  assert.equal(main.kind, 'local');
  assert.equal(main.head, false);
  assert.equal(main.upstream, 'origin/main');
  assert.equal(main.ahead, 2);
  assert.equal(main.behind, 1);
  assert.equal(main.hash, 'aaa1111');

  const feature = refs.find((ref) => ref.shortName === 'feature/x');
  assert.ok(feature);
  assert.equal(feature.head, true);
  assert.equal(feature.upstream, '');

  assert.equal(refs.some((ref) => ref.shortName === 'origin/HEAD'), false);
  const tag = refs.find((ref) => ref.kind === 'tag');
  assert.ok(tag);
  assert.equal(tag.shortName, 'v1.0');
});

test('parseForEachRef handles gone upstream', () => {
  const raw = ' \0refs/heads/old\0old\0origin/old\0[gone]\0ccc3333\0Old\0';
  const [branch] = parseForEachRef(raw);
  assert.equal(branch.gone, true);
  assert.equal(branch.upstream, 'origin/old');
});

test('parseNameStatusZ parses additions, renames and deletions', () => {
  const raw = 'M\0src/a.ts\0A\0new.ts\0R100\0old.ts\0new.ts\0D\0gone.ts\0';
  assert.deepEqual(parseNameStatusZ(raw), [
    { status: 'M', path: 'src/a.ts' },
    { status: 'A', path: 'new.ts' },
    { status: 'R', path: 'new.ts', oldPath: 'old.ts' },
    { status: 'D', path: 'gone.ts' }
  ]);
});
