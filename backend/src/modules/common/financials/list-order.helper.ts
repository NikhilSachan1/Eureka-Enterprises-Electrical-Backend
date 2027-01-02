import { FindOptionsOrder } from 'typeorm';
import { SortOrder } from 'src/utils/utility/constants/utility.constants';

/** A sortable field that lives on a joined relation rather than on the listed entity. */
export type RelationSortFields = Record<string, string>;

/** GST and TDS register rows carry no date or number of their own: they sort on their invoice's. */
export const REGISTER_INVOICE_SORT_FIELDS: RelationSortFields = {
  invoiceDate: 'invoice',
  invoiceNumber: 'invoice',
};

/**
 * TypeORM `order` for a paged document list: the column the user sorted on, then newest first,
 * then id.
 *
 * Many documents share a date (and some share a placeholder number), and Postgres returns ties
 * in no fixed order. Without the tie-breakers, a row can appear on two pages, or on none.
 *
 * `relationFields` maps a sort field to the relation that holds it, for lists that sort on a
 * joined column (GST/TDS register rows sort on their invoice's date): `{ invoiceDate: 'invoice' }`.
 */
export function buildListOrder<T>(
  sortField: string,
  sortOrder: string,
  relationFields: RelationSortFields = {},
): FindOptionsOrder<T> {
  const direction = sortOrder?.toUpperCase() === SortOrder.ASC ? SortOrder.ASC : SortOrder.DESC;
  const relation = relationFields[sortField];

  const order: Record<string, unknown> = relation
    ? { [relation]: { [sortField]: direction } }
    : { [sortField]: direction };

  if (sortField !== 'createdAt') order.createdAt = SortOrder.DESC;
  if (sortField !== 'id') order.id = SortOrder.DESC;
  return order as FindOptionsOrder<T>;
}
