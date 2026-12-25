import type { SyncMovement, SyncOperation, SyncOperationResult, SyncPullResponse } from '@monaco/contracts';

import { uuidv7 } from '../../src/infrastructure/db/uuidv7';
import type { Session } from './admin-fixtures';

/** A linked register: one session on one location, with the lease of its last pull. */
export class Register {
  lease: SyncPullResponse['permissionLease'] | null = null;

  constructor(
    readonly session: Session,
    readonly userId: string,
    readonly locationId: string,
  ) {}

  async pull(): Promise<SyncPullResponse> {
    const res = await this.session.get(`/sync/pull?locationId=${this.locationId}&pending=0`).expect(200);
    const body = res.body as SyncPullResponse;
    this.lease = body.permissionLease;
    return body;
  }

  async push(...ops: SyncOperation[]): Promise<SyncOperationResult[]> {
    const res = await this.session.post('/sync/push', { leases: this.lease ? [this.lease.token] : [], ops }).expect(200);
    return (res.body as { results: SyncOperationResult[] }).results;
  }

  private envelope(overrides: Partial<SyncOperation> = {}) {
    return {
      id: uuidv7(),
      schemaVersion: 1 as const,
      dependsOn: null,
      authorUserId: this.userId,
      adopted: false,
      locationId: this.locationId,
      leaseId: this.lease?.id ?? null,
      ...overrides,
    };
  }

  sale(lines: ReturnType<typeof line>[], overrides: Partial<SyncOperation> = {}, occurredAt = new Date().toISOString()): SyncOperation {
    return { ...this.envelope(overrides), type: 'sale.record', payload: { occurredAt, lines } } as SyncOperation;
  }

  voidSale(saleId: string, overrides: Partial<SyncOperation> = {}): SyncOperation {
    return { ...this.envelope({ dependsOn: saleId, ...overrides }), type: 'sale.void', payload: { saleId } } as SyncOperation;
  }

  correctSale(saleId: string, lines: ReturnType<typeof line>[]): SyncOperation {
    const payload = { saleId, reversalId: uuidv7(), occurredAt: new Date().toISOString(), lines };
    return { ...this.envelope({ dependsOn: saleId }), type: 'sale.correct', payload } as SyncOperation;
  }

  movement(payload: SyncMovement, overrides: Partial<SyncOperation> = {}): SyncOperation {
    return { ...this.envelope(overrides), type: 'inventory.record', payload } as SyncOperation;
  }

  reverse(documentId: string): SyncOperation {
    return { ...this.envelope({ dependsOn: documentId }), type: 'inventory.reverse', payload: { documentId } } as SyncOperation;
  }

  correct(documentId: string, movement: SyncMovement): SyncOperation {
    return { ...this.envelope({ dependsOn: documentId }), type: 'inventory.correct', payload: { documentId, reversalId: uuidv7(), movement } } as SyncOperation;
  }
}

export const cup = (amount: number) => ({ amount, currency: 'CUP' as const });

export const line = (productId: string, quantity: number, unitPrice = 100, paymentMethod: 'cash' | 'transfer' = 'cash') => ({
  productId,
  quantity,
  unitPrice: cup(unitPrice),
  discountPercent: 0,
  paymentMethod,
  isCostSale: false,
});

export const entry = (productId: string, quantity: number, unitCost = 50): SyncMovement => ({
  kind: 'entry',
  occurredAt: new Date().toISOString(),
  productId,
  quantity,
  unitCost: cup(unitCost),
});

export const exit = (productId: string, quantity: number): SyncMovement => ({
  kind: 'exit',
  reason: 'shrinkage',
  occurredAt: new Date().toISOString(),
  productId,
  quantity,
});
