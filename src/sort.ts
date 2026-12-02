// Pure functions that reorder the fields (and sections) of a 1Password item
// as returned by `op item get --format json`. No I/O happens here.
//
// Terminology:
// - built-in field/section: part of the item's category template (e.g. username,
//   password, notes, or Identity's "Address" section). These keep their position.
// - custom field/section: added by the user. These get sorted.
// - named section: a custom section with a title. Its presence triggers the
//   section prompt. Label-less sections are 1Password's default bucket for
//   custom fields and are not considered "named".

import type { Field, Item, Section, Template } from './types.js';

/** How to handle items that contain named custom sections. */
export const SECTION_MODES = ['remove', 'sort', 'skip'] as const;
export type SectionMode = (typeof SECTION_MODES)[number];

export const SECTION_MODE_DESCRIPTIONS: Record<SectionMode, string> = {
  remove: 'Remove sections and sort all fields together',
  sort: 'Sort sections by title, and sort the fields inside each section',
  skip: 'Do not sort',
};

export function isSectionMode(value: unknown): value is SectionMode {
  return typeof value === 'string' && (SECTION_MODES as readonly string[]).includes(value);
}

export interface BuiltIns {
  /** Keys made with fieldKey(sectionId, fieldId). */
  fields: Set<string>;
  sections: Set<string>;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const tieBreaker = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' });

// 1Password generates 26-character base32 ids for user-added fields (OTP fields get a TOTP_ prefix).
const GENERATED_FIELD_ID = /^(TOTP_)?[a-z0-9]{26}$/;

/** Natural, case-insensitive comparison ("item 2" < "item 10", "alpha" < "Bravo"). */
export function compareLabels(a = '', b = ''): number {
  return collator.compare(a, b) || tieBreaker.compare(a, b);
}

/** Maps an item category code (e.g. "API_CREDENTIAL") to its template name ("api credential"). */
export function templateNameForCategory(category: string | undefined): string {
  return (category ?? '').toLowerCase().replace(/_/g, ' ');
}

const fieldKey = (sectionId: string | undefined, fieldId: string) => `${sectionId ?? ''}\u0000${fieldId}`;

/** Describes which fields/sections are built in, based on the category template. */
export function builtInsFromTemplate(template: Template | undefined): BuiltIns | undefined {
  if (!template) return undefined;
  return {
    fields: new Set((template.fields ?? []).map((f) => fieldKey(f.section?.id, f.id))),
    sections: new Set((template.sections ?? []).map((s) => s.id)),
  };
}

interface Classifier {
  isBuiltInField(field: Field): boolean;
  isBuiltInSection(section: Section): boolean;
}

function classifier(builtIns: BuiltIns | undefined): Classifier {
  if (builtIns) {
    return {
      isBuiltInField: (f) => Boolean(f.purpose) || builtIns.fields.has(fieldKey(f.section?.id, f.id)),
      isBuiltInSection: (s) => builtIns.sections.has(s.id),
    };
  }
  // Without a template: user-added fields have generated ids; custom sections are "Section_<id>" or "add more".
  return {
    isBuiltInField: (f) => Boolean(f.purpose) || !GENERATED_FIELD_ID.test(f.id ?? ''),
    isBuiltInSection: (s) => !/^Section_/.test(s.id ?? '') && s.id !== 'add more',
  };
}

const isLabelled = (section: Section | undefined): boolean =>
  typeof section?.label === 'string' && section.label.trim() !== '';

/** Custom sections that have a title. */
export function getNamedSections(item: Item, builtIns?: BuiltIns): Section[] {
  const { isBuiltInSection } = classifier(builtIns);
  return (item.sections ?? []).filter((s) => isLabelled(s) && !isBuiltInSection(s));
}

export function hasNamedSections(item: Item, builtIns?: BuiltIns): boolean {
  return getNamedSections(item, builtIns).length > 0;
}

/**
 * Returns true if the item contains a passkey. A JSON template edit would
 * overwrite passkeys (see `op item edit --help`), so we refuse to touch those.
 * Best effort: based on the field type and top-level keys.
 */
export function hasPasskey(item: Item): boolean {
  if (item['passkey'] || item['passkeys']) return true;
  return (item.fields ?? []).some((f) => /passkey/i.test(f.type ?? ''));
}

const sortKey = (field: Field): string => field.label || field.id || '';

function stableSort<T>(list: T[], compare: (a: T, b: T) => number): T[] {
  return list
    .map((value, index) => ({ value, index }))
    .sort((a, b) => compare(a.value, b.value) || a.index - b.index)
    .map(({ value }) => value);
}

const sortFields = (fields: Field[]) => stableSort(fields, (a, b) => compareLabels(sortKey(a), sortKey(b)));
const sortSections = (sections: Section[]) => stableSort(sections, (a, b) => compareLabels(a.label, b.label));

/**
 * Returns a new item with its custom fields (and possibly sections) reordered.
 * Built-in fields keep their original order, ahead of custom fields.
 *
 * @param item     item JSON from `op item get --format json`
 * @param mode     only matters when the item has named sections
 * @param builtIns result of builtInsFromTemplate(); a heuristic is used when omitted
 */
export function sortItem(item: Item, mode: SectionMode = 'sort', builtIns?: BuiltIns): Item {
  if (mode === 'skip') return item;

  const { isBuiltInField, isBuiltInSection } = classifier(builtIns);
  const sections = item.sections ?? [];
  let fields = item.fields ?? [];

  // Built-in sections keep their current order. That order comes from the fields,
  // because `op` lists the sections array alphabetically, not in stored order.
  const firstFieldIndex = (s: Section) => {
    const index = fields.findIndex((f) => f.section?.id === s.id);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  const builtInSections = stableSort(sections.filter(isBuiltInSection), (a, b) => firstFieldIndex(a) - firstFieldIndex(b));
  const unnamed = sections.filter((s) => !isBuiltInSection(s) && !isLabelled(s));
  let named = sections.filter((s) => !isBuiltInSection(s) && isLabelled(s));

  if (mode === 'remove' && named.length > 0) {
    // Move fields from named custom sections into the default (label-less) section,
    // or to the top level when the item has none (as `op` does for e.g. API Credentials).
    const namedIds = new Set(named.map((s) => s.id));
    const target = unnamed[0];
    fields = fields.map((f) => {
      if (!f.section || !namedIds.has(f.section.id)) return f;
      const { section: _dropped, ...rest } = f;
      return target ? { ...rest, section: { id: target.id } } : rest;
    });
    named = [];
  }

  const orderedNamed = sortSections(named);
  const orderedSections = [...builtInSections, ...unnamed, ...orderedNamed];
  const sectionIds = new Set(orderedSections.map((s) => s.id));
  const unnamedIds = new Set(unnamed.map((s) => s.id));
  // Fields that point at a section missing from item.sections are treated as top-level.
  const groupOf = (f: Field) => (f.section && sectionIds.has(f.section.id) ? f.section.id : undefined);
  const inGroup = (pred: (group: string | undefined) => boolean) => fields.filter((f) => pred(groupOf(f)));
  const builtInsFirst = (list: Field[]) => [
    ...list.filter(isBuiltInField),
    ...sortFields(list.filter((f) => !isBuiltInField(f))),
  ];

  const ordered = [
    // Top-level fields: built-ins first, then custom fields sorted.
    ...builtInsFirst(inGroup((g) => g === undefined)),
    // Built-in sections keep their order; custom fields added to them are sorted after the built-ins.
    ...builtInSections.flatMap((s) => builtInsFirst(inGroup((g) => g === s.id))),
    // All label-less sections render as one block, so sort their fields together.
    ...sortFields(inGroup((g) => g !== undefined && unnamedIds.has(g))),
    // Named custom sections, by title.
    ...orderedNamed.flatMap((s) => sortFields(inGroup((g) => g === s.id))),
  ];

  const result: Item = { ...item, fields: ordered };
  if (item.sections || orderedSections.length > 0) result.sections = orderedSections;
  return result;
}

/**
 * True when both items have the same field order and section membership.
 * The `sections` array is deliberately ignored: `op item get` always lists
 * sections sorted by label (byte order), whatever order they are stored in,
 * so it cannot be compared reliably. Fields are grouped per section, so the
 * field order already reflects the section order.
 */
export function isSameOrder(a: Item, b: Item): boolean {
  const signature = (item: Item) => JSON.stringify((item.fields ?? []).map((f) => [f.id, f.section?.id ?? null]));
  return signature(a) === signature(b);
}

/** Human-readable outline of an item's layout (labels only, never values). */
export function describeLayout(item: Item, builtIns?: BuiltIns): string {
  const { isBuiltInField } = classifier(builtIns);
  const sectionsById = new Map((item.sections ?? []).map((s) => [s.id, s]));
  const lines: string[] = [];
  let current = '';
  for (const f of item.fields ?? []) {
    const section = f.section ? sectionsById.get(f.section.id) : undefined;
    const title = isLabelled(section) ? (section?.label ?? '') : '';
    if (title !== current) {
      current = title;
      if (title) lines.push(`  [${title}]`);
    }
    lines.push(`${title ? '    ' : '  '}${sortKey(f)}${isBuiltInField(f) ? ' (built-in)' : ''}`);
  }
  return lines.join('\n');
}
