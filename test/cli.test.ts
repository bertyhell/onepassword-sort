import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { main, type AskSectionMode } from '../src/cli.js';
import { OpError } from '../src/op.js';
import type { Item } from '../src/types.js';
import { apiCredentialItem, plainItem, sectionedItem, templates } from './fixtures.js';

function sink() {
  let text = '';
  return {
    write: (s: string) => (text += s),
    get text() {
      return text;
    },
  };
}

interface FakeOpOptions {
  getError?: Error;
  /** Accept the edit and bump the version, but keep the old order (what op does when it never sees the template). */
  ignoreEdits?: boolean;
  editError?: Error;
}

interface Call {
  args: string[];
  input?: Item;
}

/**
 * Stateful fake `op`: `item get` returns the stored item, `item edit --template <file>`
 * reads the file (at call time, like op does) and stores it.
 */
function fakeOp(item: Item, { getError, ignoreEdits = false, editError }: FakeOpOptions = {}) {
  let stored = structuredClone(item);
  const calls: Call[] = [];
  const templateCalls: string[][] = [];
  const templateFiles: string[] = [];
  const run = async (args: string[]): Promise<string> => {
    if (args[1] === 'template') {
      templateCalls.push(args);
      const template = templates[args[3] ?? ''];
      if (!template) throw new OpError(`"${args[3]}" isn't an available template type.`);
      return JSON.stringify(template);
    }
    if (args[1] === 'get') {
      calls.push({ args });
      if (getError) throw getError;
      return JSON.stringify(stored);
    }
    if (args[1] === 'edit') {
      const file = args[args.indexOf('--template') + 1] ?? '';
      templateFiles.push(file);
      const input = JSON.parse(readFileSync(file, 'utf8')) as Item;
      calls.push({ args, input });
      if (editError) throw editError;
      stored = { ...(ignoreEdits ? stored : input), version: (stored.version ?? 0) + 1 };
      return JSON.stringify(stored);
    }
    throw new Error(`unexpected op call: ${args.join(' ')}`);
  };
  return { run, calls, templateCalls, templateFiles };
}

interface RunOptions extends FakeOpOptions {
  item: Item;
  isInteractive?: boolean;
  ask?: AskSectionMode;
}

async function runCli(argv: string[], { item, isInteractive = false, ask, ...opOptions }: RunOptions) {
  const op = fakeOp(item, opOptions);
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { run: op.run, stdout, stderr, isInteractive, ...(ask ? { ask } : {}) });
  return { ...op, code, out: stdout.text, err: stderr.text };
}

const edits = (calls: Call[]) => calls.filter((c) => c.args[1] === 'edit');
const editedLabels = (calls: Call[]) => (edits(calls)[0]?.input?.fields ?? []).map((f) => f.label);

test('sorts a plain item, writes it back by id and verifies it', async () => {
  const { code, calls, out, templateFiles } = await runCli(['op-sort test'], { item: plainItem() });
  assert.equal(code, 0);
  assert.equal(calls.length, 3, 'get, edit, get (verify)');
  assert.deepEqual(calls[0]?.args, ['item', 'get', 'op-sort test', '--format', 'json']);
  assert.deepEqual(calls[1]?.args, ['item', 'edit', 'item1', '--template', templateFiles[0], '--format', 'json', '--vault', 'vault1']);
  assert.deepEqual(calls[2]?.args, ['item', 'get', 'item1', '--format', 'json', '--vault', 'vault1']);
  assert.deepEqual(editedLabels(calls).slice(3), ['alpha', 'Bravo', 'delta', 'echo', 'item 2', 'item 10', 'zulu']);
  assert.match(out, /now version 2/);
});

test('passes --account and --vault through to op', async () => {
  const { calls, templateCalls } = await runCli(['x', '--account', 'my.1password.com', '--vault', 'Shared'], {
    item: plainItem(),
  });
  assert.deepEqual(calls[0]?.args, ['item', 'get', 'x', '--format', 'json', '--account', 'my.1password.com', '--vault', 'Shared']);
  assert.deepEqual(calls[1]?.args.slice(7), ['--account', 'my.1password.com', '--vault', 'vault1']);
  assert.deepEqual(templateCalls[0], ['item', 'template', 'get', 'login', '--account', 'my.1password.com']);
});

test('--dry-run does not edit', async () => {
  const { code, calls, out } = await runCli(['x', '--dry-run'], { item: plainItem() });
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.match(out, /Dry run/);
});

test('already sorted item is not written', async () => {
  const first = await runCli(['x'], { item: plainItem() });
  const sorted = edits(first.calls)[0]?.input;
  assert.ok(sorted);
  const { code, calls, out } = await runCli(['x'], { item: sorted });
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.match(out, /Already sorted/);
});

test('named sections without --sections fail in a non-interactive shell', async () => {
  const { code, calls, err } = await runCli(['x'], { item: sectionedItem() });
  assert.equal(code, 2);
  assert.equal(calls.length, 1);
  assert.match(err, /--sections remove\|sort\|skip/);
});

test('named sections prompt in an interactive shell', async () => {
  let asked: (string | undefined)[] = [];
  const ask: AskSectionMode = async (sections) => {
    asked = sections.map((s) => s.label);
    return 'sort';
  };
  const { code, calls } = await runCli(['x'], { item: sectionedItem(), isInteractive: true, ask });
  assert.equal(code, 0);
  assert.deepEqual(asked, ['Servers', 'Alpha Section']);
  assert.equal(edits(calls).length, 1);
});

test('--sections forces the choice without prompting', async () => {
  const ask: AskSectionMode = async () => assert.fail('should not prompt');
  for (const [mode, expectedEdits] of [['remove', 1], ['sort', 1], ['skip', 0]] as const) {
    const { code, calls } = await runCli(['x', '--sections', mode], { item: sectionedItem(), isInteractive: true, ask });
    assert.equal(code, 0, mode);
    assert.equal(edits(calls).length, expectedEdits, mode);
  }
});

test('--sections remove drops named sections', async () => {
  const { calls } = await runCli(['x', '--sections', 'remove'], { item: sectionedItem() });
  assert.deepEqual(edits(calls)[0]?.input?.sections, [{ id: 'Section_default' }]);
});

test('rejects invalid usage with exit code 2', async () => {
  for (const argv of [[], ['a', 'b'], ['a', '--sections', 'nope'], ['a', '--unknown']]) {
    const { code, calls, err } = await runCli(argv, { item: plainItem() });
    assert.equal(code, 2, argv.join(' '));
    assert.equal(calls.length, 0);
    assert.match(err, /error:/);
  }
});

test('--help and --version exit 0 without calling op', async () => {
  const help = await runCli(['--help'], { item: plainItem() });
  assert.equal(help.code, 0);
  assert.match(help.out, /Usage: onepassword-sort \[options\] <item>/);
  assert.match(help.out, /--account <account>/);
  assert.match(help.out, /--sections <mode>/);
  const version = await runCli(['--version'], { item: plainItem() });
  assert.equal(version.code, 0);
  assert.match(version.out, /^\d+\.\d+\.\d+/);
  assert.equal(help.calls.length + version.calls.length, 0);
});

test('refuses items with passkeys', async () => {
  const item = plainItem();
  item.fields?.push({ id: 'pk', type: 'PASSKEY', label: 'passkey' });
  const { code, calls, err } = await runCli(['x'], { item });
  assert.equal(code, 1);
  assert.equal(calls.length, 1);
  assert.match(err, /passkey/);
});

test('reports op errors with a hint for ambiguous names', async () => {
  const getError = new OpError('More than one item matches "x". Try again and specify the item by its ID');
  const { code, err } = await runCli(['x'], { item: plainItem(), getError });
  assert.equal(code, 1);
  assert.match(err, /More than one item matches/);
  assert.match(err, /--vault/);
});

test('sorts top-level custom fields of an API Credential (template lookup by category)', async () => {
  const { code, calls, templateCalls } = await runCli(['x', '--vault', 'Shared'], { item: apiCredentialItem() });
  assert.equal(code, 0);
  assert.equal(templateCalls[0]?.[3], 'api credential');
  assert.deepEqual(editedLabels(calls), [
    'notesPlain', 'username', 'credential', 'type', 'valid from', 'hostname',
    'alpha', 'Bravo', 'item 2', 'item 10', 'zulu',
  ]);
});

test('falls back to the heuristic when the category has no template', async () => {
  const { code, calls } = await runCli(['x'], { item: { ...plainItem(), category: 'CUSTOM' } });
  assert.equal(code, 0);
  assert.deepEqual(editedLabels(calls).slice(0, 3), ['username', 'password', 'notesPlain']);
});

test('the temporary template file is removed after editing', async () => {
  const { code, templateFiles } = await runCli(['x'], { item: plainItem() });
  assert.equal(code, 0);
  assert.equal(templateFiles.length, 1);
  assert.equal(existsSync(templateFiles[0] ?? ''), false);
});

test('the temporary template file is removed when the edit fails', async () => {
  const { code, templateFiles, err } = await runCli(['x'], { item: plainItem(), editError: new OpError('boom') });
  assert.equal(code, 1);
  assert.match(err, /boom/);
  assert.equal(existsSync(templateFiles[0] ?? ''), false);
});

test('fails loudly when op accepts the edit but does not store the new order', async () => {
  const { code, err, out } = await runCli(['x'], { item: plainItem(), ignoreEdits: true });
  assert.equal(code, 1);
  assert.match(err, /does not match the sorted order/);
  assert.doesNotMatch(out, /Sorted "/);
});
