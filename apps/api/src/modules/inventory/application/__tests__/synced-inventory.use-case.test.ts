import type { SyncMovement } from '@monaco/contracts';
import { describe, expect, it } from 'vitest';

import { actorWith, at, CASHIER_ROLE, clock, LOC_1, LOC_2, NOW, owner } from '../../../iam/application/__tests__/admin-fakes';
import { PermissionDenied, ResourceNotFound } from '../../../iam/domain/errors';
import { AlreadyReversed, IdempotencyConflict, InsufficientStock } from '../../domain/inventory-errors';
import { SyncedInventory } from '../synced-inventory.use-case';
import { RecordTransfer } from '../inventory.use-cases';
import { PRODUCT_A, PRODUCT_B } from './inventory-fakes';
import { memoryInventory } from './memory-ledger';

const request = { actor: owner(), ip: null };
const id = (n: number) => `0190a000-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`;
const occurredAt = NOW.toISOString();
const entry = (productId: string, quantity: number, cost = 40): SyncMovement => ({
  kind: 'entry', occurredAt, productId, quantity, unitCost: { amount: cost, currency: 'CUP' },
});
const base = (n: number) => ({ id: id(n), locationId: LOC_1, payloadHash: `h${n}` });

function setup() {
  const inventory = memoryInventory();
  return { ...inventory, synced: new SyncedInventory(inventory.uow, clock) };
}

describe('SyncedInventory', () => {
  it('records an entry, an exit and an adjustment with the hash of the operation', async () => {
    const f = setup();
    await f.synced.record(request, { ...base(1), movement: entry(PRODUCT_A, 10) });
    await f.synced.record(request, { ...base(2), movement: { kind: 'exit', reason: 'shrinkage', occurredAt, productId: PRODUCT_A, quantity: 3 } });
    await f.synced.record(request, { ...base(3), movement: { kind: 'adjustment', notes: 'conteo', occurredAt, productId: PRODUCT_A, quantityDelta: -2 } });
    expect([f.stock(PRODUCT_A), f.averageCost(PRODUCT_A)]).toEqual([5, 40]);

    expect(await f.synced.record(request, { ...base(1), movement: entry(PRODUCT_A, 10) })).toMatchObject({ created: false });
    await expect(f.synced.record(request, { ...base(1), payloadHash: 'other', movement: entry(PRODUCT_A, 9) })).rejects.toBeInstanceOf(IdempotencyConflict);
    expect(f.stock(PRODUCT_A)).toBe(5);
  });

  it('corrects on the net stock, and rolls back both halves when it does not fit', async () => {
    const f = setup();
    await f.synced.record(request, { ...base(1), movement: entry(PRODUCT_A, 10) });
    await f.synced.record(request, { ...base(2), movement: { kind: 'exit', reason: 'shrinkage', occurredAt, productId: PRODUCT_A, quantity: 7 } });

    await expect(f.synced.correct(request, { ...base(3), documentId: id(1), reversalId: id(4), movement: entry(PRODUCT_A, 6) })).rejects.toMatchObject({
      code: 'INSUFFICIENT_STOCK',
    });
    expect(f.documentIds()).toEqual([id(1), id(2)]);

    const correction = { ...base(3), documentId: id(1), reversalId: id(4), movement: entry(PRODUCT_A, 8, 45) };
    expect(await f.synced.correct(request, correction)).toMatchObject({ created: true });
    expect([f.stock(PRODUCT_A), f.averageCost(PRODUCT_A)]).toEqual([1, 45]);
    expect(await f.synced.correct(request, correction)).toMatchObject({ created: false });
    // Same reversal, another replacement: two different corrections must not mix.
    await expect(f.synced.correct(request, { ...correction, id: id(5) })).rejects.toBeInstanceOf(IdempotencyConflict);
    expect(f.stock(PRODUCT_A)).toBe(1);
  });

  it('moves an entry to another product, then undoes it once', async () => {
    const f = setup();
    await f.synced.record(request, { ...base(1), movement: entry(PRODUCT_A, 4) });
    await f.synced.correct(request, { ...base(2), documentId: id(1), reversalId: id(3), movement: entry(PRODUCT_B, 4) });
    expect([f.stock(PRODUCT_A), f.stock(PRODUCT_B)]).toEqual([0, 4]);
    await f.synced.reverse(request, { ...base(4), documentId: id(2) });
    expect(f.stock(PRODUCT_B)).toBe(0);
    await expect(f.synced.reverse(request, { ...base(5), documentId: id(2) })).rejects.toBeInstanceOf(AlreadyReversed);
  });

  it('keeps the strict stock rule: undoing an entry already used is refused', async () => {
    const f = setup();
    await f.synced.record(request, { ...base(1), movement: entry(PRODUCT_A, 2) });
    await f.synced.record(request, { ...base(2), movement: { kind: 'exit', reason: 'shrinkage', occurredAt, productId: PRODUCT_A, quantity: 1 } });
    await expect(f.synced.reverse(request, { ...base(3), documentId: id(1) })).rejects.toBeInstanceOf(InsufficientStock);
  });

  it('a register never undoes a transfer nor a document of another location', async () => {
    const f = setup();
    await f.synced.record(request, { ...base(1), movement: entry(PRODUCT_A, 5) });
    await new RecordTransfer(f.uow, clock).execute(request, {
      id: id(2), fromLocationId: LOC_1, toLocationId: LOC_2, lines: [{ productId: PRODUCT_A, quantity: 1 }],
    });
    await expect(f.synced.reverse(request, { ...base(3), documentId: id(2) })).rejects.toBeInstanceOf(ResourceNotFound);
    await expect(f.synced.reverse(request, { ...base(3), locationId: LOC_2, documentId: id(1) })).rejects.toBeInstanceOf(ResourceNotFound);
  });

  it('a cashier cannot do any of it', async () => {
    const f = setup();
    const cashier = { actor: actorWith([{ role: CASHIER_ROLE, scope: at(LOC_1) }]), ip: null };
    await expect(f.synced.record(cashier, { ...base(1), movement: entry(PRODUCT_A, 1) })).rejects.toBeInstanceOf(PermissionDenied);
    await expect(f.synced.reverse(cashier, { ...base(1), documentId: id(2) })).rejects.toBeInstanceOf(PermissionDenied);
    expect(f.documentIds()).toEqual([]);
  });
});
