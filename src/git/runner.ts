import { execFile } from 'node:child_process';

export interface GitLogger {
  command(root: string, args: readonly string[]): void;
  output(text: string): void;
}

export interface GitResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface GitBufferResult {
  stdout: Buffer;
  stderr: string;
  exitCode: number;
}

export interface GitTryResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export interface RunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const LOGGED_STDOUT = new Set(['fetch', 'push', 'pull', 'merge', 'checkout', 'switch']);

export class GitError extends Error {
  constructor(
    message: string,
    readonly args: readonly string[],
    readonly stdout: string,
    readonly stderr: string,
    readonly exitCode: number | null,
    readonly timedOut = false
  ) {
    super(message);
    this.name = 'GitError';
  }
}

export class GitAbortError extends Error {
  constructor() {
    super('Операция отменена');
    this.name = 'GitAbortError';
  }
}

export function isGitAbortError(error: unknown): boolean {
  return error instanceof GitAbortError || (error instanceof Error && error.name === 'AbortError');
}

export class GitRunner {
  constructor(private readonly logger?: GitLogger) {}

  async run(root: string, args: readonly string[], options: RunOptions = {}): Promise<GitResult> {
    const result = await this.exec(root, args, options);
    return {
      stdout: result.stdout.toString('utf8'),
      stderr: result.stderr,
      exitCode: result.exitCode
    };
  }

  async runBuffer(root: string, args: readonly string[], options: RunOptions = {}): Promise<GitBufferResult> {
    const result = await this.exec(root, args, options);
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode
    };
  }

  async tryRun(root: string, args: readonly string[], options: RunOptions = {}): Promise<GitTryResult> {
    try {
      const result = await this.run(root, args, options);
      return { ok: true, stdout: result.stdout, stderr: result.stderr, exitCode: 0 };
    } catch (error) {
      if (error instanceof GitError) {
        return { ok: false, stdout: error.stdout, stderr: error.stderr, exitCode: error.exitCode };
      }
      throw error;
    }
  }

  private exec(
    root: string,
    args: readonly string[],
    options: RunOptions
  ): Promise<{ stdout: Buffer; stderr: string; exitCode: number }> {
    this.logger?.command(root, args);

    return new Promise((resolve, reject) => {
      execFile(
        'git',
        ['-C', root, ...args],
        {
          cwd: root,
          windowsHide: true,
          maxBuffer: MAX_BUFFER,
          timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          encoding: 'buffer' as const,
          signal: options.signal,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GIT_OPTIONAL_LOCKS: '0',
            LC_ALL: 'C'
          }
        },
        (error, stdout, stderr) => {
          const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? '');
          const err = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr ?? '');

          if (error) {
            if (options.signal?.aborted || error.name === 'AbortError') {
              reject(new GitAbortError());
              return;
            }

            const timedOut = Boolean(error.killed && !options.signal?.aborted);
            const exitCode = typeof error.code === 'number' ? error.code : null;
            const text = chooseErrorText(err, out.toString('utf8'), exitCode, timedOut);

            this.logger?.output(err.trim() ? err : '');
            if (out.length > 0) {
              this.logger?.output(truncate(out.toString('utf8')));
            }

            reject(new GitError(text, args, out.toString('utf8'), err, exitCode, timedOut));
            return;
          }

          if (err.trim()) {
            this.logger?.output(err);
          }
          if (LOGGED_STDOUT.has(args[0] ?? '') && out.length > 0) {
            this.logger?.output(truncate(out.toString('utf8')));
          }

          resolve({ stdout: out, stderr: err, exitCode: 0 });
        }
      );
    });
  }
}

function chooseErrorText(stderr: string, stdout: string, exitCode: number | null, timedOut: boolean): string {
  if (timedOut) {
    return 'Git не ответил за отведённое время';
  }

  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('hint:'));

  const fallback = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const text = lines[0] ?? fallback[0];
  if (text) {
    return text.length > 300 ? text.slice(0, 300) + '…' : text;
  }
  return exitCode === null ? 'Не удалось выполнить git' : `git завершился с кодом ${exitCode}`;
}

function truncate(value: string): string {
  return value.length > 20_000 ? value.slice(0, 20_000) + '\n… вывод обрезан' : value;
}
