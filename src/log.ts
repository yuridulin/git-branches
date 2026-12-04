import * as vscode from 'vscode';
import { GitError, GitLogger } from './git/runner';

export class Log implements GitLogger, vscode.Disposable {
  private readonly channel: vscode.OutputChannel;
  private disposed = false;

  constructor() {
    this.channel = vscode.window.createOutputChannel('Git Branches');
  }

  command(root: string, args: readonly string[]): void {
    this.appendLine(`[${root}] git ${args.map(quoteArg).join(' ')}`);
  }

  output(text: string): void {
    const trimmed = text.replace(/\s+$/, '');
    if (trimmed) {
      this.appendLine(trimmed);
    }
  }

  info(message: string): void {
    this.appendLine(`[info] ${message}`);
  }

  error(context: string, error?: unknown): void {
    this.appendLine(`[error] ${context}`);
    if (error instanceof GitError) {
      this.appendLine(`  команда: git ${error.args.map(quoteArg).join(' ')}`);
      if (error.stdout.trim()) {
        this.appendLine('  stdout:');
        this.appendLine(error.stdout.replace(/\s+$/, ''));
      }
      if (error.stderr.trim()) {
        this.appendLine('  stderr:');
        this.appendLine(error.stderr.replace(/\s+$/, ''));
      }
      return;
    }
    if (error instanceof Error) {
      this.appendLine(error.stack ?? error.message);
      return;
    }
    if (error !== undefined) {
      this.appendLine(String(error));
    }
  }

  show(): void {
    this.channel.show(true);
  }

  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.channel.dispose();
    }
  }

  private appendLine(text: string): void {
    if (!this.disposed) {
      this.channel.appendLine(text);
    }
  }
}

function quoteArg(arg: string): string {
  return /\s/.test(arg) || arg.length === 0 ? JSON.stringify(arg) : arg;
}
