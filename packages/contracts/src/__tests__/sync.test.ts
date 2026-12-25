import { describe, expect, it } from 'vitest';

import { MAX_SYNC_OPERATIONS, OnboardingRequest, SyncOperation, SyncPullQuery, SyncPushRequest } from '../sync';

const ID = '0190a000-0000-7000-8000-000000000001';
const OTHER = '0190a000-0000-7000-8000-000000000002';
const cup = (amount: number) => ({ amount, currency: 'CUP' });
const envelope = { id: ID, schemaVersion: 1, dependsOn: null, authorUserId: ID, adopted: false, locationId: ID, leaseId: null };
const line = { productId: ID, quantity: 1.5, unitPrice: cup(100), discountPercent: 0, paymentMethod: 'cash', isCostSale: false };
const occurredAt = '2026-12-01T10:00:00.000Z';

const operations = {
  'sale.record': { occurredAt, lines: [line] },
  'sale.void': { saleId: OTHER },
  'sale.correct': { saleId: OTHER, reversalId: OTHER, occurredAt, lines: [line] },
  'inventory.record': { kind: 'entry', occurredAt, productId: ID, quantity: 2, unitCost: cup(50) },
  'inventory.reverse': { documentId: OTHER },
  'inventory.correct': { documentId: OTHER, reversalId: OTHER, movement: { kind: 'exit', reason: 'shrinkage', occurredAt, productId: ID, quantity: 1 } },
};

describe('SyncOperation', () => {
  it.each(Object.entries(operations))('accepts %s and rejects unknown fields in its payload', (type, payload) => {
    expect(SyncOperation.safeParse({ ...envelope, type, payload }).success).toBe(true);
    expect(SyncOperation.safeParse({ ...envelope, type, payload: { ...payload, tenantId: ID } }).success).toBe(false);
  });

  it('never takes a tenant, a device or a cost of a sale from the client', () => {
    const sale = { ...envelope, type: 'sale.record', payload: operations['sale.record'] };
    expect(SyncOperation.safeParse({ ...sale, tenantId: ID }).success).toBe(false);
    expect(SyncOperation.safeParse({ ...sale, deviceId: ID }).success).toBe(false);
    expect(SyncOperation.safeParse({ ...sale, payload: { occurredAt, lines: [{ ...line, unitCost: cup(1) }] } }).success).toBe(false);
  });

  it('lets a ticket repeat a product: part in cash and part by transfer', () => {
    const lines = [line, { ...line, paymentMethod: 'transfer' }];
    expect(SyncOperation.safeParse({ ...envelope, type: 'sale.record', payload: { occurredAt, lines } }).success).toBe(true);
  });

  it('rejects another schema version', () => {
    expect(SyncOperation.safeParse({ ...envelope, schemaVersion: 2, type: 'sale.void', payload: { saleId: ID } }).success).toBe(false);
  });
});

describe('SyncPushRequest', () => {
  it(`takes 1 to ${MAX_SYNC_OPERATIONS} operations`, () => {
    const op = { ...envelope, type: 'sale.void', payload: { saleId: ID } };
    const batch = (n: number) => SyncPushRequest.safeParse({ leases: [], ops: Array.from({ length: n }, () => op) }).success;
    expect([batch(0), batch(1), batch(MAX_SYNC_OPERATIONS), batch(MAX_SYNC_OPERATIONS + 1)]).toEqual([false, true, true, false]);
  });
});

describe('SyncPullQuery', () => {
  it('reads the pending count from the query string', () => {
    expect(SyncPullQuery.parse({ locationId: ID, pending: '12' })).toEqual({ locationId: ID, pending: 12 });
    expect(SyncPullQuery.safeParse({ locationId: ID, pending: '-1' }).success).toBe(false);
  });
});

describe('OnboardingRequest', () => {
  const product = {
    id: ID, name: 'Café', unitOfMeasure: 'kg', category: null, costPrice: 100, cashPrice: 150, transferPrice: null,
    lowStockThreshold: null, expirationDate: null, archived: false, openingStock: 0, openingUnitCost: 0,
  };
  const parse = (products: unknown[]) => OnboardingRequest.safeParse({ locationId: ID, currency: 'CUP', products }).success;

  it('accepts an empty or positive opening stock, never a negative one', () => {
    expect(parse([product, { ...product, id: OTHER, openingStock: 2.5 }])).toBe(true);
    expect(parse([{ ...product, openingStock: -1 }])).toBe(false);
  });

  it('rejects a repeated product', () => {
    expect(parse([product, product])).toBe(false);
  });
});
