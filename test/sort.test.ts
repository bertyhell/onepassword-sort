import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  builtInsFromTemplate,
  compareLabels,
  hasNamedSections,
  hasPasskey,
  isSameOrder,
  isSectionMode,
  sortItem,
  templateNameForCategory,
  type BuiltIns,
} from '../src/sort.js';
import { apiCredentialItem, fid, identityItem, labels, plainItem, sectionedItem, templates } from './fixtures.js';

const LOGIN = builtInsFromTemplate(templates['login']);
const API = builtInsFromTemplate(templates['api credential']);
const IDENTITY = builtInsFromTemplate(templates['identity']);
const BUILT_IN = ['username', 'password', 'notesPlain'];

// Every behaviour should hold both with the category template and with the fallback heuristic.
const variants: [string, BuiltIns | undefined][] = [
  ['template', LOGIN],
  ['heuristic', undefined],
];

test('compareLabels is case-insensitive and numeric-aware', () => {
  const input = ['item 10', 'Bravo', 'item 2', 'alpha', 'Échelle', 'echo'];
  assert.deepEqual([...input].sort(compareLabels), ['alpha', 'Bravo', 'Échelle', 'echo', 'item 2', 'item 10']);
});

test('templateNameForCategory maps category codes to template names', () => {
  assert.equal(templateNameForCategory('API_CREDENTIAL'), 'api credential');
  assert.equal(templateNameForCategory('LOGIN'), 'login');
  assert.equal(templateNameForCategory(undefined), '');
});

for (const [name, builtIns] of variants) {
  test(`[${name}] sorts custom fields and keeps built-in fields on top`, () => {
    const sorted = sortItem(plainItem(), 'sort', builtIns);
    assert.deepEqual(labels(sorted), [...BUILT_IN, 'alpha', 'Bravo', 'delta', 'echo', 'item 2', 'item 10', 'zulu']);
  });

  test(`[${name}] label-less sections do not count as named sections`, () => {
    assert.equal(hasNamedSections(plainItem(), builtIns), false);
    assert.equal(hasNamedSections(sectionedItem(), builtIns), true);
  });

  test(`[${name}] sort mode: unnamed first, then sections by title, fields sorted inside`, () => {
    const sorted = sortItem(sectionedItem(), 'sort', builtIns);
    assert.deepEqual(
      sorted.sections?.map((s) => s.label ?? null),
      [null, 'Alpha Section', 'Servers'],
    );
    assert.deepEqual(labels(sorted), [...BUILT_IN, 'alpha', 'Mike', 'zeta', 'aa', 'zz', 'db', 'web']);
    const sectionOf = Object.fromEntries((sorted.fields ?? []).map((f) => [f.label, f.section?.id]));
    assert.equal(sectionOf['db'], 'Section_servers');
    assert.equal(sectionOf['aa'], 'Section_alpha');
  });

  test(`[${name}] remove mode: moves fields to the unnamed section and sorts all together`, () => {
    const sorted = sortItem(sectionedItem(), 'remove', builtIns);
    assert.deepEqual(sorted.sections, [{ id: 'Section_default' }]);
    assert.deepEqual(labels(sorted), [...BUILT_IN, 'aa', 'alpha', 'db', 'Mike', 'web', 'zeta', 'zz']);
    for (const f of sorted.fields?.slice(3) ?? []) assert.deepEqual(f.section, { id: 'Section_default' });
    // Field ids are preserved, so values and history stay attached.
    const ids = (item: typeof sorted) => (item.fields ?? []).map((f) => f.id).sort();
    assert.deepEqual(ids(sorted), ids(sectionedItem()));
  });
}

test('remove mode: fields become top-level when there is no unnamed section', () => {
  const item = sectionedItem();
  item.sections = (item.sections ?? []).filter((s) => s.label);
  item.fields = (item.fields ?? []).filter((f) => f.section?.id !== 'Section_default');
  const sorted = sortItem(item, 'remove', LOGIN);
  assert.deepEqual(sorted.sections, []);
  assert.deepEqual(labels(sorted), [...BUILT_IN, 'aa', 'db', 'web', 'zz']);
  for (const f of sorted.fields ?? []) assert.equal(f.section, undefined);
});

test('top-level custom fields (API Credential) are sorted after the built-ins', () => {
  for (const builtIns of [API, undefined]) {
    const sorted = sortItem(apiCredentialItem(), 'sort', builtIns);
    assert.deepEqual(labels(sorted), [
      'notesPlain', 'username', 'credential', 'type', 'valid from', 'hostname',
      'alpha', 'Bravo', 'item 2', 'item 10', 'zulu',
    ]);
    assert.equal('sections' in sorted, false, 'does not invent a sections array');
  }
});

test('built-in named sections (Identity) are not "named sections" and stay intact', () => {
  for (const builtIns of [IDENTITY, undefined]) {
    const item = identityItem();
    assert.equal(hasNamedSections(item, builtIns), false);
    for (const mode of ['sort', 'remove'] as const) {
      const sorted = sortItem(item, mode, builtIns);
      assert.deepEqual(sorted.sections, item.sections);
      assert.deepEqual(labels(sorted), ['notesPlain', 'first name', 'last name', 'aa custom', 'zz custom', 'address']);
    }
  }
});

test('built-in sections keep their field order even though op lists sections alphabetically', () => {
  const item = identityItem();
  item.sections = [...(item.sections ?? [])].reverse(); // Address before Identification, as `op item get` returns it
  for (const builtIns of [IDENTITY, undefined]) {
    const sorted = sortItem(item, 'sort', builtIns);
    assert.deepEqual(labels(sorted), ['notesPlain', 'first name', 'last name', 'aa custom', 'zz custom', 'address']);
  }
});

test('does not mutate the input item', () => {
  const item = sectionedItem();
  const before = structuredClone(item);
  sortItem(item, 'remove', LOGIN);
  sortItem(item, 'sort', LOGIN);
  assert.deepEqual(item, before);
});

test('skip mode returns the item unchanged', () => {
  const item = sectionedItem();
  assert.equal(sortItem(item, 'skip', LOGIN), item);
});

test('isSameOrder detects reordering; sorting is idempotent', () => {
  const item = plainItem();
  assert.equal(isSameOrder(item, structuredClone(item)), true);
  const sorted = sortItem(item, 'sort', LOGIN);
  assert.equal(isSameOrder(item, sorted), false);
  assert.equal(isSameOrder(sorted, sortItem(sorted, 'sort', LOGIN)), true);
});

test('isSameOrder ignores the sections array order (op always lists it by label)', () => {
  const sorted = sortItem(sectionedItem(), 'sort', LOGIN);
  const asReturnedByOp = { ...sorted, sections: [...(sorted.sections ?? [])].reverse() };
  assert.equal(isSameOrder(sorted, asReturnedByOp), true);
});

test('equal labels keep their original relative order', () => {
  const item = plainItem();
  const fields = item.fields ?? [];
  fields[3] = { ...fields[3]!, label: 'same' };
  fields[4] = { ...fields[4]!, label: 'same' };
  const sorted = sortItem(item, 'sort', LOGIN);
  const same = (sorted.fields ?? []).filter((f) => f.label === 'same').map((f) => f.id);
  assert.deepEqual(same, [fid(1), fid(2)]);
});

test('isSectionMode accepts only the three modes', () => {
  for (const mode of ['remove', 'sort', 'skip']) assert.equal(isSectionMode(mode), true);
  for (const bad of ['bogus', '', undefined, 1]) assert.equal(isSectionMode(bad), false);
});

test('hasPasskey detects passkey fields', () => {
  assert.equal(hasPasskey(plainItem()), false);
  const item = plainItem();
  item.fields?.push({ id: 'pk', type: 'PASSKEY', label: 'passkey' });
  assert.equal(hasPasskey(item), true);
});
