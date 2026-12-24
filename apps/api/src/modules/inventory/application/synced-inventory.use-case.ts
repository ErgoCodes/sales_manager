import type { SyncMovement } from '@monaco/contracts';

import type { AdminRequest } from '../../iam/application/admin-support';
import type { Clock } from '../../iam/domain/auth-ports';
import { ResourceNotFound } from '../../iam/domain/errors';
import { authorize } from '../../iam/domain/permissions';
import type { InventoryScope, InventoryUnitOfWork, StoredDocument } from '../domain/inventory-ports';
import { adjustmentPlan, entryPlan, exitPlan, loadReversible, reversalPlan } from './inventory.use-cases';
import { type DocumentPlan, type RecordedDocument, writeCorrection, writeDocument } from './record-document';

interface SyncedDocument {
  readonly id: string;
  readonly locationId: string;
  readonly payloadHash: string;
}
export interface SyncedMovement extends SyncedDocument {
  readonly movement: SyncMovement;
}
export interface SyncedReversal extends SyncedDocument {
  readonly documentId: string;
}
export interface SyncedCorrection extends SyncedMovement {
  readonly documentId: string;
  readonly reversalId: string;
}

/**
 * Entries, exits and adjustments pushed by a linked register (SP5, ADR 0009), always with
 * the current permissions and the strict stock rule: only a sale can leave it negative.
 */
export class SyncedInventory {
  constructor(
    private readonly uow: InventoryUnitOfWork,
    private readonly clock: Clock,
  ) {}

  async record(request: AdminRequest, input: SyncedMovement): Promise<RecordedDocument> {
    const plan = this.plan(request, input);
    return this.uow.run(request.actor.tenantId, (scope) => writeDocument(scope, request, plan));
  }

  async reverse(request: AdminRequest, input: SyncedReversal): Promise<RecordedDocument> {
    const now = this.clock.now();
    authorize(request.actor, 'inventory:write', input.locationId);
    return this.uow.run(request.actor.tenantId, async (scope) => {
      const original = await this.load(scope, request, input);
      return writeDocument(scope, request, { ...reversalPlan(original, { id: input.id }, now), payloadHash: input.payloadHash });
    });
  }

  /** Reversal plus replacement in one transaction; the stock rule applies to the net effect. */
  async correct(request: AdminRequest, input: SyncedCorrection): Promise<RecordedDocument> {
    const now = this.clock.now();
    const replacement = this.plan(request, input);
    return this.uow.run(request.actor.tenantId, async (scope) => {
      const original = await this.load(scope, request, input);
      return writeCorrection(scope, request, { reversal: reversalPlan(original, { id: input.reversalId }, now), replacement }, 'reject');
    });
  }

  /** A register only undoes what happened in its own location: a transfer belongs to the web. */
  private async load(scope: InventoryScope, request: AdminRequest, { documentId, locationId }: SyncedReversal): Promise<StoredDocument> {
    const original = await loadReversible(scope, request.actor, documentId);
    if (original.locationId !== locationId || original.kind === 'transfer') throw new ResourceNotFound('inventory_document');
    return original;
  }

  private plan(request: AdminRequest, { id, locationId, movement, payloadHash }: SyncedMovement): DocumentPlan {
    const { occurredAt, notes, productId } = movement;
    const head = { id, locationId, occurredAt, notes };
    switch (movement.kind) {
      case 'entry':
        return { ...entryPlan(request, this.clock, { ...head, lines: [{ productId, quantity: movement.quantity, unitCost: movement.unitCost }] }), payloadHash };
      case 'exit':
        return { ...exitPlan(request, this.clock, { ...head, reason: movement.reason, lines: [{ productId, quantity: movement.quantity }] }), payloadHash };
      case 'adjustment':
        return { ...adjustmentPlan(request, this.clock, { ...head, lines: [{ productId, quantityDelta: movement.quantityDelta }] }), payloadHash };
    }
  }
}
