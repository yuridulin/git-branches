import * as vscode from 'vscode';
import { DiffFile, parseNameStatusZ } from '../git/parse';
import { RepoModel } from '../git/refs';
import { GitRunner } from '../git/runner';
import { Log } from '../log';

export interface CompareRef {
  ref: string;
  label: string;
}

interface ContentPayload {
  root: string;
  ref: string;
  path: string;
}

interface CompareFileItem extends vscode.QuickPickItem {
  file: DiffFile;
}

export class CompareService implements vscode.Disposable {
  private picker: vscode.QuickPick<CompareFileItem> | undefined;

  constructor(
    private readonly runner: GitRunner,
    private readonly log: Log
  ) {}

  async compare(model: RepoModel, a: CompareRef, b: CompareRef): Promise<void> {
    if (a.ref === b.ref) {
      void vscode.window.showInformationMessage('Выбраны одинаковые ссылки — сравнивать нечего.');
      return;
    }

    const result = await this.runner.run(
      model.root,
      ['diff', '--name-status', '-z', '--find-renames', '--no-ext-diff', `${a.ref}..${b.ref}`]
    );
    const files = parseNameStatusZ(result.stdout);

    if (files.length === 0) {
      void vscode.window.showInformationMessage(`Нет изменений: ${a.label} ↔ ${b.label}`);
      return;
    }

    this.picker?.dispose();
    const picker = vscode.window.createQuickPick<CompareFileItem>();
    this.picker = picker;
    picker.title = `Изменения: ${a.label} → ${b.label}`;
    picker.placeholder = `Файлов: ${files.length}. Enter — открыть diff`;
    picker.matchOnDescription = true;
    picker.matchOnDetail = true;
    picker.items = files.map((file) => ({
      label: file.path,
      description: statusLabel(file.status),
      detail: file.oldPath ? `из ${file.oldPath}` : undefined,
      file
    }));

    picker.onDidAccept(() => {
      const item = picker.selectedItems[0];
      if (!item) {
        return;
      }
      void this.openDiff(model, a, b, item.file).catch((error) => {
        this.log.error('Открытие diff', error);
        void vscode.window.showErrorMessage(`Не удалось открыть diff: ${errorText(error)}`);
      });
      picker.selectedItems = [];
    });
    picker.onDidHide(() => {
      if (this.picker === picker) {
        this.picker = undefined;
      }
      picker.dispose();
    });
    picker.show();
  }

  dispose(): void {
    this.picker?.dispose();
    this.picker = undefined;
  }

  private async openDiff(
    model: RepoModel,
    a: CompareRef,
    b: CompareRef,
    file: DiffFile
  ): Promise<void> {
    const leftPath = file.oldPath ?? file.path;
    const left = contentUri(model.root, a.ref, leftPath);
    const right = contentUri(model.root, b.ref, file.path);
    const title = `${file.path} (${a.label} ↔ ${b.label})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title);
  }
}

export class CompareContentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  static readonly scheme = 'git-branches';

  private readonly changeEmitter = new vscode.EventEmitter<vscode.Uri>();
  private readonly warned = new Set<string>();
  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly runner: GitRunner,
    private readonly log: Log
  ) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const payload = decodePayload(uri.query);
    if (!payload) {
      return '';
    }

    const shown = await this.runner
      .runBuffer(payload.root, ['show', `${payload.ref}:${payload.path}`])
      .catch(() => undefined);

    if (!shown) {
      return '';
    }

    if (shown.stdout.includes(0)) {
      const key = `${payload.root}:${payload.path}`;
      if (!this.warned.has(key)) {
        this.warned.add(key);
        void vscode.window.showWarningMessage(`Бинарный файл: ${payload.path}. Diff недоступен.`);
      }
      return '';
    }

    return shown.stdout.toString('utf8');
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}

function contentUri(root: string, ref: string, filePath: string): vscode.Uri {
  const payload: ContentPayload = { root, ref, path: filePath };
  const query = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return vscode.Uri.from({
    scheme: CompareContentProvider.scheme,
    path: '/' + filePath.replace(/\\/g, '/'),
    query
  });
}

function decodePayload(query: string): ContentPayload | undefined {
  try {
    const value = JSON.parse(Buffer.from(query, 'base64url').toString('utf8')) as Partial<ContentPayload>;
    if (typeof value.root === 'string' && typeof value.ref === 'string' && typeof value.path === 'string') {
      return value as ContentPayload;
    }
  } catch {
    // Ignore malformed URIs.
  }
  return undefined;
}

function statusLabel(status: string): string {
  switch (status) {
    case 'A':
      return 'добавлен';
    case 'M':
      return 'изменён';
    case 'D':
      return 'удалён';
    case 'R':
      return 'переименован';
    case 'C':
      return 'скопирован';
    case 'T':
      return 'тип изменён';
    case 'U':
      return 'не слит';
    default:
      return status;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
