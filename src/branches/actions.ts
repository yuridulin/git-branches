import * as vscode from 'vscode';
import {
  checkoutBranch,
  createBranch,
  deleteBranch,
  fetchAll as gitFetchAll,
  fetchRemote as gitFetchRemote,
  isValidBranchName,
  mergeBranch,
  MergeConflictError,
  pushBranch,
  renameBranch,
  setUpstream as gitSetUpstream,
  unsetUpstream as gitUnsetUpstream
} from '../git/commands';
import { GitError, GitRunner, isGitAbortError } from '../git/runner';
import { BranchInfo, branchGitRef, RepoModel, TagInfo } from '../git/refs';
import { Log } from '../log';
import { CompareRef, CompareService } from '../compare/provider';
import { BranchesProvider, errorText } from './provider';
import {
  BranchTreeNode,
  HeadNode,
  LocalBranchNode,
  MessageNode,
  RemoteBranchNode,
  RemoteGroupNode,
  RepoNode,
  TagNode,
  isModelNode
} from './nodes';

export interface ActionDeps {
  provider: BranchesProvider;
  runner: GitRunner;
  log: Log;
  treeView: vscode.TreeView<BranchTreeNode>;
  compare: CompareService;
}

interface RefSelection {
  model: RepoModel;
  kind: 'local' | 'remote' | 'tag' | 'head';
  label: string;
  ref: string;
  shortRef: string;
  branch?: BranchInfo;
  tag?: TagInfo;
}

interface RefQuickPickItem extends vscode.QuickPickItem {
  selection: RefSelection;
}

export function registerCommands(deps: ActionDeps): vscode.Disposable {
  const actions = new BranchActions(deps);

  return vscode.Disposable.from(
    vscode.commands.registerCommand('gitBranches.refresh', () => actions.refresh()),
    vscode.commands.registerCommand('gitBranches.fetchAll', () => actions.fetchAll()),
    vscode.commands.registerCommand('gitBranches.fetchRemote', (node?: BranchTreeNode) => actions.fetchRemote(node)),
    vscode.commands.registerCommand('gitBranches.createBranch', (node?: BranchTreeNode) => actions.createBranch(node)),
    vscode.commands.registerCommand('gitBranches.checkout', (node?: BranchTreeNode) => actions.checkout(node)),
    vscode.commands.registerCommand('gitBranches.merge', (node?: BranchTreeNode) => actions.merge(node, false)),
    vscode.commands.registerCommand('gitBranches.mergeFf', (node?: BranchTreeNode) => actions.merge(node, true)),
    vscode.commands.registerCommand('gitBranches.push', (node?: BranchTreeNode) => actions.push(node)),
    vscode.commands.registerCommand('gitBranches.pushTo', (node?: BranchTreeNode) => actions.pushTo(node)),
    vscode.commands.registerCommand('gitBranches.rename', (node?: BranchTreeNode) => actions.rename(node)),
    vscode.commands.registerCommand('gitBranches.delete', (node?: BranchTreeNode) => actions.remove(node)),
    vscode.commands.registerCommand('gitBranches.setUpstream', (node?: BranchTreeNode) => actions.setUpstream(node)),
    vscode.commands.registerCommand('gitBranches.unsetUpstream', (node?: BranchTreeNode) => actions.unsetUpstream(node)),
    vscode.commands.registerCommand('gitBranches.copyName', (node?: BranchTreeNode) => actions.copyName(node)),
    vscode.commands.registerCommand('gitBranches.compareWithHead', (node?: BranchTreeNode) => actions.compareWithHead(node)),
    vscode.commands.registerCommand('gitBranches.compareSelected', () => actions.compareSelected()),
    vscode.commands.registerCommand('gitBranches.showOutput', () => deps.log.show())
  );
}

class BranchActions {
  constructor(private readonly deps: ActionDeps) {}

  async refresh(): Promise<void> {
    await this.guard('Обновление веток', async () => {
      await this.deps.provider.refresh();
    });
  }

  async checkout(node?: BranchTreeNode): Promise<void> {
    await this.guard('Checkout', async () => {
      const selection = node
        ? selectionFromNode(node)
        : await this.pickRef('Выберите ветку для переключения', (item) => item.kind === 'local' || item.kind === 'remote');

      if (!selection || (selection.kind !== 'local' && selection.kind !== 'remote') || !selection.branch) {
        return;
      }

      let branch = selection.branch;
      if (branch.current) {
        void vscode.window.showInformationMessage(`Ветка «${branch.name}» уже активна.`);
        return;
      }

      if (selection.kind === 'remote') {
        const local = selection.model.local.find((item) => item.name === branch.name);
        if (local) {
          branch = local;
        }
      }

      await this.withProgress(`Переключение на ${branch.name}`, (signal) =>
        checkoutBranch(this.deps.runner, selection.model.root, branch, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async createBranch(node?: BranchTreeNode): Promise<void> {
    await this.guard('Создание ветки', async () => {
      const start = await this.resolveStartRef(node);
      if (!start) {
        return;
      }

      const name = await vscode.window.showInputBox({
        prompt: `Новая ветка от ${start.label}`,
        placeHolder: 'feature/my-branch',
        validateInput: (value) => this.validateNewName(start.model, value)
      });

      if (!name) {
        return;
      }

      const startPoint = start.kind === 'head' && start.model.head.kind === 'unborn'
        ? undefined
        : start.shortRef;

      await this.withProgress(`Создание ветки ${name}`, (signal) =>
        createBranch(this.deps.runner, start.model.root, name, startPoint, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async merge(node: BranchTreeNode | undefined, ffOnly: boolean): Promise<void> {
    await this.guard(ffOnly ? 'Merge --ff-only' : 'Merge', async () => {
      const source = node
        ? selectionFromNode(node)
        : await this.pickRef('Выберите ветку для слияния');

      if (!source || source.kind === 'head') {
        return;
      }

      const model = source.model;
      const head = model.head;
      if (head.kind !== 'branch') {
        void vscode.window.showWarningMessage('Нет текущей ветки: сначала переключитесь на локальную ветку.');
        return;
      }
      if (source.kind === 'local' && source.branch?.name === head.name) {
        void vscode.window.showInformationMessage('Нельзя слить ветку в саму себя.');
        return;
      }

      const button = ffOnly ? 'Слить --ff-only' : 'Слить';
      const confirmed = await vscode.window.showWarningMessage(
        `Слить «${source.label}» в «${head.name}»?`,
        { modal: true },
        button
      );
      if (confirmed !== button) {
        return;
      }

      try {
        await this.withProgress(`Слияние ${source.label} → ${head.name}`, (signal) =>
          mergeBranch(this.deps.runner, model.root, source.ref, ffOnly, signal)
        );
      } catch (error) {
        if (error instanceof MergeConflictError) {
          this.deps.log.error('Конфликты слияния', error);
          this.deps.log.output(error.result.stdout);
          this.deps.log.output(error.result.stderr);
          const open = await vscode.window.showWarningMessage(
            'Слияние остановлено из-за конфликтов. Разрешите их во встроенном Source Control.',
            'Открыть Source Control'
          );
          if (open === 'Открыть Source Control') {
            await vscode.commands.executeCommand('workbench.view.scm');
          }
          await this.deps.provider.refresh();
          return;
        }
        throw error;
      }

      await this.deps.provider.refresh();
    });
  }

  async push(node?: BranchTreeNode): Promise<void> {
    await this.guard('Push', async () => {
      const resolved = await this.resolveLocalBranch(node);
      if (!resolved) {
        return;
      }

      const { model, branch } = resolved;
      const remotes = model.remoteNames;
      if (remotes.length === 0) {
        void vscode.window.showWarningMessage('В репозитории нет remote.');
        return;
      }

      const upstreamRemote = remoteFromUpstream(branch.upstream, remotes);
      const remote = upstreamRemote ?? (remotes.length === 1 ? remotes[0] : await this.pickRemote(remotes));
      if (!remote) {
        return;
      }

      const remoteBranch = upstreamRemote
        ? branch.upstream.slice(upstreamRemote.length + 1)
        : branch.name;
      const setUpstream = !branch.upstream;

      await this.withProgress(`Отправка ${branch.name} → ${remote}/${remoteBranch}`, (signal) =>
        pushBranch(this.deps.runner, model.root, branch.name, remote, remoteBranch, setUpstream, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async pushTo(node?: BranchTreeNode): Promise<void> {
    await this.guard('Push to', async () => {
      const resolved = await this.resolveLocalBranch(node);
      if (!resolved) {
        return;
      }

      const { model, branch } = resolved;
      const remotes = model.remoteNames;
      if (remotes.length === 0) {
        void vscode.window.showWarningMessage('В репозитории нет remote.');
        return;
      }

      const upstreamRemote = remoteFromUpstream(branch.upstream, remotes);
      const defaultRemote = upstreamRemote ?? remotes[0];
      const remote = remotes.length === 1 ? remotes[0] : await this.pickRemote(remotes, defaultRemote);
      if (!remote) {
        return;
      }

      const defaultBranch = upstreamRemote ? branch.upstream.slice(upstreamRemote.length + 1) : branch.name;
      const remoteBranch = await vscode.window.showInputBox({
        prompt: `Ветка в ${remote}`,
        value: defaultBranch,
        validateInput: (value) => {
          if (!value.trim()) {
            return 'Введите имя ветки';
          }
          if (/\s/.test(value)) {
            return 'Пробелы в имени недопустимы';
          }
          return undefined;
        }
      });
      if (!remoteBranch) {
        return;
      }
      const targetBranch = remoteBranch.trim();
      if (!targetBranch) {
        return;
      }

      await this.withProgress(`Отправка ${branch.name} → ${remote}/${targetBranch}`, (signal) =>
        pushBranch(this.deps.runner, model.root, branch.name, remote, targetBranch, true, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async rename(node?: BranchTreeNode): Promise<void> {
    await this.guard('Переименование ветки', async () => {
      const resolved = await this.resolveLocalBranch(node);
      if (!resolved) {
        return;
      }

      const { model, branch } = resolved;
      const name = await vscode.window.showInputBox({
        prompt: `Новое имя для ветки «${branch.name}»`,
        value: branch.name,
        validateInput: (value) => this.validateNewName(model, value, branch.name)
      });

      if (!name || name === branch.name) {
        return;
      }

      await this.withProgress(`Переименование ${branch.name} → ${name}`, (signal) =>
        renameBranch(this.deps.runner, model.root, branch.name, name, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async remove(node?: BranchTreeNode): Promise<void> {
    await this.guard('Удаление ветки', async () => {
      const resolved = await this.resolveLocalBranch(node);
      if (!resolved) {
        return;
      }

      const { model, branch } = resolved;
      if (branch.current) {
        void vscode.window.showWarningMessage('Нельзя удалить текущую ветку.');
        return;
      }

      const confirm = vscode.workspace.getConfiguration('gitBranches').get<boolean>('confirmDestructive', true);
      if (confirm) {
        const answer = await vscode.window.showWarningMessage(
          `Удалить ветку «${branch.name}»?`,
          { modal: true },
          'Удалить'
        );
        if (answer !== 'Удалить') {
          return;
        }
      }

      try {
        await this.withProgress(`Удаление ${branch.name}`, (signal) =>
          deleteBranch(this.deps.runner, model.root, branch.name, false, signal)
        );
      } catch (error) {
        if (!(error instanceof GitError) || !/not fully merged|not merged/i.test(error.message + '\n' + error.stderr)) {
          throw error;
        }

        const force = await vscode.window.showWarningMessage(
          `Ветка «${branch.name}» содержит неслитые коммиты. Удалить принудительно?`,
          { modal: true },
          'Удалить принудительно'
        );
        if (force !== 'Удалить принудительно') {
          return;
        }

        await this.withProgress(`Удаление ${branch.name}`, (signal) =>
          deleteBranch(this.deps.runner, model.root, branch.name, true, signal)
        );
      }

      await this.deps.provider.refresh();
    });
  }

  async setUpstream(node?: BranchTreeNode): Promise<void> {
    await this.guard('Set upstream', async () => {
      const resolved = await this.resolveLocalBranch(node);
      if (!resolved) {
        return;
      }

      const { model, branch } = resolved;
      const items: Array<vscode.QuickPickItem & { upstream: string }> = [];
      for (const group of model.remotes) {
        for (const remoteBranch of group.branches) {
          items.push({
            label: `${group.name}/${remoteBranch.name}`,
            description: remoteBranch.hash,
            upstream: `${group.name}/${remoteBranch.name}`
          });
        }
      }

      if (items.length === 0) {
        void vscode.window.showWarningMessage('Нет удалённых веток. Сначала выполните Fetch.');
        return;
      }

      items.sort((a, b) => {
        const aSame = a.label.endsWith('/' + branch.name) ? 0 : 1;
        const bSame = b.label.endsWith('/' + branch.name) ? 0 : 1;
        if (aSame !== bSame) {
          return aSame - bSame;
        }
        if (a.label === branch.upstream) {
          return -1;
        }
        if (b.label === branch.upstream) {
          return 1;
        }
        return a.label.localeCompare(b.label);
      });

      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: `Upstream для ветки «${branch.name}»`,
        matchOnDescription: true
      });
      if (!picked) {
        return;
      }

      await this.withProgress(`Upstream: ${picked.label}`, (signal) =>
        gitSetUpstream(this.deps.runner, model.root, branch.name, picked.upstream, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async unsetUpstream(node?: BranchTreeNode): Promise<void> {
    await this.guard('Unset upstream', async () => {
      const resolved = await this.resolveLocalBranch(node);
      if (!resolved) {
        return;
      }

      const { model, branch } = resolved;
      if (!branch.upstream) {
        void vscode.window.showInformationMessage(`У ветки «${branch.name}» нет upstream.`);
        return;
      }

      await this.withProgress(`Снятие upstream у ${branch.name}`, (signal) =>
        gitUnsetUpstream(this.deps.runner, model.root, branch.name, signal)
      );
      await this.deps.provider.refresh();
    });
  }

  async copyName(node?: BranchTreeNode): Promise<void> {
    await this.guard('Копирование имени', async () => {
      const selection = node ? selectionFromNode(node) : await this.pickRef('Выберите ветку или тег');
      if (!selection || selection.kind === 'head') {
        return;
      }
      await vscode.env.clipboard.writeText(selection.label);
      vscode.window.setStatusBarMessage(`Скопировано: ${selection.label}`, 3000);
    });
  }

  async compareWithHead(node?: BranchTreeNode): Promise<void> {
    await this.guard('Сравнение с HEAD', async () => {
      const selection = node
        ? selectionFromNode(node)
        : await this.pickRef('Выберите ветку или тег для сравнения с HEAD', (item) => item.kind !== 'head');

      if (!selection || selection.kind === 'head') {
        return;
      }

      const head: CompareRef = { ref: 'HEAD', label: 'HEAD' };
      await this.deps.compare.compare(selection.model, { ref: selection.ref, label: selection.label }, head);
    });
  }

  async compareSelected(): Promise<void> {
    await this.guard('Сравнение выбранных веток', async () => {
      const selected = this.deps.treeView.selection
        .map(selectionFromNode)
        .filter((item): item is RefSelection => Boolean(item) && item!.kind !== 'head');

      let first: RefSelection | undefined;
      let second: RefSelection | undefined;

      if (selected.length === 2) {
        [first, second] = selected;
      } else if (selected.length > 2) {
        void vscode.window.showInformationMessage('Выберите ровно две ветки.');
        return;
      } else {
        first = await this.pickRef('Первая ветка для сравнения', (item) => item.kind !== 'head');
        if (!first) {
          return;
        }
        second = await this.pickRef(
          'Вторая ветка для сравнения',
          (item) => item.kind !== 'head' && item.model.root === first!.model.root
        );
      }

      if (!first || !second) {
        return;
      }
      if (first.model.root !== second.model.root) {
        void vscode.window.showWarningMessage('Выберите ветки из одного репозитория.');
        return;
      }

      await this.deps.compare.compare(
        first.model,
        { ref: first.ref, label: first.label },
        { ref: second.ref, label: second.label }
      );
    });
  }

  async fetchAll(): Promise<void> {
    await this.guard('Fetch All', async () => {
      const models = await this.deps.provider.getModels();
      if (models.length === 0) {
        void vscode.window.showWarningMessage('Нет Git-репозиториев для fetch.');
        return;
      }

      const prune = vscode.workspace.getConfiguration('gitBranches').get<boolean>('fetchPrune', true);
      try {
        await this.withProgress('Fetch All', async (signal, progress) => {
          for (const model of models) {
            progress.report({ message: model.name });
            await gitFetchAll(this.deps.runner, model.root, prune, signal);
          }
        });
      } finally {
        await this.deps.provider.refresh();
      }
    });
  }

  async fetchRemote(node?: BranchTreeNode): Promise<void> {
    await this.guard('Fetch', async () => {
      let model: RepoModel;
      let remote: string;

      if (node instanceof RemoteGroupNode) {
        model = node.model;
        remote = node.group.name;
      } else {
        const models = await this.deps.provider.getModels();
        const pickedModel = await this.pickRepo(models);
        if (!pickedModel) {
          return;
        }
        model = pickedModel;
        const remotes = model.remoteNames;
        if (remotes.length === 0) {
          void vscode.window.showWarningMessage('В репозитории нет remote.');
          return;
        }
        const pickedRemote = remotes.length === 1 ? remotes[0] : await this.pickRemote(remotes);
        if (!pickedRemote) {
          return;
        }
        remote = pickedRemote;
      }

      const prune = vscode.workspace.getConfiguration('gitBranches').get<boolean>('fetchPrune', true);
      try {
        await this.withProgress(`Fetch ${remote}`, (signal) =>
          gitFetchRemote(this.deps.runner, model.root, remote, prune, signal)
        );
      } finally {
        await this.deps.provider.refresh();
      }
    });
  }

  private async resolveStartRef(node?: BranchTreeNode): Promise<RefSelection | undefined> {
    if (node) {
      const selection = selectionFromNode(node);
      if (selection) {
        return selection;
      }
    }

    const models = await this.deps.provider.getModels();
    const model = node && isModelNode(node) ? node.model : await this.pickRepo(models);
    if (!model) {
      return undefined;
    }

    const head = model.head;
    return {
      model,
      kind: 'head',
      label: head.kind === 'branch'
        ? head.name
        : head.kind === 'detached'
          ? 'HEAD (detached)'
          : head.name ?? 'HEAD',
      ref: 'HEAD',
      shortRef: head.kind === 'branch' ? head.name : 'HEAD'
    };
  }

  private async resolveLocalBranch(node?: BranchTreeNode): Promise<{ model: RepoModel; branch: BranchInfo } | undefined> {
    if (node instanceof LocalBranchNode) {
      return { model: node.model, branch: node.branch };
    }

    const models = await this.deps.provider.getModels();
    const items: Array<vscode.QuickPickItem & { model: RepoModel; branch: BranchInfo }> = [];
    for (const model of models) {
      for (const branch of model.local) {
        const parts: string[] = [];
        if (branch.current) {
          parts.push('HEAD');
        }
        if (branch.upstream) {
          parts.push(branch.upstream);
        }
        if (models.length > 1) {
          parts.push(model.name);
        }
        items.push({
          label: branch.name,
          description: parts.join(' · '),
          model,
          branch
        });
      }
    }

    if (items.length === 0) {
      void vscode.window.showWarningMessage('Нет локальных веток.');
      return undefined;
    }

    items.sort((a, b) => Number(b.branch.current) - Number(a.branch.current) || a.branch.name.localeCompare(b.branch.name));
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Выберите локальную ветку',
      matchOnDescription: true
    });
    return picked ? { model: picked.model, branch: picked.branch } : undefined;
  }

  private async pickRef(
    placeHolder: string,
    filter?: (selection: RefSelection) => boolean
  ): Promise<RefSelection | undefined> {
    const models = await this.deps.provider.getModels();
    const items: RefQuickPickItem[] = [];

    for (const model of models) {
      for (const branch of model.local) {
        items.push({
          label: branch.name,
          description: describeRef(branch, model, models.length > 1),
          selection: {
            model,
            kind: 'local',
            label: branch.name,
            ref: branch.refName,
            shortRef: branchGitRef(branch),
            branch
          }
        });
      }
      for (const group of model.remotes) {
        for (const branch of group.branches) {
          const label = `${group.name}/${branch.name}`;
          items.push({
            label,
            description: models.length > 1 ? model.name : undefined,
            selection: {
              model,
              kind: 'remote',
              label,
              ref: branch.refName,
              shortRef: label,
              branch
            }
          });
        }
      }
      for (const tag of model.tags) {
        items.push({
          label: tag.name,
          description: models.length > 1 ? `тег · ${model.name}` : 'тег',
          selection: {
            model,
            kind: 'tag',
            label: tag.name,
            ref: tag.refName,
            shortRef: tag.name,
            tag
          }
        });
      }
    }

    const filtered = filter ? items.filter((item) => filter(item.selection)) : items;
    if (filtered.length === 0) {
      void vscode.window.showWarningMessage('Нет подходящих веток.');
      return undefined;
    }

    const picked = await vscode.window.showQuickPick(filtered, {
      placeHolder,
      matchOnDescription: true
    });
    return picked?.selection;
  }

  private async pickRepo(models: RepoModel[]): Promise<RepoModel | undefined> {
    if (models.length === 0) {
      void vscode.window.showWarningMessage('Нет Git-репозиториев.');
      return undefined;
    }
    if (models.length === 1) {
      return models[0];
    }

    const picked = await vscode.window.showQuickPick(
      models.map((model) => ({ label: model.name, description: model.root, model })),
      { placeHolder: 'Выберите репозиторий' }
    );
    return picked?.model;
  }

  private async pickRemote(remotes: string[], defaultRemote?: string): Promise<string | undefined> {
    const items = remotes.map((remote) => ({
      label: remote,
      description: remote === defaultRemote ? 'по умолчанию' : undefined
    }));
    if (defaultRemote) {
      items.sort((a, b) => Number(b.label === defaultRemote) - Number(a.label === defaultRemote));
    }
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Выберите remote' });
    return picked?.label;
  }

  private validateNewName(model: RepoModel, value: string, original?: string): string | undefined | Thenable<string | undefined> {
    const name = value.trim();
    if (!name) {
      return 'Введите имя ветки';
    }
    if (name !== value) {
      return 'Уберите пробелы по краям';
    }
    if (/\s/.test(name)) {
      return 'Пробелы в имени ветки недопустимы';
    }
    if (name !== original && model.local.some((branch) => branch.name === name)) {
      return 'Ветка с таким именем уже существует';
    }
    return isValidBranchName(this.deps.runner, model.root, name).then((valid) =>
      valid ? undefined : 'Недопустимое имя ветки'
    );
  }

  private withProgress<T>(
    title: string,
    task: (signal: AbortSignal, progress: vscode.Progress<{ message?: string }>) => Promise<T>
  ): Promise<T> {
    return Promise.resolve(
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title, cancellable: true },
        (progress, token) => {
          const controller = new AbortController();
          const listener = token.onCancellationRequested(() => controller.abort());
          return task(controller.signal, progress).finally(() => listener.dispose());
        }
      )
    );
  }

  private async guard(context: string, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (isGitAbortError(error)) {
        return;
      }

      this.deps.log.error(context, error);
      const open = await vscode.window.showErrorMessage(`Ветки: ${errorText(error)}`, 'Показать журнал');
      if (open === 'Показать журнал') {
        this.deps.log.show();
      }
    }
  }
}

function selectionFromNode(node: BranchTreeNode): RefSelection | undefined {
  if (node instanceof LocalBranchNode) {
    return {
      model: node.model,
      kind: 'local',
      label: node.branch.name,
      ref: node.branch.refName,
      shortRef: branchGitRef(node.branch),
      branch: node.branch
    };
  }
  if (node instanceof RemoteBranchNode) {
    return {
      model: node.model,
      kind: 'remote',
      label: `${node.branch.remote}/${node.branch.name}`,
      ref: node.branch.refName,
      shortRef: `${node.branch.remote}/${node.branch.name}`,
      branch: node.branch
    };
  }
  if (node instanceof TagNode) {
    return {
      model: node.model,
      kind: 'tag',
      label: node.tag.name,
      ref: node.tag.refName,
      shortRef: node.tag.name,
      tag: node.tag
    };
  }
  if (node instanceof HeadNode) {
    const head = node.model.head;
    return {
      model: node.model,
      kind: 'head',
      label: head.kind === 'branch'
        ? head.name
        : head.kind === 'detached'
          ? 'HEAD (detached)'
          : head.name ?? 'HEAD',
      ref: 'HEAD',
      shortRef: head.kind === 'branch' ? head.name : 'HEAD'
    };
  }
  return undefined;
}

function describeRef(branch: BranchInfo, model: RepoModel, withRepo: boolean): string {
  const parts: string[] = [];
  if (branch.current) {
    parts.push('HEAD');
  }
  if (branch.upstream) {
    parts.push(branch.upstream);
  }
  if (branch.gone) {
    parts.push('gone');
  }
  if (withRepo) {
    parts.push(model.name);
  }
  return parts.join(' · ');
}

function remoteFromUpstream(upstream: string, remotes: string[]): string | undefined {
  if (!upstream) {
    return undefined;
  }
  return [...remotes]
    .sort((a, b) => b.length - a.length)
    .find((remote) => upstream.startsWith(remote + '/'));
}
