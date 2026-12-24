import { eq } from 'drizzle-orm';

import type { CartItem } from '@/store';

import { getDb } from '../client';
import { cancelEntry, cancelOutflow, registerEntry, registerOutflow, restoreOutflow, updateEntry, updateOutflow } from '../movements';
import { archiveProduct, createProduct, listProducts, updateProduct } from '../products';
import { calculateStock } from '../queries';
import { cancelSale, listSales, registerSalesSession, restoreSale, updateSale, verifySessionStock } from '../sales';
import { products, sales, syncOperations, syncState, warehouseMovements } from '../schema';
import { businessToday, discardOperation, getLink, onLogChange, sqliteSyncStore, switchUser } from '../sync';
import { resetDb, seedOutflow, seedProduct, seedSale } from './helpers';
import { COFFEE, link, log, LEASE, LOCATION, NOW, OTHER_USER, RICE, TODAY, USER } from './sync-fixtures';

const item = (productId: string, overrides: Partial<CartItem> = {}): CartItem =>
  ({ productId, name: 'x', quantity: 2, appliedPrice: 100, paymentMethod: 'efectivo', discountPercent: 0, isCostSale: false, ...overrides }) as CartItem;

const applied = (id: string, at = '2026-11-20T16:01:00.000Z') => sqliteSyncStore.update([{ id, status: 'applied', attempts: 1, appliedAt: at }]);
const rejected = (id: string, code: 'INSUFFICIENT_STOCK' | 'ALREADY_REVERSED' = 'INSUFFICIENT_STOCK') =>
  sqliteSyncStore.update([{ id, status: 'rejected', attempts: 1, code }]);
const movement = () => getDb().select().from(warehouseMovements).all()[0];

beforeEach(() => {
  resetDb();
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => jest.useRealTimers());

describe('a register that is not linked', () => {
  it('writes no operation and keeps its own stock', async () => {
    const id = seedProduct();
    registerSalesSession([item(id)], TODAY);
    await registerEntry({ productId: id, quantity: 5, unitCostPrice: 10, date: TODAY });
    expect(log()).toEqual([]);
    expect(await calculateStock(id)).toBe(3);
    expect(getDb().select().from(sales).all()[0].occurredAt).toBeNull();
    expect(businessToday()).toBe(TODAY);
  });
});

describe('sales of a linked register', () => {
  beforeEach(() => link());

  it('one ticket is one operation, with the id of the ticket and amounts in cents', () => {
    registerSalesSession([item(COFFEE), item(RICE, { quantity: 0.5, appliedPrice: 90.1, paymentMethod: 'transferencia', discountPercent: 9.9 })], TODAY);
    const [row] = getDb().select().from(sales).all();
    expect(log()).toMatchObject([
      {
        id: row.ticketId,
        status: 'pending',
        attempts: 0,
        op: {
          id: row.ticketId,
          type: 'sale.record',
          authorUserId: USER,
          locationId: LOCATION,
          leaseId: LEASE,
          payload: {
            occurredAt: NOW.toISOString(),
            lines: [
              { productId: COFFEE, quantity: 2, unitPrice: { amount: 10_000, currency: 'CUP' }, paymentMethod: 'cash' },
              { productId: RICE, quantity: 0.5, unitPrice: { amount: 9_010, currency: 'CUP' }, paymentMethod: 'transfer', discountPercent: 9.9 },
            ],
          },
        },
      },
    ]);
  });

  it('the sale and its operation are saved together or not at all', () => {
    expect(() => registerSalesSession([item(COFFEE, { quantity: 0.0001 })], TODAY)).toThrow('3 decimales');
    expect(() => registerSalesSession(Array.from({ length: 101 }, () => item(COFFEE)), TODAY)).toThrow('100 líneas');
    expect(getDb().select().from(sales).all()).toEqual([]);
    expect(log()).toEqual([]);
  });

  it('a past day is its noon in Havana and a future one is refused', () => {
    registerSalesSession([item(COFFEE)], '2026-11-18');
    expect(getDb().select().from(sales).all()[0].occurredAt).toBe('2026-11-18T17:00:00.000Z');
    expect(() => registerSalesSession([item(COFFEE)], '2026-11-21')).toThrow('futura');
  });

  it('the stock is the server snapshot plus what it does not know yet', async () => {
    registerSalesSession([item(COFFEE, { quantity: 4 })], TODAY);
    expect(await calculateStock(COFFEE)).toBe(6);
    expect(await verifySessionStock([item(COFFEE, { quantity: 7 })])).toMatchObject([{ currentStock: 6, resultingStock: -1 }]);
    const [{ id }] = log();
    applied(id);
    expect(await calculateStock(COFFEE)).toBe(6);
    // Applied before the snapshot was taken: already counted in it.
    applied(id, '2026-11-20T15:59:00Z');
    expect(await calculateStock(COFFEE)).toBe(10);
  });

  it('edits before sending rewrite the operation; after sending, they correct the sale', async () => {
    registerSalesSession([item(COFFEE), item(RICE)], TODAY);
    const [coffee, rice] = await listSales();
    await updateSale(coffee.id, { quantity: 3 });
    expect(log()).toHaveLength(1);
    const [first] = log();
    applied(first.id);

    await cancelSale(rice.id);
    expect(log()).toMatchObject([{ status: 'applied' }, { status: 'pending', op: { type: 'sale.correct', dependsOn: first.id, payload: { lines: [{ quantity: 3 }] } } }]);
    await cancelSale(coffee.id);
    expect(log()[1]).toMatchObject({ op: { type: 'sale.void', payload: { saleId: first.id } }, notBefore: '2026-11-20T16:00:10.000Z' });
    // Undoing everything sends nothing.
    await restoreSale(coffee.id);
    await restoreSale(rice.id);
    expect(log().map(({ status }) => status)).toEqual(['applied', 'superseded']);
  });

  it('the "costo" payment of the history screen is a cost sale, and survives a discard', async () => {
    registerSalesSession([item(COFFEE)], TODAY);
    const [{ id }] = await listSales();
    await updateSale(id, { paymentMethod: 'costo' });
    expect(log()[0].op).toMatchObject({ payload: { lines: [{ paymentMethod: 'cash', isCostSale: true }] } });
    applied(log()[0].id);
    const [before] = await listSales();
    await updateSale(id, { quantity: 9, paymentMethod: 'efectivo' });
    rejected(log()[1].id);
    discardOperation(log()[1].id);
    expect(await listSales()).toEqual([before]);
  });

  it('a sale from before the link cannot be changed', async () => {
    const id = seedSale(COFFEE);
    await expect(updateSale(id, { quantity: 9 })).rejects.toHaveProperty('message', expect.stringContaining('anterior a la vinculación'));
    expect(getDb().select().from(sales).where(eq(sales.id, id)).all()[0].quantity).toBe(1);
  });

  it('the permissions of the lease are checked by operation', async () => {
    getDb().update(syncState).set({ permissions: ['sales:create'] }).run();
    registerSalesSession([item(COFFEE)], TODAY);
    const [sale] = await listSales();
    // Not sent yet: it is still the same sale.
    await updateSale(sale.id, { quantity: 5 });
    applied(log()[0].id);
    await expect(cancelSale(sale.id)).rejects.toHaveProperty('message', expect.stringContaining('No tienes permiso'));
    expect((await listSales())[0].cancelled).toBe(false);
    await expect(registerEntry({ productId: COFFEE, quantity: 1, unitCostPrice: 1, date: TODAY })).rejects.toHaveProperty('name', 'UserError');
    getDb().update(syncState).set({ permissions: [] }).run();
    expect(() => registerSalesSession([item(COFFEE)], TODAY)).toThrow('registrar ventas');
  });

  it('another user signs in: their operations carry their name and no borrowed lease', () => {
    switchUser(OTHER_USER);
    expect(getLink()).toMatchObject({ userId: OTHER_USER, leaseId: null, permissions: null, etag: null });
    registerSalesSession([item(COFFEE)], TODAY);
    expect(log()[0].op).toMatchObject({ authorUserId: OTHER_USER, leaseId: null });
  });

  it('tells its listeners', () => {
    const listener = jest.fn();
    const stop = onLogChange(listener);
    registerSalesSession([item(COFFEE)], TODAY);
    stop();
    registerSalesSession([item(COFFEE)], TODAY);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('movements of a linked register', () => {
  beforeEach(() => link());

  it('an entry blends the average with the stock of the server and is corrected as one document', async () => {
    await registerEntry({ productId: COFFEE, quantity: 10, unitCostPrice: 80.5, date: TODAY, notes: '  Lote 3 ' });
    expect(getDb().select().from(products).where(eq(products.id, COFFEE)).all()[0].averageCost).toBeCloseTo((60.505 + 80.5) / 2);
    const { id } = movement();
    expect(log()).toMatchObject([
      { id, op: { type: 'inventory.record', payload: { kind: 'entry', productId: COFFEE, quantity: 10, unitCost: { amount: 8_050 }, notes: 'Lote 3' } } },
    ]);
    applied(id);
    await updateEntry(id, { productId: RICE, quantity: 4, unitCostPrice: 80.5, date: '2026-11-19' });
    expect(log()[1]).toMatchObject({
      op: { type: 'inventory.correct', payload: { documentId: id, movement: { productId: RICE, quantity: 4, occurredAt: '2026-11-19T17:00:00.000Z' } } },
      stockDeltas: [{ productId: COFFEE, delta: -10 }, { productId: RICE, delta: 4 }],
    });
    await cancelEntry(id);
    expect(log()[1].op.type).toBe('inventory.reverse');
  });

  it('exits and signed adjustments', async () => {
    await registerOutflow({ productId: COFFEE, type: 'merma', quantity: 1, unitCostPrice: 60, date: TODAY });
    await registerOutflow({ productId: COFFEE, type: 'retiro_owner', quantity: 1, unitCostPrice: 60, date: TODAY });
    await registerOutflow({ productId: COFFEE, type: 'ajuste', quantity: -3, unitCostPrice: 60, date: TODAY });
    expect(log().map(({ op }) => op.payload)).toMatchObject([
      { kind: 'exit', reason: 'shrinkage', quantity: 1 },
      { kind: 'exit', reason: 'owner_withdrawal', quantity: 1 },
      { kind: 'adjustment', quantityDelta: -3 },
    ]);
    expect(await calculateStock(COFFEE)).toBe(5);
    const [first] = log();
    await cancelOutflow(first.aggregateId);
    expect(log()[0].status).toBe('superseded');
    await restoreOutflow(first.aggregateId);
    expect(log().at(-1)).toMatchObject({ status: 'pending', aggregateId: first.aggregateId });
  });

  it('a movement from before the link cannot be changed', async () => {
    const id = seedOutflow(COFFEE);
    await expect(updateOutflow(id, { quantity: 5 })).rejects.toHaveProperty('name', 'UserError');
    await expect(updateOutflow(COFFEE, { quantity: 5 })).resolves.toBeUndefined();
    expect(movement().quantity).toBe(1);
  });
});

describe('the catalog belongs to the web', () => {
  it('every local change is refused', async () => {
    link();
    const [product] = await listProducts();
    for (const write of [() => createProduct(product), () => updateProduct(product.id, product), () => archiveProduct(product.id)]) {
      await expect(write()).rejects.toHaveProperty('message', 'Los productos se administran en la web.');
    }
  });
});

describe('discarding a rejected operation', () => {
  beforeEach(() => link());

  it('a correction goes back to what the server has', async () => {
    registerSalesSession([item(COFFEE), item(RICE)], TODAY);
    applied(log()[0].id);
    const [coffee, rice] = await listSales();
    await updateSale(coffee.id, { quantity: 9, appliedPrice: 1, paymentMethod: 'transferencia' });
    await cancelSale(rice.id);
    rejected(log()[1].id);
    discardOperation(log()[1].id);
    expect(await listSales()).toEqual(expect.arrayContaining([coffee, rice]));
    expect(log().map(({ status }) => status)).toEqual(['applied', 'discarded']);
    expect(getLink()!.etag).toBeNull();
    expect(await calculateStock(COFFEE)).toBe(8);
  });

  it('a movement recovers every field', async () => {
    await registerEntry({ productId: COFFEE, quantity: 10, unitCostPrice: 80, date: '2026-11-18', notes: 'a' });
    const before = movement();
    applied(before.id);
    await updateEntry(before.id, { productId: RICE, quantity: 1, unitCostPrice: 1, date: TODAY });
    rejected(log()[1].id);
    discardOperation(log()[1].id);
    expect(movement()).toEqual(before);

    await updateOutflow(before.id, { type: 'ajuste', quantity: -2 });
    applied(log()[2].id);
    await updateOutflow(before.id, { type: 'merma', quantity: 2 });
    applied(log()[3].id);
    await cancelOutflow(before.id);
    rejected(log()[4].id);
    discardOperation(log()[4].id);
    expect(movement()).toMatchObject({ type: 'merma', quantity: 2, cancelled: false });
  });

  it('what the server never got is cancelled, and can be recorded again', async () => {
    await registerOutflow({ productId: COFFEE, type: 'retiro_owner', quantity: 99, unitCostPrice: 60, date: TODAY });
    const [{ id }] = log();
    rejected(id);
    expect(await calculateStock(COFFEE)).toBe(-89);
    discardOperation(id);
    expect(movement().cancelled).toBe(true);
    expect(await calculateStock(COFFEE)).toBe(10);
    await restoreOutflow(id);
    expect(log()[1]).toMatchObject({ op: { type: 'inventory.record' } });
    expect(log()[1].id).not.toBe(id);
  });

  it('if the web had already reversed it, it ends up cancelled', async () => {
    registerSalesSession([item(COFFEE)], TODAY);
    applied(log()[0].id);
    await updateSale((await listSales())[0].id, { quantity: 1 });
    rejected(log()[1].id, 'ALREADY_REVERSED');
    discardOperation(log()[1].id);
    expect(await listSales()).toEqual([]);
    expect(log().map(({ status }) => status)).toEqual(['superseded', 'discarded']);
  });

  it('ignores one that is not rejected and waits for one on its way', async () => {
    registerSalesSession([item(COFFEE)], TODAY);
    const [{ id }] = log();
    discardOperation(id);
    expect(log()[0].status).toBe('pending');
    rejected(id);
    getDb().insert(syncOperations).values({ ...log()[0], seq: undefined, id: RICE, status: 'in_flight', attempts: 1 }).run();
    expect(() => discardOperation(id)).toThrow('en camino');
    expect(log()[0].status).toBe('rejected');
  });
});
