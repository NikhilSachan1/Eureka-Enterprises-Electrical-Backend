/**
 * SQL: a contractor or vendor shown as "Name (City, State)". The state is left out when it is the
 * same as the city (Delhi), the location is left out when the party has neither, and the whole
 * value is NULL when the alias did not join (no name), so it still works inside
 * COALESCE(contractor, vendor).
 */
export const partyNameSql = (alias: string): string => {
  const city = `NULLIF(TRIM(${alias}."city"), '')`;
  const state = `NULLIF(TRIM(${alias}."state"), '')`;
  const stateIfNotCity = `CASE WHEN LOWER(${state}) = LOWER(${city}) THEN NULL ELSE ${state} END`;
  return `(${alias}."name" || COALESCE(' (' || NULLIF(CONCAT_WS(', ', ${city}, ${stateIfNotCity}), '') || ')', ''))`;
};
