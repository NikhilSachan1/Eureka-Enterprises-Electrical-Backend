/**
 * Pure helpers for adding one option to a dropdown configuration. Matching ignores case and
 * extra spaces (except for lists marked case-sensitive), so "saraswat  bank" finds
 * "Saraswat Bank" instead of adding it twice.
 */
import {
  ConfigOptionLabelStyle,
  ConfigOptionListRule,
  ConfigOptionValueStyle,
} from '../constants/config-option.constants';

/** One option of a `{ label, value }` (or `{ label, name }`) list; other properties are kept. */
export type ConfigListOption = Record<string, unknown> & { label: string };

export const collapseSpaces = (text: string): string => text.trim().replace(/\s+/g, ' ');

export const normalizeForMatch = (text: string): string => collapseSpaces(text).toLowerCase();

/** "Punjab & Sind Bank" → "punjab_and_sind_bank", the same shape as the seeded bank values. */
export const toOptionValue = (label: string): string =>
  label
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Capitalises each word and keeps short all-caps words (ICICI, HSBC, DBS) as typed. */
export const toDisplayLabel = (text: string): string =>
  collapseSpaces(text)
    .split(' ')
    .map((word) =>
      word.length <= 5 && word === word.toUpperCase()
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join(' ');

export const buildOptionLabel = (rule: ConfigOptionListRule, raw: string): string =>
  rule.labelStyle === ConfigOptionLabelStyle.TITLE ? toDisplayLabel(raw) : collapseSpaces(raw);

/** The value a new option gets; empty when the label has no letter or digit. */
export const buildOptionValue = (rule: ConfigOptionListRule, label: string): string => {
  const snake = toOptionValue(label);
  if (!snake) return '';
  switch (rule.valueStyle) {
    case ConfigOptionValueStyle.UPPER_SNAKE:
      return snake.toUpperCase();
    case ConfigOptionValueStyle.LABEL:
      return label;
    default:
      return snake;
  }
};

export const isOptionList = (
  value: unknown,
  valueField: ConfigOptionListRule['valueField'],
): value is ConfigListOption[] =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).label === 'string' &&
      typeof (item as Record<string, unknown>)[valueField] === 'string',
  );

/** The option whose label (or value) is the one being added. */
export const findListOption = (
  list: ConfigListOption[],
  rule: ConfigOptionListRule,
  label: string,
  value: string,
): ConfigListOption | undefined => {
  const match = rule.caseSensitive ? collapseSpaces : normalizeForMatch;
  const wanted = match(label);
  return list.find((item) => match(item.label) === wanted || item[rule.valueField] === value);
};

export const isStateCityMap = (value: unknown): value is Record<string, string[]> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value as Record<string, unknown>).every(
    (cities) => Array.isArray(cities) && cities.every((city) => typeof city === 'string'),
  );

/** The state key as stored, matched without regard to case. */
export const findStateKey = (map: Record<string, string[]>, state: string): string | undefined => {
  const wanted = normalizeForMatch(state);
  return Object.keys(map).find((key) => normalizeForMatch(key) === wanted);
};

export const findCity = (cities: string[], city: string): string | undefined => {
  const wanted = normalizeForMatch(city);
  return cities.find((item) => normalizeForMatch(item) === wanted);
};
