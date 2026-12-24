import type { SaleLineInput, SaleSyncFlag } from '@monaco/contracts';

import type { AdminRequest } from '../../iam/application/admin-support';
import type { Clock } from '../../iam/domain/auth-ports';
import { ResourceNotFound } from '../../iam/domain/errors';
import { authorize } from '../../iam/domain/permissions';
import { reversalPlan } from '../../inventory/application/inventory.use-cases';
import { type RecordedDocument, writeCorrection, writeDocument } from '../../inventory/application/record-document';
import type { StoredDocument } from '../../inventory/domain/inventory-ports';
import type { SalesScope, SalesUnitOfWork } from '../domain/sales-ports';
import { insertSaleRows, type SaleContent, saleDocumentPlan } from './sale-document';

export interface SyncedSale {
  readonly id: string;
  readonly locationId: string;
  readonly occurredAt: Date;
  readonly payloadHash: string;
  readonly lines: readonly SaleLineInput[];
  /** Who sold it; differs from the actor only when the actor adopts it. */
  readonly authorUserId: string;
  /** A valid lease says the author could sell there when they did: the current permission is not needed (D2). */
  readonly authorizedByLease: boolean;
  readonly clockAdjusted: boolean;
}

export interface SyncedVoid {
  /** Id of the reversal document. */
  readonly id: string;
  readonly saleId: string;
  readonly locationId: string;
  readonly payloadHash: string;
}

export interface SyncedSaleCorrection extends Omit<SyncedSale, 'authorizedByLease' | 'authorUserId'> {
  readonly saleId: string;
  readonly reversalId: string;
}

/**
 * Sales pushed by a linked register (SP5, ADR 0009). They are facts that already happened:
 * a sale is accepted even when it leaves the stock negative (`stock_shortfall`, D1). Undoing
 * one always needs the current `sales:void` permission, never a lease: voiding and keeping
 * the cash is the classic fraud.
 */
export class SyncedSales {
  constructor(
    private readonly uow: SalesUnitOfWork,
    private readonly clock: Clock,
  ) {}

  async record(request: AdminRequest, sale: SyncedSale): Promise<RecordedDocument> {
    const { actor, ip } = request;
    if (!sale.authorizedByLease) authorize(actor, 'sales:create', sale.locationId);
    const adoptedBy = sale.authorUserId === actor.userId ? null : actor.userId;
    const syncFlags = flags({ clock_adjusted: sale.clockAdjusted, authorized_by_lease: sale.authorizedByLease, adopted: adoptedBy !== null });

    return this.uow.run(actor.tenantId, async (scope) => {
      const rows = insertSaleRows(scope.sales, sale, { cashierUserId: sale.authorUserId, deviceId: actor.deviceId, adoptedBy, syncFlags });
      return writeDocument(
        scope,
        request,
        saleDocumentPlan(sale, 'sale_recorded', syncFlags.length > 0 ? { flags: syncFlags } : {}),
        async (written, shortages) => {
          await rows(written, shortages);
          const event = { actorUserId: actor.userId, targetType: 'sale', targetId: sale.id, ip } as const;
          if (sale.authorizedByLease) {
            await scope.audit.record({ ...event, type: 'sale_accepted_under_stale_permission', metadata: { locationId: sale.locationId } });
          }
          await auditShortfall(scope, request, sale, shortages);
        },
        'flag',
      );
    });
  }

  async void(request: AdminRequest, input: SyncedVoid): Promise<RecordedDocument> {
    const { actor } = request;
    const occurredAt = this.clock.now();
    return this.uow.run(actor.tenantId, async (scope) => {
      const original = await loadSale(scope, request, input.saleId, input.locationId);
      return writeDocument(scope, request, { ...reversalPlan(original, { id: input.id }, occurredAt, 'sale_voided'), payloadHash: input.payloadHash });
    });
  }

  /** Reverses the sale and records what it should have been, for the same cashier, atomically. */
  async correct(request: AdminRequest, input: SyncedSaleCorrection): Promise<RecordedDocument> {
    const { actor } = request;
    const now = this.clock.now();
    return this.uow.run(actor.tenantId, async (scope) => {
      const original = await loadSale(scope, request, input.saleId, input.locationId);
      const stored = await scope.sales.find(input.saleId);
      /* v8 ignore next -- a `sale` document always has its sales row (same transaction) */
      if (!stored) throw new Error('Sale document without its sales row');
      const content: SaleContent = input;
      const syncFlags = flags({ clock_adjusted: input.clockAdjusted });
      const rows = insertSaleRows(scope.sales, content, { cashierUserId: stored.cashierUserId, deviceId: actor.deviceId, adoptedBy: null, syncFlags });
      return writeCorrection(
        scope,
        request,
        {
          reversal: reversalPlan(original, { id: input.reversalId }, now, 'sale_voided'),
          replacement: saleDocumentPlan(content, 'sale_corrected', { replacesSaleId: input.saleId }),
          extend: async (written, shortages) => {
            await rows(written, shortages);
            await auditShortfall(scope, request, input, shortages);
          },
        },
        'flag',
      );
    });
  }
}

const flags = (set: Partial<Record<SaleSyncFlag, boolean>>): SaleSyncFlag[] =>
  (Object.keys(set) as SaleSyncFlag[]).filter((flag) => set[flag]);

/** The sale to undo. A document of another kind, location or tenant is the same "not found". */
async function loadSale(scope: SalesScope, { actor }: AdminRequest, saleId: string, locationId: string): Promise<StoredDocument> {
  authorize(actor, 'sales:void', locationId);
  const original = await scope.ledger.findDocument(saleId);
  if (!original || original.kind !== 'sale' || original.locationId !== locationId) throw new ResourceNotFound('sale');
  return original;
}

async function auditShortfall(
  scope: SalesScope,
  { actor, ip }: AdminRequest,
  sale: { readonly id: string; readonly locationId: string },
  shortages: readonly { readonly productId: string; readonly shortBy: number }[],
): Promise<void> {
  if (shortages.length === 0) return;
  await scope.audit.record({
    type: 'sale_stock_shortfall',
    actorUserId: actor.userId,
    targetType: 'sale',
    targetId: sale.id,
    metadata: { locationId: sale.locationId, products: shortages.map(({ productId, shortBy }) => ({ productId, shortBy })) },
    ip,
  });
}

