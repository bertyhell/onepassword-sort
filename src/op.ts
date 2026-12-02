// Thin wrapper around the 1Password CLI (`op`).
//
// We always spawn without a shell and pass arguments as an array, so item names
// with spaces or quotes work on Windows, macOS and Linux alike.
//
// Item edits use `op item edit --template <file>`. Piping the JSON over stdin is
// not an option: Node gives child processes a socket (not a FIFO) as stdin on
// macOS/Linux, which `op` does not treat as piped input — it silently saves the
// item unchanged. The template file lives in a fresh private temp directory
// (0700 dir, 0600 file) and is removed as soon as `op` exits, or on Ctrl+C.

import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Item, OpRunner, Template } from './types.js';

export class OpError extends Error {
  readonly code: number | string | undefined;

  constructor(message: string, code?: number | string) {
    super(message);
    this.name = 'OpError';
    this.code = code;
  }
}

/** Runs `op` (or `$OP_SORT_OP_BIN`) and resolves with its stdout. */
export const runOp: OpRunner = (args) => {
  const bin = process.env['OP_SORT_OP_BIN'] || 'op';
  return new Promise((resolve, reject) => {
    // stdin is ignored so `op` never mistakes it for a piped template.
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => stdout.push(d));
    child.stderr.on('data', (d: Buffer) => stderr.push(d));
    child.on('error', (err: NodeJS.ErrnoException) => reject(toSpawnError(err, bin)));
    child.on('close', (code) => {
      const out = Buffer.concat(stdout).toString('utf8');
      const err = Buffer.concat(stderr).toString('utf8').trim();
      if (code === 0) resolve(out);
      else reject(new OpError(cleanOpMessage(err) || `op exited with code ${code}`, code ?? undefined));
    });
  });
};

function toSpawnError(err: NodeJS.ErrnoException, bin: string): OpError {
  if (err.code === 'ENOENT') {
    return new OpError(
      `Could not find the 1Password CLI ("${bin}"). Install it and make sure it is on your PATH: ` +
        'https://developer.1password.com/docs/cli/get-started/',
      'ENOENT',
    );
  }
  return new OpError(err.message, err.code);
}

// op prints e.g. "[ERROR] 2026/12/02 11:06:18 more than one item matches ..."
function cleanOpMessage(stderr: string): string {
  return stderr
    .split(/\r?\n/)
    .map((line) => line.replace(/^\[ERROR\]\s+\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}\s+/, ''))
    .join('\n')
    .trim();
}

export interface Scope {
  account?: string | undefined;
  vault?: string | undefined;
}

function scopeArgs({ account, vault }: Scope = {}): string[] {
  const args: string[] = [];
  if (account) args.push('--account', account);
  if (vault) args.push('--vault', vault);
  return args;
}

function parseJson<T>(out: string, command: string): T {
  try {
    return JSON.parse(out) as T;
  } catch {
    throw new OpError(`Unexpected output from "op ${command}" (expected JSON).`);
  }
}

/** Fetches an item (by name, id or sharing link) as JSON. */
export async function getItem(item: string, scope: Scope, run: OpRunner = runOp): Promise<Item> {
  return parseJson<Item>(await run(['item', 'get', item, '--format', 'json', ...scopeArgs(scope)]), 'item get');
}

/**
 * Fetches the category template (lists the built-in fields and sections).
 * Resolves with undefined when the category has no template (e.g. CUSTOM items).
 */
export async function getTemplate(
  templateName: string,
  account: string | undefined,
  run: OpRunner = runOp,
): Promise<Template | undefined> {
  if (!templateName) return undefined;
  try {
    return JSON.parse(await run(['item', 'template', 'get', templateName, ...scopeArgs({ account })])) as Template;
  } catch {
    return undefined;
  }
}

/**
 * Runs `fn(path)` with `content` written to a private temp file, and always
 * removes the file afterwards (also on SIGINT/SIGTERM).
 */
export async function withPrivateTempFile<T>(content: string, fn: (path: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'op-sort-'));
  const onSignal = (signal: NodeJS.Signals) => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    const file = join(dir, 'item.json');
    await writeFile(file, content, { mode: 0o600, flag: 'wx' });
    return await fn(file);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await rm(dir, { recursive: true, force: true });
  }
}

/** Replaces an item with the given JSON (via a temporary `--template` file). */
export async function editItem(item: Item, account: string | undefined, run: OpRunner = runOp): Promise<Item | undefined> {
  return withPrivateTempFile(JSON.stringify(item), async (file) => {
    const args = ['item', 'edit', item.id, '--template', file, '--format', 'json'];
    const out = await run([...args, ...scopeArgs({ account, vault: item.vault?.id })]);
    try {
      return JSON.parse(out) as Item;
    } catch {
      return undefined;
    }
  });
}
