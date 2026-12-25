/**
 * Pure helpers for adding one option to a dropdown configuration. Matching is case- and
 * space-insensitive, so "saraswat  bank" finds "Saraswat Bank" instead of adding it twice.
 */

export interface LabelValueOption {
  label: string;
  value: string;
}

export const normalizeForMatch = (text: string): string =>
  text.trim().replace(/\s+/g, ' ').toLowerCase();

/** "Punjab & Sind Bank" → "punjab_and_sind_bank", the same shape as the seeded bank values. */
export const toOptionValue = (label: string): string =>
  label
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Capitalises each word and keeps short all-caps words (ICICI, HSBC, DBS) as typed. */
export const toDisplayLabel = (text: string): string =>
  text
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) =>
      word.length <= 5 && word === word.toUpperCase()
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join(' ');

export const isLabelValueList = (value: unknown): value is LabelValueOption[] =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      typeof (item as LabelValueOption).label === 'string' &&
      typeof (item as LabelValueOption).value === 'string',
  );

export const isStateCityMap = (value: unknown): value is Record<string, string[]> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value as Record<string, unknown>).every(
    (cities) => Array.isArray(cities) && cities.every((city) => typeof city === 'string'),
  );

export const findLabelValueOption = (
  list: LabelValueOption[],
  label: string,
  value: string,
): LabelValueOption | undefined => {
  const wanted = normalizeForMatch(label);
  return list.find((item) => normalizeForMatch(item.label) === wanted || item.value === value);
};

/** The state key as stored, matched without regard to case. */
export const findStateKey = (map: Record<string, string[]>, state: string): string | undefined => {
  const wanted = normalizeForMatch(state);
  return Object.keys(map).find((key) => normalizeForMatch(key) === wanted);
};

export const findCity = (cities: string[], city: string): string | undefined => {
  const wanted = normalizeForMatch(city);
  return cities.find((item) => normalizeForMatch(item) === wanted);
};
