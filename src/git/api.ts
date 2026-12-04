import type { Event, Uri } from 'vscode';

export interface GitExtensionExports {
  getAPI(version: 1): GitAPI;
}

export interface GitAPI {
  readonly repositories: GitRepository[];
  readonly onDidOpenRepository: Event<GitRepository>;
  readonly onDidCloseRepository: Event<GitRepository>;
  readonly onDidChangeState: Event<GitAPIState>;
}

export interface GitAPIState {
  readonly enabled: boolean;
}

export interface GitRepository {
  readonly rootUri: Uri;
  readonly state: GitRepositoryState;
}

export interface GitRepositoryState {
  readonly HEAD: GitHead | undefined;
  readonly refs: GitRef[];
  readonly onDidChange: Event<void>;
}

export interface GitHead {
  readonly name?: string;
  readonly commit?: string;
  readonly ahead?: number;
  readonly behind?: number;
  readonly upstream?: {
    readonly name: string;
    readonly remote: string;
  };
}

export interface GitRef {
  readonly name: string;
  readonly commit?: string;
}
