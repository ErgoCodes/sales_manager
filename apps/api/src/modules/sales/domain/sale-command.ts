import { IsoDateTime, SaleLines, Uuid } from '@monaco/contracts';
import { z } from 'zod';

/**
 * The command of `RecordSale`. `id` comes from the client and is also the id of the sale's
 * inventory document. Unlike the other ledger documents, a product may appear in several
 * lines: a ticket can be paid part in cash and part by transfer (SP5).
 */
export const RecordSaleCommand = z.strictObject({
  id: Uuid,
  locationId: Uuid,
  occurredAt: IsoDateTime.optional(),
  lines: SaleLines,
});
export type RecordSaleCommand = z.infer<typeof RecordSaleCommand>;

/** The command does not satisfy `RecordSaleCommand`; nothing was read or written. */
export class InvalidSaleCommand extends Error {
  readonly code = 'VALIDATION_ERROR';

  constructor(readonly issues: readonly z.core.$ZodIssue[]) {
    super('Invalid sale command');
    this.name = 'InvalidSaleCommand';
  }
}
