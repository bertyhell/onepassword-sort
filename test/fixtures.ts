// Item shapes as returned by `op item get --format json` (dummy values).

import type { Field, Item, SectionRef, Template } from '../src/types.js';

/** A 1Password-style generated field id (26 chars, lowercase base32). */
export const fid = (n: number): string => `f${n}`.padEnd(26, 'x');

const loginBuiltIn = (): Field[] => [
  { id: 'username', type: 'STRING', purpose: 'USERNAME', label: 'username', value: 'demo' },
  { id: 'password', type: 'CONCEALED', purpose: 'PASSWORD', label: 'password' },
  { id: 'notesPlain', type: 'STRING', purpose: 'NOTES', label: 'notesPlain' },
];

const field = (n: number, label: string, section?: string | SectionRef): Field => ({
  id: fid(n),
  type: 'STRING',
  label,
  value: label,
  ...(section ? { section: typeof section === 'string' ? { id: section } : section } : {}),
});

export const templates: Record<string, Template> = {
  login: {
    category: 'LOGIN',
    fields: [
      { id: 'username', type: 'STRING', purpose: 'USERNAME', label: 'username' },
      { id: 'password', type: 'CONCEALED', purpose: 'PASSWORD', label: 'password' },
      { id: 'notesPlain', type: 'STRING', purpose: 'NOTES', label: 'notesPlain' },
    ],
  },
  'api credential': {
    category: 'API_CREDENTIAL',
    fields: ['notesPlain', 'username', 'credential', 'type', 'filename', 'validFrom', 'expires', 'hostname'].map(
      (id) => ({ id, label: id }),
    ),
  },
  identity: {
    category: 'IDENTITY',
    sections: [
      { id: 'name', label: 'Identification' },
      { id: 'address', label: 'Address' },
    ],
    fields: [
      { id: 'notesPlain', purpose: 'NOTES' },
      { id: 'firstname', section: { id: 'name' } },
      { id: 'lastname', section: { id: 'name' } },
      { id: 'address', section: { id: 'address' } },
    ],
  },
};

export function plainItem(): Item {
  const s = 'Section_default';
  return {
    id: 'item1',
    title: 'op-sort test',
    version: 1,
    vault: { id: 'vault1', name: 'Private' },
    category: 'LOGIN',
    sections: [{ id: s }],
    fields: [
      ...loginBuiltIn(),
      field(1, 'zulu', s),
      field(2, 'Bravo', s),
      field(3, 'echo', s),
      field(4, 'alpha', s),
      field(5, 'item 10', s),
      field(6, 'item 2', s),
      field(7, 'delta', s),
    ],
  };
}

export function sectionedItem(): Item {
  const servers = { id: 'Section_servers', label: 'Servers' };
  const alpha = { id: 'Section_alpha', label: 'Alpha Section' };
  return {
    id: 'item2',
    title: 'op-sort test (sections)',
    version: 1,
    vault: { id: 'vault1', name: 'Private' },
    category: 'LOGIN',
    sections: [{ id: 'Section_default' }, servers, alpha],
    fields: [
      ...loginBuiltIn(),
      field(1, 'zeta', 'Section_default'),
      field(2, 'alpha', 'Section_default'),
      field(3, 'web', servers),
      field(4, 'db', servers),
      field(5, 'zz', alpha),
      field(6, 'aa', alpha),
      field(7, 'Mike', 'Section_default'),
    ],
  };
}

/** API Credential: `op` stores custom fields at the top level, next to the built-ins. */
export function apiCredentialItem(): Item {
  return {
    id: 'item3',
    title: 'op-sort test',
    version: 1,
    vault: { id: 'vault2', name: 'Shared' },
    category: 'API_CREDENTIAL',
    fields: [
      { id: 'notesPlain', type: 'STRING', purpose: 'NOTES', label: 'notesPlain' },
      { id: 'username', type: 'STRING', label: 'username' },
      { id: 'credential', type: 'CONCEALED', label: 'credential', value: 'dummy' },
      { id: 'type', type: 'MENU', label: 'type' },
      { id: 'validFrom', type: 'DATE', label: 'valid from' },
      { id: 'hostname', type: 'STRING', label: 'hostname' },
      field(1, 'zulu'),
      field(2, 'Bravo'),
      field(3, 'alpha'),
      field(4, 'item 10'),
      field(5, 'item 2'),
    ],
  };
}

/** Identity: has built-in *named* sections that must not trigger the section prompt. */
export function identityItem(): Item {
  const name = { id: 'name', label: 'Identification' };
  const address = { id: 'address', label: 'Address' };
  return {
    id: 'item4',
    title: 'me',
    version: 1,
    vault: { id: 'vault1', name: 'Private' },
    category: 'IDENTITY',
    sections: [name, address],
    fields: [
      { id: 'notesPlain', type: 'STRING', purpose: 'NOTES', label: 'notesPlain' },
      { id: 'firstname', type: 'STRING', label: 'first name', section: name },
      { id: 'lastname', type: 'STRING', label: 'last name', section: name },
      field(1, 'zz custom', name),
      field(2, 'aa custom', name),
      { id: 'address', type: 'ADDRESS', label: 'address', section: address },
    ],
  };
}

export const labels = (item: Item): (string | undefined)[] => (item.fields ?? []).map((f) => f.label);
