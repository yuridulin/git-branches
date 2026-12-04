import * as vscode from 'vscode';
import { BranchInfo, RemoteGroup, RepoModel, TagInfo } from '../git/refs';

export abstract class BaseNode extends vscode.TreeItem {
  protected constructor(
    readonly model: RepoModel,
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState
  ) {
    super(label, collapsibleState);
  }
}

export class RepoNode extends BaseNode {
  constructor(model: RepoModel) {
    super(model, model.name, vscode.TreeItemCollapsibleState.Expanded);
    this.id = `repo:${model.root}`;
    this.description = model.root;
    this.tooltip = model.root;
    this.iconPath = new vscode.ThemeIcon('repo');
    this.contextValue = 'repository';
  }
}

export class HeadGroupNode extends BaseNode {
  constructor(model: RepoModel) {
    super(model, 'HEAD', vscode.TreeItemCollapsibleState.Expanded);
    this.id = `${model.root}:group:head`;
    this.iconPath = new vscode.ThemeIcon('git-commit');
    this.contextValue = 'group.head';
  }
}

export class LocalGroupNode extends BaseNode {
  constructor(model: RepoModel) {
    super(model, 'Локальные ветки', vscode.TreeItemCollapsibleState.Expanded);
    this.id = `${model.root}:group:local`;
    this.description = String(model.local.length);
    this.iconPath = new vscode.ThemeIcon('git-branch');
    this.contextValue = 'group.local';
  }
}

export class RemoteGroupNode extends BaseNode {
  constructor(model: RepoModel, readonly group: RemoteGroup) {
    super(model, group.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `${model.root}:group:remote:${group.name}`;
    this.description = String(group.branches.length);
    this.iconPath = new vscode.ThemeIcon('cloud');
    this.contextValue = 'remoteGroup';
    this.tooltip = `Удалённый репозиторий ${group.name}`;
  }
}

export class TagsGroupNode extends BaseNode {
  constructor(model: RepoModel) {
    super(model, 'Теги', vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `${model.root}:group:tags`;
    this.description = String(model.tags.length);
    this.iconPath = new vscode.ThemeIcon('tag');
    this.contextValue = 'group.tags';
  }
}

export class HeadNode extends BaseNode {
  constructor(model: RepoModel) {
    const head = model.head;
    const label = head.kind === 'branch'
      ? head.name
      : head.kind === 'detached'
        ? 'HEAD (detached)'
        : head.name ?? 'HEAD';

    super(model, label, vscode.TreeItemCollapsibleState.None);
    this.id = `${model.root}:head`;
    this.contextValue = 'head';
    this.iconPath = new vscode.ThemeIcon('git-branch', new vscode.ThemeColor('charts.blue'));

    if (head.kind === 'unborn') {
      this.description = 'нет коммитов';
    } else {
      this.description = head.hash;
    }

    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown('**HEAD**');
    tooltip.appendMarkdown('\n\n');
    if (head.kind === 'branch') {
      tooltip.appendMarkdown('Ветка: ');
      tooltip.appendText(head.name);
    } else if (head.kind === 'detached') {
      tooltip.appendMarkdown('Detached HEAD');
    } else {
      tooltip.appendMarkdown('В репозитории ещё нет коммитов');
    }
    if (head.kind !== 'unborn') {
      tooltip.appendMarkdown('\n\n');
      tooltip.appendText(head.hash + ' ' + head.subject);
    }
    this.tooltip = tooltip;
  }
}

export class LocalBranchNode extends BaseNode {
  constructor(model: RepoModel, readonly branch: BranchInfo) {
    super(model, branch.name, vscode.TreeItemCollapsibleState.None);
    this.id = `${model.root}:local:${branch.name}`;
    this.description = describeLocalBranch(branch);
    this.tooltip = branchTooltip(model, branch);
    this.iconPath = branch.current
      ? new vscode.ThemeIcon('git-branch', new vscode.ThemeColor('charts.blue'))
      : new vscode.ThemeIcon('git-branch');

    if (branch.current) {
      this.contextValue = branch.upstream ? 'localBranch.current.upstream' : 'localBranch.current';
    } else {
      this.contextValue = branch.upstream ? 'localBranch.upstream' : 'localBranch';
    }
  }
}

export class RemoteBranchNode extends BaseNode {
  constructor(model: RepoModel, readonly branch: BranchInfo) {
    super(model, branch.name, vscode.TreeItemCollapsibleState.None);
    this.id = `${model.root}:remote:${branch.remote}:${branch.name}`;
    this.tooltip = branchTooltip(model, branch);
    this.iconPath = new vscode.ThemeIcon('git-branch');
    this.contextValue = 'remoteBranch';
  }
}

export class TagNode extends BaseNode {
  constructor(model: RepoModel, readonly tag: TagInfo) {
    super(model, tag.name, vscode.TreeItemCollapsibleState.None);
    this.id = `${model.root}:tag:${tag.name}`;
    this.description = tag.hash;
    this.iconPath = new vscode.ThemeIcon('tag');
    this.contextValue = 'tag';

    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown('**Тег** ');
    tooltip.appendText(tag.name);
    tooltip.appendMarkdown('\n\n');
    tooltip.appendText(tag.hash + ' ' + tag.subject);
    this.tooltip = tooltip;
  }
}

export class MessageNode extends vscode.TreeItem {
  constructor(message: string, icon: 'info' | 'warning' | 'error' = 'info', command?: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon(icon);
    this.contextValue = 'message';
    this.tooltip = message;
    if (command) {
      this.command = { command, title: 'Открыть' };
    }
  }
}

export type ModelNode =
  | RepoNode
  | HeadGroupNode
  | LocalGroupNode
  | RemoteGroupNode
  | TagsGroupNode
  | HeadNode
  | LocalBranchNode
  | RemoteBranchNode
  | TagNode;

export type BranchTreeNode = ModelNode | MessageNode;

export function isModelNode(node: BranchTreeNode): node is ModelNode {
  return !(node instanceof MessageNode);
}

function describeLocalBranch(branch: BranchInfo): string | undefined {
  const parts: string[] = [];
  if (branch.upstream) {
    parts.push(branch.upstream);
  }
  if (branch.ahead) {
    parts.push(`↑${branch.ahead}`);
  }
  if (branch.behind) {
    parts.push(`↓${branch.behind}`);
  }
  if (branch.gone) {
    parts.push('gone');
  }
  if (branch.current) {
    parts.push('HEAD');
  }
  return parts.length > 0 ? parts.join('  ') : undefined;
}

function branchTooltip(model: RepoModel, branch: BranchInfo): vscode.MarkdownString {
  const tooltip = new vscode.MarkdownString();
  tooltip.appendMarkdown('**');
  tooltip.appendText(branch.name);
  tooltip.appendMarkdown('**');
  if (branch.current) {
    tooltip.appendMarkdown('  `HEAD`');
  }
  if (branch.remote) {
    tooltip.appendMarkdown('\n\nRemote: ');
    tooltip.appendText(branch.remote);
  }
  if (branch.upstream) {
    tooltip.appendMarkdown('\n\nUpstream: ');
    tooltip.appendText(branch.upstream);
  }
  if (branch.ahead) {
    tooltip.appendMarkdown(`\n\nВпереди: **${branch.ahead}**`);
  }
  if (branch.behind) {
    tooltip.appendMarkdown(`\n\nПозади: **${branch.behind}**`);
  }
  if (branch.gone) {
    tooltip.appendMarkdown('\n\nUpstream-ветка удалена (gone)');
  }
  tooltip.appendMarkdown('\n\n');
  tooltip.appendText(branch.hash + ' ' + branch.subject);
  tooltip.appendMarkdown('\n\nРепозиторий: ');
  tooltip.appendText(model.root);
  return tooltip;
}
