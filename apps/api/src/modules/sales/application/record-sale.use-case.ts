import type { AdminRequest } from '../../iam/application/admin-support';
import type { Clock } from '../../iam/domain/auth-ports';
import { authorize } from '../../iam/domain/permissions';
import { businessDate } from '../../inventory/application/inventory.use-cases';
import { payloadHash } from '../../inventory/application/payload-hash';
import { writeDocument } from '../../inventory/application/record-document';
import { InvalidSaleCommand, RecordSaleCommand } from '../domain/sale-command';
import type { SalesUnitOfWork, StoredSale } from '../domain/sales-ports';
import { insertSaleRows, saleDocumentPlan } from './sale-document';

export interface RecordedSale {
  readonly sale: StoredSale;
  /** False when the id already existed with the same content (idempotent retry). */
  readonly created: boolean;
}

/**
 * Records a sale online (SP4 spec, "Ventas en el servidor"; ADR 0007): the demo seed uses it.
 * A register pushes its sales through `SyncedSales`, which shares the same document and rows.
 *
 *   1. validate the command        2. `sales:create` in the location, before any data
 *   3..7. the ADR 0006 script (`writeDocument`): idempotent header by id + `payload_hash`,
 *         FOR SHARE parents, FOR UPDATE pairs in the global order, stock sum,
 *         `assertStockNotNegative`, `unit_cost = effectiveUnitCost` under the lock,
 *         `sale` movements; then, in the same transaction, `sales` and `sale_lines` with
 *         the amounts of `saleLineAmounts`, and the `sale_recorded` audit event (no amounts).
 *
 * The cashier is the actor.
 */
export class RecordSale {
  constructor(
    private readonly uow: SalesUnitOfWork,
    private readonly clock: Clock,
  ) {}

  async execute(request: AdminRequest, input: RecordSaleCommand): Promise<RecordedSale> {
    const parsed = RecordSaleCommand.safeParse(input);
    if (!parsed.success) throw new InvalidSaleCommand(parsed.error.issues);
    const command = parsed.data;
    const { actor } = request;
    authorize(actor, 'sales:create', command.locationId);
    const occurredAt = businessDate(this.clock, command.occurredAt);
    // Before the `occurredAt` default, like every ledger document: a retry without it still matches.
    const content = { id: command.id, locationId: command.locationId, occurredAt, payloadHash: payloadHash('sale', command), lines: command.lines };

    return this.uow.run(actor.tenantId, async (scope) => {
      const rows = insertSaleRows(scope.sales, content, { cashierUserId: actor.userId, deviceId: null, adoptedBy: null, syncFlags: [] });
      const recorded = await writeDocument(scope, request, saleDocumentPlan(content, 'sale_recorded'), rows);
      const sale = await scope.sales.find(command.id);
      /* v8 ignore next -- a `sale` document always has its sales row (same transaction; salesOutsideTheirDocuments) */
      if (!sale) throw new Error('Sale document without its sales row');
      return { sale, created: recorded.created };
    });
  }
}
