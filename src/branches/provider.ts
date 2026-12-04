import * as vscode from 'vscode';
import { GitRunner } from '../git/runner';
import { loadRepoModel, RepoModel } from '../git/refs';
import { Log } from '../log';
import {
  BranchTreeNode,
  HeadGroupNode,
  HeadNode,
  LocalBranchNode,
  LocalGroupNode,
  MessageNode,
  RemoteBranchNode,
  RemoteGroupNode,
  RepoNode,
  TagsGroupNode,
  TagNode
} from './nodes';

export interface RepoRef {
  root: string;
  name: string;
}

export class BranchesProvider implements vscode.TreeDataProvider<BranchTreeNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<BranchTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  private readonly models = new Map<string, RepoModel>();
  private repoOrder: RepoRef[] = [];
  private initialized = false;
  private loading: Promise<void> | undefined;
  private globalError: string | undefined;
  private generation = 0;

  constructor(
    private readonly runner: GitRunner,
    private readonly getRepos: () => Promise<RepoRef[]>,
    private readonly log: Log
  ) {}

  async refresh(): Promise<void> {
    const generation = ++this.generation;

    try {
      const repos = await this.getRepos();
      const showTags = vscode.workspace.getConfiguration('gitBranches').get<boolean>('showTags', true);
      const results = await Promise.all(
        repos.map(async (repo) => {
          try {
            const model = await loadRepoModel(repo.root, this.runner, { showTags });
            model.name = repo.name || model.name;
            return { repo, model };
          } catch (error) {
            return { repo, error };
          }
        })
      );

      if (generation !== this.generation) {
        return;
      }

      this.repoOrder = repos;
      this.models.clear();

      for (const result of results) {
        if ('model' in result && result.model) {
          this.models.set(result.repo.root, result.model);
        } else {
          this.log.error(`Не удалось прочитать ветки ${result.repo.root}`, result.error);
          this.models.set(result.repo.root, errorModel(result.repo, errorText(result.error)));
        }
      }

      this.globalError = undefined;
    } catch (error) {
      if (generation !== this.generation) {
        return;
      }
      this.log.error('Обновление списка веток', error);
      this.globalError = errorText(error);
      this.models.clear();
      this.repoOrder = [];
    } finally {
      if (generation === this.generation) {
        this.initialized = true;
        this.changeEmitter.fire();
      }
    }
  }

  async getChildren(element?: BranchTreeNode): Promise<BranchTreeNode[]> {
    if (!element) {
      await this.ensureLoaded();
      return this.buildRoot();
    }

    if (element instanceof RepoNode) {
      return this.repoChildren(element.model);
    }
    if (element instanceof HeadGroupNode) {
      return [new HeadNode(element.model)];
    }
    if (element instanceof LocalGroupNode) {
      return element.model.local.map((branch) => new LocalBranchNode(element.model, branch));
    }
    if (element instanceof RemoteGroupNode) {
      const group = element.model.remotes.find((item) => item.name === element.group.name);
      return (group?.branches ?? []).map((branch) => new RemoteBranchNode(element.model, branch));
    }
    if (element instanceof TagsGroupNode) {
      return element.model.tags.map((tag) => new TagNode(element.model, tag));
    }
    return [];
  }

  getTreeItem(element: BranchTreeNode): vscode.TreeItem {
    return element;
  }

  async getModels(): Promise<RepoModel[]> {
    await this.ensureLoaded();
    return this.repoOrder
      .map((repo) => this.models.get(repo.root))
      .filter((model): model is RepoModel => Boolean(model) && !model?.error);
  }

  getModel(root: string): RepoModel | undefined {
    return this.models.get(root);
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }

  private async ensureLoaded(): Promise<void> {
    if (!this.initialized) {
      this.loading ??= this.refresh().finally(() => {
        this.loading = undefined;
      });
      await this.loading;
    }
  }

  private buildRoot(): BranchTreeNode[] {
    if (this.globalError) {
      return [new MessageNode(`Git: ${this.globalError}`, 'error', 'gitBranches.refresh')];
    }

    const models = this.repoOrder
      .map((repo) => this.models.get(repo.root))
      .filter((model): model is RepoModel => Boolean(model));

    if (models.length === 0) {
      return [];
    }
    if (models.length === 1) {
      return this.repoChildren(models[0]);
    }
    return models.map((model) => new RepoNode(model));
  }

  private repoChildren(model: RepoModel): BranchTreeNode[] {
    if (model.error) {
      return [new MessageNode(model.error, 'error', 'gitBranches.refresh')];
    }

    const nodes: BranchTreeNode[] = [
      new HeadGroupNode(model),
      new LocalGroupNode(model)
    ];

    for (const group of model.remotes) {
      nodes.push(new RemoteGroupNode(model, group));
    }
    if (model.tags.length > 0) {
      nodes.push(new TagsGroupNode(model));
    }

    return nodes;
  }
}

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function errorModel(repo: RepoRef, message: string): RepoModel {
  return {
    root: repo.root,
    name: repo.name,
    head: { kind: 'unborn' },
    local: [],
    remotes: [],
    remoteNames: [],
    tags: [],
    error: message
  };
}
