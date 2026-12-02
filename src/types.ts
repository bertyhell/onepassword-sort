// Shapes of the JSON returned by `op item get --format json` and
// `op item template get`. Only the parts onepassword-sort uses are typed; everything
// else is passed through untouched when the item is written back.

export interface SectionRef {
  id: string;
  label?: string;
}

export interface Section {
  id: string;
  label?: string;
  [key: string]: unknown;
}

export interface Field {
  id: string;
  type?: string;
  purpose?: string;
  label?: string;
  value?: unknown;
  section?: SectionRef;
  [key: string]: unknown;
}

export interface Item {
  id: string;
  title?: string;
  version?: number;
  vault?: { id: string; name?: string };
  category?: string;
  sections?: Section[];
  fields?: Field[];
  [key: string]: unknown;
}

export interface Template {
  category?: string;
  sections?: Section[];
  fields?: Field[];
}

/** Runs the `op` CLI with the given arguments and resolves with its stdout. */
export type OpRunner = (args: string[]) => Promise<string>;
