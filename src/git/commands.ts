import { GitError, GitRunner, GitResult } from './runner';
import { BranchInfo, branchGitRef } from './refs';

const NETWORK_TIMEOUT_MS = 10 * 60 * 1000;

export class MergeConflictError extends Error {
  constructor(readonly result: GitResult) {
    super('Слияние остановлено из-за конфликтов');
    this.name = 'MergeConflictError';
  }
}

export function checkoutBranch(
  runner: GitRunner,
  root: string,
  branch: BranchInfo,
  signal?: AbortSignal
): Promise<GitResult> {
  const args = branch.remote
    ? ['checkout', '--track', branchGitRef(branch)]
    : ['checkout', branch.name];
  return runner.run(root, args, { signal });
}

export function createBranch(
  runner: GitRunner,
  root: string,
  name: string,
  startPoint?: string,
  signal?: AbortSignal
): Promise<GitResult> {
  const args = ['checkout', '-b', name];
  if (startPoint) {
    args.push(startPoint);
  }
  return runner.run(root, args, { signal });
}

export function renameBranch(
  runner: GitRunner,
  root: string,
  oldName: string,
  newName: string,
  signal?: AbortSignal
): Promise<GitResult> {
  return runner.run(root, ['branch', '-m', oldName, newName], { signal });
}

export function deleteBranch(
  runner: GitRunner,
  root: string,
  name: string,
  force: boolean,
  signal?: AbortSignal
): Promise<GitResult> {
  return runner.run(root, ['branch', force ? '-D' : '-d', name], { signal });
}

export async function mergeBranch(
  runner: GitRunner,
  root: string,
  sourceRef: string,
  ffOnly: boolean,
  signal?: AbortSignal
): Promise<GitResult> {
  const args = ['merge', '--no-edit'];
  if (ffOnly) {
    args.push('--ff-only');
  }
  args.push(sourceRef);

  try {
    return await runner.run(root, args, { signal });
  } catch (error) {
    if (error instanceof GitError && isMergeConflict(error)) {
      throw new MergeConflictError({
        stdout: error.stdout,
        stderr: error.stderr,
        exitCode: error.exitCode ?? 1
      });
    }
    throw error;
  }
}

export function fetchRemote(
  runner: GitRunner,
  root: string,
  remote: string,
  prune: boolean,
  signal?: AbortSignal
): Promise<GitResult> {
  const args = ['fetch'];
  if (prune) {
    args.push('--prune');
  }
  args.push(remote);
  return runner.run(root, args, { signal, timeoutMs: NETWORK_TIMEOUT_MS });
}

export function fetchAll(
  runner: GitRunner,
  root: string,
  prune: boolean,
  signal?: AbortSignal
): Promise<GitResult> {
  const args = ['fetch', '--all'];
  if (prune) {
    args.push('--prune');
  }
  return runner.run(root, args, { signal, timeoutMs: NETWORK_TIMEOUT_MS });
}

export function pushBranch(
  runner: GitRunner,
  root: string,
  localName: string,
  remote: string,
  remoteBranch: string,
  setUpstream: boolean,
  signal?: AbortSignal
): Promise<GitResult> {
  const args = ['push'];
  if (setUpstream) {
    args.push('--set-upstream');
  }
  args.push(remote, `${localName}:${remoteBranch}`);
  return runner.run(root, args, { signal, timeoutMs: NETWORK_TIMEOUT_MS });
}

export function setUpstream(
  runner: GitRunner,
  root: string,
  localName: string,
  upstream: string,
  signal?: AbortSignal
): Promise<GitResult> {
  return runner.run(root, ['branch', '--set-upstream-to', upstream, localName], { signal });
}

export function unsetUpstream(
  runner: GitRunner,
  root: string,
  localName: string,
  signal?: AbortSignal
): Promise<GitResult> {
  return runner.run(root, ['branch', '--unset-upstream', localName], { signal });
}

export function isValidBranchName(
  runner: GitRunner,
  root: string,
  name: string
): Promise<boolean> {
  return runner
    .tryRun(root, ['check-ref-format', '--branch', name])
    .then((result) => result.ok);
}

function isMergeConflict(error: GitError): boolean {
  const text = `${error.stdout}\n${error.stderr}`;
  return /CONFLICT|Automatic merge failed|fix conflicts/i.test(text);
}
