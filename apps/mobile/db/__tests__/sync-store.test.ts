import { type PullOutcome, type PushOutcome, SyncEngine } from '@monaco/sync';

import type { CartItem } from '@/store';

import { getDb } from '../client';
import { registerOutflow } from '../movements';
import { getProduct, listProducts } from '../products';
import { calculateStock } from '../queries';
import { cancelSale, listSales, registerSalesSession } from '../sales';
import { sales, syncLeases, syncState } from '../schema';
import { afterRestore, getLink, localProductIds, markSynced, onboardingProducts, saveLink, sqliteSyncStore, switchUser } from '../sync';
import { resetDb, seedEntry, seedProduct, seedSale } from './helpers';
import { ALL_PERMISSIONS, COFFEE, link, LEASE, LOCATION, log, NOW, product, RICE, snapshot, TODAY, USER } from './sync-fixtures';

const sell = (productId = COFFEE) =>
  registerSalesSession([{ productId, name: 'x', quantity: 1, appliedPrice: 100, paymentMethod: 'efectivo', discountPercent: 0 } as CartItem], TODAY);
const save = (overrides: Parameters<typeof snapshot>[0], etag = '"2"') => sqliteSyncStore.saveSnapshot(snapshot(overrides), etag);

beforeEach(() => {
  resetDb();
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => jest.useRealTimers());

describe('linking', () => {
  it('uploads the local catalog with its stock, valid for the server', async () => {
    const id = seedProduct({ name: '  Café ', category: '', costPrice: 45.555, averageCost: 0, cashPrice: 60, transferPrice: null, expirationDate: '2027-01-02T00:00:00Z' });
    seedEntry(id, { quantity: 10.25 });
    const oversold = seedProduct({ name: 'Viejo', active: false });
    seedSale(oversold, { quantity: 3 });
    expect(await onboardingProducts()).toEqual([
      expect.objectContaining({
        id, name: 'Café', category: null, costPrice: 4_556, cashPrice: 6_000, transferPrice: null, expirationDate: '2027-01-02', archived: false, openingStock: 10.25, openingUnitCost: 4_556,
      }),
      expect.objectContaining({ id: oversold, archived: true, openingStock: 0 }),
    ]);
    expect(localProductIds().sort()).toEqual([id, oversold].sort());
  });

  it('refuses more products than one upload admits', async () => {
    for (let i = 0; i < 1001; i++) seedProduct();
    await expect(onboardingProducts()).rejects.toHaveProperty('message', expect.stringContaining('1001 productos'));
  });

  it('keeps the products the server has and archives, never deletes, the others', async () => {
    seedProduct({ id: COFFEE, name: 'Nombre viejo' });
    const local = seedProduct({ name: 'Solo local' });
    seedSale(local);
    link({ products: [product(COFFEE, { stock: 7.5 }), product(RICE, { currency: 'USD' })] });
    expect(await listProducts()).toMatchObject([{ id: COFFEE, name: 'Café', stock: 7.5, cashPrice: 100, transferPrice: 110, costPrice: 60.5, averageCost: 60.505 }]);
    expect(await getProduct(local)).toMatchObject({ active: false });
    expect(await getProduct(RICE)).toBeUndefined();
    expect(await listSales()).toHaveLength(1);
    expect(getLink()).toMatchObject({ locationId: LOCATION, currency: 'CUP', userId: USER, permissions: ALL_PERMISSIONS, leaseId: LEASE, etag: '"1"' });
  });

  it('a register is linked once', () => {
    link();
    expect(() => saveLink({ userId: USER, currency: 'USD', snapshot: snapshot(), etag: null })).toThrow('ya está vinculada');
    expect(getLink()!.currency).toBe('CUP');
  });
});

describe('the snapshot', () => {
  beforeEach(() => link());

  it('replaces prices and stock, and archives what the web archived', async () => {
    save({ products: [product(COFFEE, { cashPrice: { amount: 12_345, currency: 'CUP' }, stock: -2 }), product(RICE, { archivedAt: NOW.toISOString() })] });
    expect(await listProducts()).toMatchObject([{ id: COFFEE, cashPrice: 123.45, stock: -2 }]);
    expect(sqliteSyncStore.etag()).toBe('"2"');
  });

  it('whoever cannot see costs does not find them in the phone', async () => {
    save({ permissions: ['sales:create'], products: [product(COFFEE, { costPrice: null, averageCost: null })] });
    expect(await getProduct(COFFEE)).toMatchObject({ costPrice: null, averageCost: 0, cashPrice: 100 });
  });

  it('keeps the leases that unsent operations need, and only those', () => {
    sell();
    save({ leaseId: RICE });
    expect(sqliteSyncStore.leaseTokens([LEASE, RICE, COFFEE])).toEqual(new Map([[LEASE, `token-${LEASE}`], [RICE, `token-${RICE}`]]));
    expect(sqliteSyncStore.leaseTokens([])).toEqual(new Map());
    sqliteSyncStore.update([{ id: log()[0].id, status: 'applied', attempts: 1, appliedAt: NOW.toISOString() }]);
    save({ leaseId: COFFEE });
    expect(getDb().select().from(syncLeases).all().map(({ id }) => id)).toEqual([COFFEE]);
  });

  it('a sale voided in the web is cancelled here, unless the register changed it', async () => {
    sell();
    sell(RICE);
    const ids = log().map(({ id }) => id);
    sqliteSyncStore.update(ids.map((id) => ({ id, status: 'applied', attempts: 1, appliedAt: NOW.toISOString() })));
    const rice = getDb().select().from(sales).all().find(({ productId }) => productId === RICE)!;
    await cancelSale(rice.id);
    save({ reversedDocuments: ids });
    expect(getDb().select().from(sales).all().map(({ cancelled }) => cancelled)).toEqual([true, true]);
    expect(log().map(({ status }) => status)).toEqual(['superseded', 'applied', 'pending']);
    // The same snapshot again changes nothing.
    save({ reversedDocuments: ids });
    expect(log().map(({ status }) => status)).toEqual(['superseded', 'applied', 'pending']);
  });

  it('is ignored without a link', () => {
    getDb().delete(syncState).run();
    save({ products: [] });
    expect(getLink()).toBeNull();
    switchUser(COFFEE);
    expect(sqliteSyncStore.etag()).toBeNull();
  });

  it('remembers when it last synced', () => {
    markSynced(new Date('2026-11-20T17:00:00Z'));
    expect(getLink()!.lastSyncAt).toBe('2026-11-20T17:00:00.000Z');
  });
});

it('after restoring a backup nothing is rewritten: the server may already have it', () => {
  link();
  sell();
  afterRestore();
  expect(log()[0]).toMatchObject({ status: 'pending', attempts: 1 });
  expect(getLink()!.etag).toBeNull();
});

it('the real engine empties the real queue', async () => {
  link();
  sell();
  await registerOutflow({ productId: COFFEE, type: 'merma', quantity: 50, unitCostPrice: 1, date: TODAY });
  const transport = {
    push: async (request: { ops: { id: string; type: string }[]; leases: string[] }): Promise<PushOutcome> => ({
      type: 'ok',
      response: {
        results: request.ops.map(({ id, type }) =>
          type === 'sale.record'
            ? { id, status: 'applied', appliedAt: '2026-11-20T16:00:01Z', code: null, flags: ['stock_shortfall'] }
            : { id, status: 'rejected', appliedAt: null, code: 'INSUFFICIENT_STOCK', flags: [] },
        ),
      },
    }),
    pull: async (): Promise<PullOutcome> => ({ type: 'ok', snapshot: snapshot({ asOf: '2026-11-20T16:00:02Z', products: [product(COFFEE, { stock: 9 })] }), etag: '"3"' }),
  };
  const push = jest.spyOn(transport, 'push');
  const engine = new SyncEngine({ store: sqliteSyncStore, transport, clock: { now: () => new Date() }, locationId: LOCATION, userId: () => USER });
  expect(await engine.sync()).toBe('synced');
  expect(push.mock.calls[0][0].leases).toEqual([`token-${LEASE}`]);
  expect(log()).toMatchObject([
    { status: 'applied', appliedAt: '2026-11-20T16:00:01.000Z', flags: ['stock_shortfall'] },
    { status: 'rejected', code: 'INSUFFICIENT_STOCK' },
  ]);
  // The rejected exit still counts: the goods did leave the shelf.
  expect(await calculateStock(COFFEE)).toBe(-41);
});
