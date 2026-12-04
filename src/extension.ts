import * as path from 'node:path';
import * as vscode from 'vscode';
import { BranchesProvider, RepoRef } from './branches/provider';
import { registerCommands } from './branches/actions';
import { BranchTreeNode } from './branches/nodes';
import { CompareContentProvider, CompareService } from './compare/provider';
import { GitAPI, GitExtensionExports, GitRepository } from './git/api';
import { GitRunner } from './git/runner';
import { Log } from './log';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = new Log();
  context.subscriptions.push(log);
  log.info('Git Branches: активация');

  const runner = new GitRunner(log);
  const provider = new BranchesProvider(runner, getRepoRefs, log);
  context.subscriptions.push(provider);

  let treeView: vscode.TreeView<BranchTreeNode>;
  try {
    treeView = vscode.window.createTreeView('gitBranches.branches', {
      treeDataProvider: provider,
      showCollapseAll: true,
      canSelectMany: true
    });
  } catch (error) {
    log.error('Не удалось создать view gitBranches.branches', error);
    void vscode.window.showErrorMessage(
      'Git Branches: не удалось создать раздел «Ветки» в Source Control. Подробности в журнале.',
      'Показать журнал'
    ).then((action) => {
      if (action === 'Показать журнал') {
        log.show();
      }
    });
    return;
  }
  context.subscriptions.push(treeView);

  const compareContent = new CompareContentProvider(runner, log);
  context.subscriptions.push(
    compareContent,
    vscode.workspace.registerTextDocumentContentProvider(CompareContentProvider.scheme, compareContent)
  );

  const compare = new CompareService(runner, log);
  context.subscriptions.push(compare);

  context.subscriptions.push(registerCommands({ provider, runner, log, treeView, compare }));

  const watcher = new GitWatcher(provider, log);
  context.subscriptions.push(watcher);
  await watcher.start().catch((error) => log.error('Запуск наблюдения за Git', error));

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('gitBranches.showTags')) {
        void provider.refresh();
      }
    })
  );

  void provider.refresh();
}

export function deactivate(): void {
  // VS Code disposes everything from context.subscriptions.
}

async function getRepoRefs(): Promise<RepoRef[]> {
  const extension = vscode.extensions.getExtension<GitExtensionExports>('vscode.git');
  if (!extension) {
    throw new Error('встроенное расширение Git для VS Code не найдено');
  }

  let exports: GitExtensionExports;
  try {
    exports = extension.isActive ? extension.exports : await extension.activate();
  } catch (error) {
    throw new Error(`не удалось активировать встроенный Git: ${errorText(error)}`);
  }

  const api = exports?.getAPI(1);
  if (!api) {
    throw new Error('Git API версии 1 недоступен');
  }

  return api.repositories.map((repository) => ({
    root: repository.rootUri.fsPath,
    name: path.basename(repository.rootUri.fsPath)
  }));
}

class GitWatcher implements vscode.Disposable {
  private readonly repositoryListeners = new Map<string, vscode.Disposable>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private api: GitAPI | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stateKeyValue = '';
  private forceRefresh = false;
  private disposed = false;

  constructor(
    private readonly provider: BranchesProvider,
    private readonly log: Log
  ) {}

  async start(): Promise<void> {
    const extension = vscode.extensions.getExtension<GitExtensionExports>('vscode.git');
    if (!extension) {
      return;
    }

    const exports = extension.isActive ? extension.exports : await extension.activate();
    const api = exports?.getAPI(1);
    if (!api) {
      return;
    }

    this.api = api;
    this.subscriptions.push(
      api.onDidOpenRepository((repository) => {
        this.watchRepository(repository);
        this.scheduleRefresh(true);
      }),
      api.onDidCloseRepository((repository) => {
        this.unwatchRepository(repository);
        this.scheduleRefresh(true);
      }),
      api.onDidChangeState(() => this.scheduleRefresh(true))
    );

    for (const repository of api.repositories) {
      this.watchRepository(repository);
    }

    this.stateKeyValue = this.stateKey();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    for (const listener of this.repositoryListeners.values()) {
      listener.dispose();
    }
    this.repositoryListeners.clear();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.subscriptions.length = 0;
  }

  private watchRepository(repository: GitRepository): void {
    const root = repository.rootUri.fsPath;
    if (this.repositoryListeners.has(root)) {
      return;
    }
    this.repositoryListeners.set(
      root,
      repository.state.onDidChange(() => this.scheduleRefresh())
    );
  }

  private unwatchRepository(repository: GitRepository): void {
    const root = repository.rootUri.fsPath;
    this.repositoryListeners.get(root)?.dispose();
    this.repositoryListeners.delete(root);
  }

  private scheduleRefresh(force = false): void {
    if (this.disposed) {
      return;
    }
    this.forceRefresh = this.forceRefresh || force;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.refreshIfChanged();
    }, 300);
  }

  private refreshIfChanged(): void {
    const key = this.stateKey();
    if (!this.forceRefresh && key === this.stateKeyValue) {
      return;
    }
    this.forceRefresh = false;
    this.stateKeyValue = key;
    void this.provider.refresh().catch((error) => this.log.error('Обновление по событию Git', error));
  }

  private stateKey(): string {
    if (!this.api) {
      return '';
    }

    const parts: string[] = [];
    for (const repository of this.api.repositories) {
      const head = repository.state.HEAD;
      parts.push(
        [
          repository.rootUri.fsPath,
          head?.name ?? '',
          head?.commit ?? '',
          String(head?.ahead ?? 0),
          String(head?.behind ?? 0),
          head?.upstream?.name ?? ''
        ].join('|')
      );
      for (const ref of repository.state.refs) {
        parts.push(`${ref.name}:${ref.commit ?? ''}`);
      }
    }
    return parts.join('\n');
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
