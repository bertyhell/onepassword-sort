// Bump the version and publish the package to npm.
//
//   npm run release              # patch: 1.0.0 -> 1.0.1
//   npm run release -- minor     # 1.0.0 -> 1.1.0
//   npm run release -- major     # 1.0.0 -> 2.0.0
//   npm run release -- --no-bump # publish the current version as is (e.g. the first 1.0.0)
//   npm run release -- --dry-run # test + pack, no bump, no publish
//
// Steps: check npm login -> test -> bump (bump-package-versions) -> publish
// (prepack builds dist/) -> commit + tag in git, if this is a git repo.
// Runs directly with Node's built-in TypeScript support (Node >= 22.18).

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PARTS = ['patch', 'minor', 'major'];

const FLAGS = ['--dry-run', '--no-bump'];

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const noBump = args.includes('--no-bump');
const unknownFlag = args.find((a) => a.startsWith('-') && !FLAGS.includes(a));
const partArg = args.find((a) => !a.startsWith('-'));
const part = partArg ?? 'patch';

if (unknownFlag) {
  console.error(`Unknown option "${unknownFlag}". Use: ${FLAGS.join(', ')}.`);
  process.exit(2);
}
if (!PARTS.includes(part)) {
  console.error(`Unknown version part "${part}". Use one of: ${PARTS.join(', ')}.`);
  process.exit(2);
}
if (noBump && partArg) {
  console.error(`--no-bump publishes the current version, so it can't be combined with "${partArg}".`);
  process.exit(2);
}

// npm and npx are .cmd shims on Windows, which can only be started through a shell.
// The shell does not quote arguments, so only use it for those (whose arguments
// here never contain spaces) and spawn everything else, like git, directly.
const needsShell = (command: string) => process.platform === 'win32' && (command === 'npm' || command === 'npx');

/** Runs a command, streaming its output. Exits the script when it fails. */
function run(command: string, commandArgs: string[], { allowFailure = false } = {}): boolean {
  console.log(`\n> ${command} ${commandArgs.join(' ')}`);
  const result = spawnSync(command, commandArgs, { stdio: 'inherit', shell: needsShell(command) });
  const ok = result.status === 0;
  if (!ok && !allowFailure) {
    console.error(`\n"${command} ${commandArgs.join(' ')}" failed. Stopping.`);
    process.exit(result.status ?? 1);
  }
  return ok;
}

function quiet(command: string, commandArgs: string[]): { ok: boolean; out: string } {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', shell: needsShell(command) });
  return { ok: result.status === 0, out: (result.stdout ?? '').trim() };
}

const readPackage = () =>
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string };
const readVersion = (): string => readPackage().version;

if (dryRun) {
  run('npm', ['test']);
  run('npm', ['publish', '--dry-run', '--access', 'public']);
  console.log(`\nDry run done. Nothing was bumped or published (current version ${readVersion()}).`);
  process.exit(0);
}

// Fail before touching the version if publishing can't work anyway.
const whoami = quiet('npm', ['whoami']);
if (!whoami.ok) {
  console.error('You are not logged in to npm. Run "npm login" first.');
  process.exit(1);
}
console.log(`Publishing as npm user "${whoami.out}".`);

const inGit = quiet('git', ['rev-parse', '--is-inside-work-tree']).out === 'true';
if (inGit && quiet('git', ['status', '--porcelain']).out !== '') {
  console.error('Your git working tree has uncommitted changes. Commit or stash them first.');
  process.exit(1);
}

run('npm', ['test']);

const previous = readVersion();
if (noBump) {
  console.log(`\nPublishing the current version ${previous} without bumping.`);
} else {
  run('npx', ['--no-install', 'bump-package-versions', `--part=${part}`, './package.json']);
}
const version = readVersion();
if (!noBump) console.log(`\nVersion ${previous} -> ${version}`);

if (!run('npm', ['publish', '--access', 'public'], { allowFailure: true })) {
  console.error(
    noBump
      ? '\nPublishing failed. Nothing was changed; fix the problem and run the release again.'
      : `\nPublishing failed. package.json is now at ${version}; fix the problem and run "npm publish --access public",` +
          ' or revert the version change.',
  );
  process.exit(1);
}

if (inGit) {
  if (!noBump) {
    run('git', ['add', 'package.json', 'package-lock.json']);
    run('git', ['commit', '-m', `chore: release v${version}`]);
  }
  run('git', ['tag', `v${version}`]);
  console.log(`\n${noBump ? 'Tagged' : 'Committed and tagged'}. Push with: git push --follow-tags`);
}

const { name } = readPackage();
console.log(`\nPublished ${name}@${version}. Try it: npx ${name}@${version} --help`);
