import type { SyncOperation, SyncRejectionCode } from '@monaco/contracts';
import { describe, expect, it, vi } from 'vitest';

import { ACTOR_ID, actorWith, at, CASHIER_ROLE, clock, LOC_1, LOC_2, NOW, owner } from '../../../iam/application/__tests__/admin-fakes';
import { PermissionDenied } from '../../../iam/domain/errors';
import type { PermissionLeaseClaims } from '../../../iam/domain/permission-lease';
import type { SyncedInventory } from '../../../inventory/application/synced-inventory.use-case';
import { InsufficientStock } from '../../../inventory/domain/inventory-errors';
import type { SyncedSales } from '../../../sales/application/synced-sales.use-case';
import { type AppliedOperation, LeaseInvalid, type SyncScope, type SyncUnitOfWork } from '../../domain/sync-ports';
import { PushOperations } from '../push-operations.use-case';

const id = (n: number) => `0190a000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
const PRODUCT = id(90);
const LEASE = id(91);
const OTHER_USER = id(92);
const envelope = { schemaVersion: 1 as const, dependsOn: null, authorUserId: ACTOR_ID, adopted: false, locationId: LOC_1, leaseId: null };
const lines = [
  { productId: PRODUCT, quantity: 1, unitPrice: { amount: 100, currency: 'CUP' as const }, discountPercent: 0, paymentMethod: 'cash' as const, isCostSale: false },
];
const sale = (n: number, over: Partial<SyncOperation> = {}): SyncOperation =>
  ({ ...envelope, id: id(n), type: 'sale.record', payload: { occurredAt: NOW.toISOString(), lines }, ...over }) as SyncOperation;
const lease: PermissionLeaseClaims = {
  id: LEASE, tenantId: owner().tenantId, userId: ACTOR_ID, deviceId: owner().deviceId, locationId: LOC_1, permissions: ['sales:create'], expiresAt: NOW,
};

/** The real classifier is an adapter with its own tests; here only the outcome matters. */
const classify = (error: unknown): SyncRejectionCode | null =>
  error instanceof InsufficientStock ? 'INSUFFICIENT_STOCK' : error instanceof PermissionDenied ? 'FORBIDDEN' : error instanceof LeaseInvalid ? 'LEASE_INVALID' : null;

/** Documents live in a map keyed by id, as the ledger would keep them. */
function setup() {
  const documents = new Map<string, AppliedOperation>();
  const write = async (_request: unknown, input: { id: string; payloadHash: string }) => {
    documents.set(input.id, { payloadHash: input.payloadHash, appliedAt: NOW, flags: [] });
    return { created: true };
  };
  const sales = { record: vi.fn(write), void: vi.fn(write), correct: vi.fn(write) };
  const inventory = { record: vi.fn(write), reverse: vi.fn(write), correct: vi.fn(write) };
  const audit = { record: vi.fn(async () => {}) };
  const scope = { audit, sync: { findApplied: async (documentId: string) => documents.get(documentId) ?? null } } as unknown as SyncScope;
  const uow: SyncUnitOfWork = { run: async (_tenantId, work) => work(scope) };
  const leases = { issue: vi.fn(), verify: vi.fn(async (token: string) => (token === 'good' ? lease : null)) };
  const log = { transientFailure: vi.fn(), batch: vi.fn() };
  const push = new PushOperations(uow, sales as unknown as SyncedSales, inventory as unknown as SyncedInventory, leases, classify, clock, log);
  const run = (ops: SyncOperation[], actor = owner(), tokens: string[] = []) => push.execute({ actor, ip: null }, { leases: tokens, ops });
  return { run, sales, inventory, audit, log, documents };
}

describe('PushOperations', () => {
  it('sends every operation to its use case, in order, with the same hash rule', async () => {
    const f = setup();
    const movement = { kind: 'exit' as const, reason: 'shrinkage' as const, occurredAt: NOW.toISOString(), productId: PRODUCT, quantity: 1 };
    const results = await f.run([
      sale(1),
      sale(2, { type: 'sale.void', payload: { saleId: id(1) } }),
      sale(3, { type: 'sale.correct', payload: { saleId: id(1), reversalId: id(4), occurredAt: NOW.toISOString(), lines } }),
      sale(5, { type: 'inventory.record', payload: movement }),
      sale(6, { type: 'inventory.reverse', payload: { documentId: id(5) } }),
      sale(7, { type: 'inventory.correct', payload: { documentId: id(5), reversalId: id(8), movement } }),
    ]);
    expect(results.map((r) => r.status)).toEqual(Array(6).fill('applied'));
    expect(f.sales.correct.mock.calls[0]![1]).toMatchObject({ id: id(3), saleId: id(1), reversalId: id(4), occurredAt: NOW });
    expect(f.inventory.correct.mock.calls[0]![1]).toMatchObject({ documentId: id(5), movement });
    expect(new Set([...f.documents.values()].map((d) => d.payloadHash)).size).toBe(6);
    expect(f.log.batch).toHaveBeenCalledWith(expect.objectContaining({ size: 6, results: { applied: 6 } }));
  });

  it('a transient failure stops the batch so the order is kept; a permanent one does not', async () => {
    const f = setup();
    f.sales.record
      .mockRejectedValueOnce(new InsufficientStock([]))
      .mockRejectedValueOnce(Object.assign(new Error('Failed query'), { cause: { code: '55P03' } }));
    expect(await f.run([sale(1), sale(2), sale(3)])).toMatchObject([
      { status: 'rejected', code: 'INSUFFICIENT_STOCK' },
      { status: 'not_processed', code: null },
      { status: 'not_processed' },
    ]);
    expect(f.sales.record).toHaveBeenCalledTimes(2);
    expect(f.log.transientFailure).toHaveBeenCalledWith(expect.objectContaining({ operationId: id(2), type: 'sale.record' }));
  });

  it('an unknown error is transient: a sale is never dropped because of a bug', async () => {
    const f = setup();
    f.sales.record.mockRejectedValueOnce(new TypeError('boom'));
    expect(await f.run([sale(1)])).toMatchObject([{ status: 'not_processed' }]);
  });

  it('what was already applied is a duplicate even without permission now', async () => {
    const f = setup();
    await f.run([sale(1)]);
    expect(await f.run([sale(1)], actorWith([]))).toMatchObject([{ status: 'duplicate', appliedAt: NOW.toISOString() }]);
    expect(f.sales.record).toHaveBeenCalledTimes(1);
  });

  it('the lease only matters when the current permission is missing', async () => {
    const f = setup();
    await f.run([sale(1, { leaseId: id(99) })]);
    expect(f.sales.record.mock.calls[0]![1]).toMatchObject({ authorizedByLease: false });

    const revoked = actorWith([{ role: CASHIER_ROLE, scope: at(LOC_2) }], ACTOR_ID);
    await f.run([sale(2, { leaseId: LEASE })], revoked, ['good', 'forged']);
    expect(f.sales.record.mock.calls[1]![1]).toMatchObject({ authorizedByLease: true });
    expect(await f.run([sale(3, { leaseId: LEASE })], revoked, ['forged'])).toMatchObject([{ code: 'LEASE_INVALID' }]);
  });

  it('adoption is explicit, never uses a lease, and is audited once', async () => {
    const f = setup();
    const theirs = sale(1, { authorUserId: OTHER_USER, leaseId: LEASE });
    expect(await f.run([theirs])).toMatchObject([{ code: 'FORBIDDEN' }]);
    await f.run([{ ...theirs, adopted: true }], actorWith([], ACTOR_ID), ['good']);
    expect(f.sales.record.mock.calls[0]![1]).toMatchObject({ authorUserId: OTHER_USER, authorizedByLease: false });
    expect(f.audit.record).toHaveBeenCalledTimes(1);
  });

  it('maps a denied permission to FORBIDDEN', async () => {
    const f = setup();
    f.sales.record.mockRejectedValueOnce(new PermissionDenied('sales:create'));
    expect(await f.run([sale(1)])).toMatchObject([{ status: 'rejected', code: 'FORBIDDEN' }]);
  });

  it('clamps only what is beyond the tolerance', async () => {
    const f = setup();
    const at4 = new Date(NOW.getTime() + 4 * 60_000);
    const at6 = new Date(NOW.getTime() + 6 * 60_000);
    await f.run([
      sale(1, { payload: { occurredAt: at4.toISOString(), lines } } as Partial<SyncOperation>),
      sale(2, { payload: { occurredAt: at6.toISOString(), lines } } as Partial<SyncOperation>),
    ]);
    expect(f.sales.record.mock.calls.map(([, input]) => input)).toMatchObject([
      { occurredAt: at4, clockAdjusted: false },
      { occurredAt: NOW, clockAdjusted: true },
    ]);
  });
});
