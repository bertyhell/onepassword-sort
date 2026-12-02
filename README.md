# onepassword-sort

Sort the fields inside a 1Password item alphabetically, in place.

```bash
npx onepassword-sort "my item name"
```

Installed globally (`npm i -g onepassword-sort`), it is also available under
the short name `op-sort`.

Works on Windows, macOS and Linux. Needs Node.js and the
[1Password CLI](https://developer.1password.com/docs/cli/get-started/).

## Requirements

- Node.js 22.12 or newer
- 1Password CLI (`op`) v2, signed in (or connected to the 1Password desktop app)

## Usage

```
Usage: onepassword-sort [options] <item>

Arguments:
  item                 the item's name, ID or sharing link

Options:
  -v, --version        show the version
  --account <account>  1Password account to use (sign-in address, email or ID)
  --vault <vault>      vault to look the item up in (name or ID)
  --sections <mode>    what to do when the item has named sections, without
                       asking (choices: "remove", "sort", "skip")
  -n, --dry-run        show the new order without changing the item
  -h, --help           show this help
```

Examples:

```bash
# Pick the account when you are signed in to more than one
npx onepassword-sort "AWS root" --account my.1password.com

# Two items with the same name in different vaults? Pick the vault (or pass the item ID)
npx onepassword-sort "AWS root" --vault Shared

# Preview first
npx onepassword-sort "AWS root" --dry-run

# Scripts / CI: decide up front what happens with sections
npx onepassword-sort "AWS root" --sections sort
```

## What gets sorted

- **Custom fields** are sorted by label: case-insensitive and number-aware,
  so `alpha, Bravo, item 2, item 10`.
- **Built-in fields** of the item's category (username, password, notes,
  credential, …) stay where they are, above the custom fields. They are looked
  up from the category template (`op item template get`).
- **Built-in sections**, such as *Address* on an Identity or *Contact
  Information* on a Credit Card, are kept. Custom fields you added inside them
  are sorted after the built-in ones.
- Field IDs are kept, so values, history and `op://` references to unsectioned
  fields keep working.
- If the item is already sorted, nothing is written.

### Items with sections

If the item has sections you created, onepassword-sort warns you and asks what to do:

1. **Remove sections and sort.** All fields go into one list, sorted.
   `op://vault/item/<section>/<field>` references then need the section part removed.
2. **Sort sections by title, and sort the fields inside each section.**
3. **Do not sort.**

Pass `--sections remove|sort|skip` to choose without being asked. Without a
terminal (scripts, CI), `--sections` is required for items that have sections.

## How it works and what to know

onepassword-sort reads the item with `op item get --format json`, reorders the fields,
and writes it back with `op item edit --template <file>`. It then reads the item
again to confirm 1Password stored the new order.

- **Temporary file.** `op` only accepts a full item through a template file
  (piping it from Node does not work, because Node gives child processes a
  socket instead of a pipe). The item JSON, secrets included, is written to a
  new private temp directory (only your user can read it) and deleted as soon
  as `op` finishes, also on Ctrl+C. This is the same flow
  `op item edit --help` describes.
- **Passkeys.** 1Password warns that template edits overwrite passkeys.
  onepassword-sort refuses to edit items where it detects a passkey. Detection is best
  effort, so don't run it on items that hold a passkey.
- **Section order.** `op` always lists sections alphabetically, whatever order
  they are stored in, so the CLI can't confirm the stored section order.
  Check the 1Password app if section order matters to you.
- Every edit creates a new item version, so you can restore the previous one
  from the item's history in the 1Password app.

## Development

Written in TypeScript and compiled to `dist/` with `tsc`. The only runtime
dependency is [commander](https://github.com/tj/commander.js) for argument
parsing and help.

```bash
npm install
npm run build         # compile to dist/
npm test              # build + unit tests (no 1Password needed)
npm run typecheck
node dist/bin/op-sort.js "my item" --dry-run
```

`OP_SORT_OP_BIN` overrides the `op` binary that is called.

### Try the package before publishing

```bash
npm pack                                               # builds onepassword-sort-<version>.tgz
npx ./onepassword-sort-1.0.0.tgz "my item" --dry-run   # runs it like `npx onepassword-sort` would
```

Or `npm link` to get global `onepassword-sort` and `op-sort` commands that point
at this folder (re-run `npm run build` after changes; `npm unlink -g onepassword-sort`
to undo).

### Publishing to npm

```bash
npm login                      # once
npm run release -- --dry-run   # test + show what would be published; bumps nothing
npm run release -- --no-bump   # publish the current version as is (use this for the first 1.0.0)
npm run release                # patch: 1.0.0 -> 1.0.1
npm run release -- minor       # 1.0.0 -> 1.1.0
npm run release -- major       # 1.0.0 -> 2.0.0
```

`npm run release` (in `scripts/release.ts`; needs Node 22.18+ to run the
TypeScript directly):

1. checks you are logged in to npm (and, in a git repo, that the working tree is clean)
2. runs the tests
3. bumps the version in `package.json` and `package-lock.json` with
   [bump-package-versions](https://www.npmjs.com/package/bump-package-versions)
   (skipped with `--no-bump`)
4. builds and publishes with `npm publish --access public`
5. in a git repo: commits the version bump and tags it `v<version>` (with
   `--no-bump` there is nothing to commit, so it only tags). Push with
   `git push --follow-tags`.

### CI

`.github/workflows/ci.yml` runs the typecheck and tests on Ubuntu, macOS and
Windows with Node 22, 24 and 26. It packs the package and runs the packed CLI,
the way `npx` would.

## License

MIT
