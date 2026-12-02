import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Command, CommanderError, Option } from 'commander';
import { editItem, getItem, getTemplate, OpError, runOp } from './op.js';
import {
  builtInsFromTemplate,
  describeLayout,
  getNamedSections,
  hasPasskey,
  isSameOrder,
  SECTION_MODE_DESCRIPTIONS,
  SECTION_MODES,
  sortItem,
  templateNameForCategory,
  type SectionMode,
} from './sort.js';
import type { OpRunner, Section } from './types.js';

export const EXIT = { OK: 0, ERROR: 1, USAGE: 2 } as const;

/** npm package and command name. `op-sort` is installed as a short alias. */
export const CLI_NAME = 'onepassword-sort';

interface Writer {
  write(text: string): unknown;
}

export type AskSectionMode = (
  sections: Section[],
  io: { input: NodeJS.ReadableStream; output: Writer },
) => Promise<SectionMode>;

/** Everything the CLI talks to, injectable so the flow can be tested without `op` or a terminal. */
export interface CliDeps {
  run?: OpRunner;
  stdin?: NodeJS.ReadableStream;
  stdout?: Writer;
  stderr?: Writer;
  isInteractive?: boolean;
  ask?: AskSectionMode;
}

interface Options {
  account?: string;
  vault?: string;
  sections?: SectionMode;
  dryRun?: boolean;
}

function readVersion(): string {
  // Compiled to dist/src/cli.js, so package.json is two levels up.
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

const quoteList = (sections: Section[]) => sections.map((s) => `"${s.label}"`).join(', ');

export const askSectionMode: AskSectionMode = async (sections, { input, output }) => {
  const rl = createInterface({ input, output: output as NodeJS.WritableStream });
  try {
    output.write(
      `\nThis item has ${sections.length} named section(s): ${quoteList(sections)}\n` +
        'How do you want to sort it?\n' +
        `  1) ${SECTION_MODE_DESCRIPTIONS.remove}\n` +
        '     (op://vault/item/<section>/<field> references will need the section removed)\n' +
        `  2) ${SECTION_MODE_DESCRIPTIONS.sort}\n` +
        `  3) ${SECTION_MODE_DESCRIPTIONS.skip}\n`,
    );
    for (;;) {
      const answer = (await rl.question('Choose 1, 2 or 3 [3]: ')).trim().toLowerCase();
      if (answer === '1' || answer === 'remove') return 'remove';
      if (answer === '2' || answer === 'sort') return 'sort';
      if (answer === '' || answer === '3' || answer === 'skip') return 'skip';
      output.write('Please answer 1, 2 or 3.\n');
    }
  } finally {
    rl.close();
  }
};

function createProgram(stdout: Writer, stderr: Writer): Command {
  return new Command()
    .name(CLI_NAME)
    .description('Sort the fields inside a 1Password item alphabetically, in place.')
    .version(readVersion(), '-v, --version', 'show the version')
    .helpOption('-h, --help', 'show this help')
    .argument('<item>', "the item's name, ID or sharing link")
    .option('--account <account>', '1Password account to use (sign-in address, email or ID)')
    .option('--vault <vault>', 'vault to look the item up in (name or ID)')
    .addOption(
      new Option('--sections <mode>', 'what to do when the item has named sections, without asking').choices(
        SECTION_MODES,
      ),
    )
    .option('-n, --dry-run', 'show the new order without changing the item')
    .addHelpText(
      'after',
      '\nSection modes:\n' +
        SECTION_MODES.map((m) => `  ${m.padEnd(8)}${SECTION_MODE_DESCRIPTIONS[m]}`).join('\n') +
        '\n\nWithout --sections you are asked in an interactive terminal; in scripts it is required\n' +
        'for items that have sections.\n\n' +
        'Examples:\n' +
        `  npx ${CLI_NAME} "my item"\n` +
        `  npx ${CLI_NAME} "my item" --account my.1password.com --vault Shared\n` +
        `  npx ${CLI_NAME} "my item" --sections sort --dry-run\n\n` +
        `When installed globally (npm i -g ${CLI_NAME}), it is also available as op-sort.\n\n` +
        'Requires the 1Password CLI (op) v2: https://developer.1password.com/docs/cli/get-started/',
    )
    .showHelpAfterError(`(run ${CLI_NAME} --help for usage)`)
    .configureOutput({ writeOut: (s) => void stdout.write(s), writeErr: (s) => void stderr.write(s) })
    .exitOverride();
}

/** Runs the CLI and resolves with the process exit code. */
export async function main(argv: string[] = process.argv.slice(2), deps: CliDeps = {}): Promise<number> {
  const {
    run = runOp,
    stdin = process.stdin,
    stdout = process.stdout,
    stderr = process.stderr,
    isInteractive = Boolean(process.stdin.isTTY),
    ask = askSectionMode,
  } = deps;
  const log = (msg = '') => void stdout.write(`${msg}\n`);
  const warn = (msg = '') => void stderr.write(`${msg}\n`);

  let exitCode: number = EXIT.OK;
  const program = createProgram(stdout, stderr).action(async (itemName: string, options: Options) => {
    exitCode = await sortCommand(itemName, options);
  });

  async function sortCommand(itemName: string, { account, vault, sections: forcedMode, dryRun }: Options) {
    const item = await getItem(itemName, { account, vault }, run);
    log(`Item: ${item.title}${item.vault?.name ? ` (vault "${item.vault.name}")` : ''}`);

    if (hasPasskey(item)) {
      warn(`${CLI_NAME}: this item contains a passkey. Editing it with the 1Password CLI would overwrite the passkey, so it was left unchanged.`);
      return EXIT.ERROR;
    }

    const builtIns = builtInsFromTemplate(await getTemplate(templateNameForCategory(item.category), account, run));

    let mode: SectionMode = 'sort';
    const namedSections = getNamedSections(item, builtIns);
    if (namedSections.length > 0) {
      if (forcedMode) {
        mode = forcedMode;
      } else if (isInteractive) {
        mode = await ask(namedSections, { input: stdin, output: stderr });
      } else {
        warn(
          `${CLI_NAME}: this item has named sections (${quoteList(namedSections)}).\n` +
            `Run in an interactive terminal to choose, or pass --sections ${SECTION_MODES.join('|')}.`,
        );
        return EXIT.USAGE;
      }
    }

    if (mode === 'skip') {
      log('Not sorting. The item was left unchanged.');
      return EXIT.OK;
    }

    const sorted = sortItem(item, mode, builtIns);
    if (isSameOrder(item, sorted)) {
      log('Already sorted. Nothing to do.');
      return EXIT.OK;
    }

    log(`New order:\n${describeLayout(sorted, builtIns)}`);
    if (dryRun) {
      log('\nDry run: the item was not changed.');
      return EXIT.OK;
    }

    const result = await editItem(sorted, account, run);

    // Read the item back to make sure 1Password actually stored the new order.
    const saved = await getItem(item.id, { account, vault: item.vault?.id }, run);
    if (!isSameOrder(saved, sorted)) {
      warn(
        `${CLI_NAME}: 1Password accepted the edit${result?.version ? ` (version ${result.version})` : ''}, ` +
          'but the stored field order does not match the sorted order. Please report this, with your op version (op --version).',
      );
      return EXIT.ERROR;
    }

    log(`\nSorted "${item.title}"${saved.version ? ` (now version ${saved.version})` : ''}.`);
    return EXIT.OK;
  }

  try {
    await program.parseAsync(argv, { from: 'user' });
    return exitCode;
  } catch (err) {
    if (err instanceof CommanderError) {
      // --help and --version also end up here, with exit code 0.
      return err.exitCode === 0 ? EXIT.OK : EXIT.USAGE;
    }
    if (err instanceof OpError) {
      warn(`${CLI_NAME}: ${err.message}`);
      if (/more than one item matches/i.test(err.message)) {
        warn('Tip: use --vault to pick the vault, or pass the item ID instead of its name.');
      }
      return EXIT.ERROR;
    }
    throw err;
  }
}
