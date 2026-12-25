import type { AuditEventType, SaleLineInput } from '@monaco/contracts';
import { saleLineAmounts } from '@monaco/domain';

import type { DocumentPlan, WriteExtension } from '../../inventory/application/record-document';
import type { NewSaleHeader, NewSaleLine, SalesRepository } from '../domain/sales-ports';

export interface SaleContent {
  readonly id: string;
  readonly locationId: string;
  readonly occurredAt: Date;
  readonly payloadHash: string;
  readonly lines: readonly SaleLineInput[];
}

/** The `sale` document of a sale. Like exits (D15), it can drain an archived location or product. */
export function saleDocumentPlan(sale: SaleContent, auditType: AuditEventType, auditMetadata: Record<string, unknown> = {}): DocumentPlan {
  return {
    id: sale.id,
    kind: 'sale',
    auditType,
    locationId: sale.locationId,
    targetLocationId: null,
    reason: null,
    reversesDocumentId: null,
    occurredAt: sale.occurredAt,
    notes: null,
    payloadHash: sale.payloadHash,
    auditMetadata: { locationId: sale.locationId, lineCount: sale.lines.length, ...auditMetadata },
    lines: sale.lines.map((line) => ({
      locationId: sale.locationId,
      productId: line.productId,
      kind: 'sale',
      quantity: line.quantity,
      valuation: { type: 'sold', price: line.unitPrice },
      requiresActive: false,
    })),
  };
}

/**
 * Writes `sales` and `sale_lines` in the document's transaction, with the cost the script
 * locked and the amounts of `saleLineAmounts`. `stock_shortfall` is added here because only
 * the script knows it.
 */
export function insertSaleRows(
  sales: SalesRepository,
  sale: SaleContent,
  header: Pick<NewSaleHeader, 'cashierUserId' | 'deviceId' | 'adoptedBy' | 'syncFlags'>,
): WriteExtension {
  return async (written, shortages) => {
    const lines = written.map(({ unitCost, currency }, index): NewSaleLine => {
      const line = sale.lines[index]!;
      const amounts = saleLineAmounts({ quantity: line.quantity, unitPrice: line.unitPrice.amount, unitCost, isCostSale: line.isCostSale });
      return {
        productId: line.productId,
        currency,
        quantity: line.quantity,
        unitPrice: line.unitPrice.amount,
        discountPercent: line.discountPercent,
        paymentMethod: line.paymentMethod,
        isCostSale: line.isCostSale,
        unitCost,
        ...amounts,
      };
    });
    const syncFlags = shortages.length > 0 ? (['stock_shortfall', ...header.syncFlags] as const) : header.syncFlags;
    await sales.insert(
      { id: sale.id, locationId: sale.locationId, occurredAt: sale.occurredAt, payloadHash: sale.payloadHash, ...header, syncFlags },
      lines,
    );
  };
}
