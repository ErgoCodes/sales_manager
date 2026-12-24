import type { SaleLineInput } from '@monaco/contracts';
import { describe, expect, it, vi } from 'vitest';

import { ACTOR_ID, actorWith, at, CASHIER_ROLE, clock, LOC_1, LOC_2, NOW, owner } from '../../../iam/application/__tests__/admin-fakes';
import { PermissionDenied, ResourceNotFound } from '../../../iam/domain/errors';
import { PRODUCT_A, PRODUCT_B } from '../../../inventory/application/__tests__/inventory-fakes';
import { memoryInventory } from '../../../inventory/application/__tests__/memory-ledger';
import { SyncedInventory } from '../../../inventory/application/synced-inventory.use-case';
import type { NewSaleHeader, NewSaleLine, SalesUnitOfWork, StoredSale } from '../../domain/sales-ports';
import { type SyncedSale, SyncedSales } from '../synced-sales.use-case';

const request = { actor: owner(), ip: '203.0.113.1' };
const id = (n: number) => `0190a000-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`;
const CASHIER = id(99);
const line = (productId: string, quantity: number, over: Partial<SaleLineInput> = {}): SaleLineInput => ({
  productId, quantity, unitPrice: { amount: 100, currency: 'CUP' }, discountPercent: 0, paymentMethod: 'cash', isCostSale: false, ...over,
});
const sale = (n: number, lines: SaleLineInput[], over: Partial<SyncedSale> = {}): SyncedSale => ({
  id: id(n), locationId: LOC_1, occurredAt: NOW, payloadHash: `h${n}`, lines, authorUserId: ACTOR_ID, authorizedByLease: false, clockAdjusted: false, ...over,
});

function setup() {
  const inventory = memoryInventory();
  const inserted = new Map<string, { header: NewSaleHeader; lines: readonly NewSaleLine[] }>();
  const sales = {
    insert: vi.fn(async (header: NewSaleHeader, lines: readonly NewSaleLine[]) => void inserted.set(header.id, { header, lines })),
    find: async (saleId: string) => (inserted.get(saleId)?.header ?? null) as StoredSale | null,
  };
  const uow: SalesUnitOfWork = { run: (_tenantId, work) => inventory.transaction(() => work({ ...inventory.scope, sales })) };
  const stockUp = (productId: string, quantity: number) =>
    new SyncedInventory(inventory.uow, clock).record(request, {
      id: id(80 + inventory.documentIds().length), locationId: LOC_1, payloadHash: 'stock',
      movement: { kind: 'entry', occurredAt: NOW.toISOString(), productId, quantity, unitCost: { amount: 40, currency: 'CUP' } },
    });
  return { ...inventory, synced: new SyncedSales(uow, clock), header: (n: number) => inserted.get(id(n))?.header, lines: (n: number) => inserted.get(id(n))?.lines, stockUp };
}

describe('SyncedSales.record', () => {
  it('accepts mixed payments for one product and costs every line at the average', async () => {
    const f = setup();
    await f.stockUp(PRODUCT_A, 5);
    await f.synced.record(request, sale(1, [line(PRODUCT_A, 2), line(PRODUCT_A, 1, { paymentMethod: 'transfer' })]));
    expect(f.stock(PRODUCT_A)).toBe(2);
    expect(f.lines(1)).toMatchObject([{ unitCost: 40, lineTotal: 200, profit: 120 }, { paymentMethod: 'transfer', lineTotal: 100, profit: 60 }]);
    expect(f.header(1)).toMatchObject({ cashierUserId: ACTOR_ID, deviceId: request.actor.deviceId, adoptedBy: null, syncFlags: [] });
    expect(f.auditTypes()).toEqual(['inventory_entry_recorded', 'sale_recorded']);
  });

  it('a sale without stock is written, flagged and audited with what is missing', async () => {
    const f = setup();
    await f.stockUp(PRODUCT_A, 1);
    await f.synced.record(request, sale(1, [line(PRODUCT_A, 3)], { clockAdjusted: true }));
    expect(f.stock(PRODUCT_A)).toBe(-2);
    expect(f.header(1)!.syncFlags).toEqual(['stock_shortfall', 'clock_adjusted']);
    expect(f.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sale_stock_shortfall', metadata: { locationId: LOC_1, products: [{ productId: PRODUCT_A, shortBy: 2 }] } }),
    );
  });

  it('needs the current permission or a lease, and says which one it used', async () => {
    const f = setup();
    const revoked = { actor: actorWith([{ role: CASHIER_ROLE, scope: at(LOC_2) }], ACTOR_ID), ip: null };
    await expect(f.synced.record(revoked, sale(1, [line(PRODUCT_A, 1)]))).rejects.toBeInstanceOf(PermissionDenied);
    await f.synced.record(revoked, sale(1, [line(PRODUCT_A, 1)], { authorizedByLease: true }));
    expect(f.header(1)!.syncFlags).toContain('authorized_by_lease');
    expect(f.auditTypes()).toContain('sale_accepted_under_stale_permission');
  });

  it('an adopted sale keeps its cashier and records who took it over', async () => {
    const f = setup();
    await f.synced.record(request, sale(1, [line(PRODUCT_A, 1)], { authorUserId: CASHIER }));
    expect(f.header(1)).toMatchObject({ cashierUserId: CASHIER, adoptedBy: ACTOR_ID, syncFlags: ['stock_shortfall', 'adopted'] });
  });
});

describe('SyncedSales.void and correct', () => {
  it('a correction replaces the sale for the same cashier and a void gives the stock back', async () => {
    const f = setup();
    await f.stockUp(PRODUCT_A, 5);
    await f.synced.record(request, sale(1, [line(PRODUCT_A, 4)], { authorUserId: CASHIER }));
    const correction = { ...sale(2, [line(PRODUCT_A, 5), line(PRODUCT_B, 1)]), saleId: id(1), reversalId: id(3) };
    await f.synced.correct(request, correction);
    expect([f.stock(PRODUCT_A), f.stock(PRODUCT_B)]).toEqual([0, -1]);
    // Only what is really short once the original is undone.
    expect(f.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sale_stock_shortfall', metadata: { locationId: LOC_1, products: [{ productId: PRODUCT_B, shortBy: 1 }] } }),
    );
    expect(f.header(2)).toMatchObject({ cashierUserId: CASHIER, adoptedBy: null, syncFlags: ['stock_shortfall'] });

    await f.synced.void(request, { id: id(4), saleId: id(2), locationId: LOC_1, payloadHash: 'v' });
    expect([f.stock(PRODUCT_A), f.stock(PRODUCT_B)]).toEqual([5, 0]);
  });

  it('needs sales:void now, and a sale of that location', async () => {
    const f = setup();
    await f.synced.record(request, sale(1, [line(PRODUCT_A, 1)]));
    const undo = { id: id(2), saleId: id(1), locationId: LOC_1, payloadHash: 'v' };
    const cashier = { actor: actorWith([{ role: CASHIER_ROLE, scope: at(LOC_1) }], ACTOR_ID), ip: null };
    await expect(f.synced.void(cashier, undo)).rejects.toBeInstanceOf(PermissionDenied);
    await expect(f.synced.void(request, { ...undo, locationId: LOC_2 })).rejects.toBeInstanceOf(ResourceNotFound);
    await expect(f.synced.void(request, { ...undo, saleId: id(50) })).rejects.toBeInstanceOf(ResourceNotFound);
    expect(f.stock(PRODUCT_A)).toBe(-1);
  });
});
