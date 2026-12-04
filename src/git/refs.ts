import * as path from 'node:path';
import { FOR_EACH_REF_FORMAT, ParsedRef, parseForEachRef } from './parse';
import { GitRunner } from './runner';

export interface BranchInfo {
  name: string;
  refName: string;
  upstream: string;
  ahead: number;
  behind: number;
  gone: boolean;
  hash: string;
  subject: string;
  current: boolean;
  remote?: string;
}

export interface RemoteGroup {
  name: string;
  branches: BranchInfo[];
}

export interface TagInfo {
  name: string;
  refName: string;
  hash: string;
  subject: string;
}

export type HeadInfo =
  | { kind: 'branch'; name: string; hash: string; subject: string }
  | { kind: 'detached'; hash: string; subject: string }
  | { kind: 'unborn'; name?: string };

export interface RepoModel {
  root: string;
  name: string;
  head: HeadInfo;
  local: BranchInfo[];
  remotes: RemoteGroup[];
  remoteNames: string[];
  tags: TagInfo[];
  error?: string;
}

export interface LoadRepoOptions {
  showTags?: boolean;
}

export async function loadRepoModel(
  root: string,
  runner: GitRunner,
  options: LoadRepoOptions = {}
): Promise<RepoModel> {
  const [remotesResult, refsResult, head] = await Promise.all([
    runner.run(root, ['remote']),
    runner.run(root, ['for-each-ref', `--format=${FOR_EACH_REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']),
    loadHead(root, runner)
  ]);

  const remotes = splitLines(remotesResult.stdout);
  const parsed = parseForEachRef(refsResult.stdout);

  const local = parsed
    .filter((ref) => ref.kind === 'local')
    .map(toLocalBranch)
    .sort(compareBranches);

  const remoteGroups = buildRemoteGroups(parsed, remotes);
  const tags = options.showTags === false
    ? []
    : parsed
        .filter((ref) => ref.kind === 'tag')
        .map((ref) => ({
          name: ref.shortName,
          refName: ref.refName,
          hash: ref.hash,
          subject: ref.subject
        }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  return {
    root,
    name: path.basename(root),
    head,
    local,
    remotes: remoteGroups,
    remoteNames: remotes,
    tags
  };
}

export async function loadHead(root: string, runner: GitRunner): Promise<HeadInfo> {
  const symbolic = await runner.tryRun(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const branchName = symbolic.ok ? symbolic.stdout.trim() : '';

  const log = await runner.tryRun(root, ['log', '-1', '--format=%h%x00%s']);
  if (!log.ok) {
    return branchName ? { kind: 'unborn', name: branchName } : { kind: 'unborn' };
  }

  const [hash, ...subjectParts] = log.stdout.replace(/\r?\n$/, '').split('\0');
  const subject = subjectParts.join('\0');

  if (branchName) {
    return { kind: 'branch', name: branchName, hash, subject };
  }
  return { kind: 'detached', hash, subject };
}

export function branchGitRef(branch: BranchInfo): string {
  return branch.remote ? `${branch.remote}/${branch.name}` : branch.name;
}

function toLocalBranch(ref: ParsedRef): BranchInfo {
  return {
    name: ref.shortName,
    refName: ref.refName,
    upstream: ref.upstream,
    ahead: ref.ahead,
    behind: ref.behind,
    gone: ref.gone,
    hash: ref.hash,
    subject: ref.subject,
    current: ref.head
  };
}

function buildRemoteGroups(parsed: ParsedRef[], remotes: string[]): RemoteGroup[] {
  const groups = new Map<string, BranchInfo[]>();
  const sortedRemotes = [...remotes].sort((a, b) => b.length - a.length);

  for (const ref of parsed) {
    if (ref.kind !== 'remote') {
      continue;
    }

    let remote = sortedRemotes.find((candidate) => ref.shortName.startsWith(candidate + '/'));
    if (!remote) {
      const slash = ref.shortName.indexOf('/');
      remote = slash > 0 ? ref.shortName.slice(0, slash) : ref.shortName;
    }

    const branchName = ref.shortName.slice(remote.length + 1);
    if (!branchName || branchName === 'HEAD') {
      continue;
    }

    const branch: BranchInfo = {
      name: branchName,
      refName: ref.refName,
      upstream: '',
      ahead: 0,
      behind: 0,
      gone: false,
      hash: ref.hash,
      subject: ref.subject,
      current: false,
      remote
    };

    const existing = groups.get(remote);
    if (existing) {
      existing.push(branch);
    } else {
      groups.set(remote, [branch]);
    }
  }

  return [...groups.entries()]
    .map(([name, branches]) => ({
      name,
      branches: branches.sort(compareBranches)
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

function compareBranches(a: BranchInfo, b: BranchInfo): number {
  if (a.current !== b.current) {
    return a.current ? -1 : 1;
  }
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
