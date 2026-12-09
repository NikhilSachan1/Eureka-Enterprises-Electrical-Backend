type TransformArgs = { value: unknown };

export const trimText = ({ value }: TransformArgs) =>
  typeof value === 'string' ? value.trim() : value;

/** Blank optional text is stored as null. */
export const emptyToNull = ({ value }: TransformArgs) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Card and account numbers are kept without spaces and in capitals; blank is null. */
export const compactUpper = ({ value }: TransformArgs) => {
  if (typeof value !== 'string') return value;
  const compact = value.replace(/\s+/g, '').toUpperCase();
  return compact === '' ? null : compact;
};
