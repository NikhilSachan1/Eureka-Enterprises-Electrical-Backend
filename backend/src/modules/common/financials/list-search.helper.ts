import { And, Equal, FindOperator, ILike } from 'typeorm';

type TWhere = Record<string, any>;

/**
 * The search box as an amount, when it reads as one ("15000", "15,000.50", "₹ 15,000"); null
 * otherwise. Amounts are matched exactly, not as text.
 */
export function parseSearchAmount(search: string | undefined): number | null {
  const cleaned = (search ?? '').replace(/[₹,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(cleaned) ? Number(cleaned) : null;
}

/**
 * A list's own search over several columns at once (any of them may match), as TypeORM `where`
 * branches: each branch is the list's filters plus one column matching the term. A filter already
 * on that column (e.g. the workspace PO number) still applies to it. `paths` name each column
 * through its relations, e.g. `['jmc', 'po', 'poNumber']`. `where` may already be a union.
 */
export function withListSearch(
  where: TWhere | TWhere[],
  search: string | undefined,
  paths: string[][],
): TWhere | TWhere[] {
  const term = search?.trim();
  if (!term) return where;
  const match = ILike(`%${term}%`);
  const bases = Array.isArray(where) ? where : [where];
  return bases.flatMap((base) => paths.map((path) => setAtPath(base, path, match)));
}

function setAtPath(where: TWhere, path: string[], match: FindOperator<string>): TWhere {
  const [key, ...rest] = path;
  const current = where[key];

  if (!rest.length) {
    if (current === undefined || current === null) return { ...where, [key]: match };
    const existing = current instanceof FindOperator ? current : Equal(current);
    return { ...where, [key]: And(existing, match) };
  }

  const child =
    current && typeof current === 'object' && !(current instanceof FindOperator) ? current : {};
  return { ...where, [key]: setAtPath(child, rest, match) };
}
