import { eq, sql } from 'drizzle-orm';

import { getDb } from '../client';
import { cancelEntry, registerEntry, restoreEntry, updateEntry } from '../movements';
import { products, warehouseMovements } from '../schema';
import { resetDb, seedEntry, seedProduct } from './helpers';

/**
 * Every function here writes a movement and then the product's average cost.
 * The trigger makes that second write fail, as if the app died in between:
 * nothing may be left behind. Assertions read the message because the native
 * SqliteError may belong to another Jest realm, where `toThrow` ignores it.
 */
function failProductUpdates() {
  getDb().run(
    sql.raw(`CREATE TRIGGER fail_products BEFORE UPDATE ON productos BEGIN SELECT RAISE(ABORT, 'boom'); END`),
  );
}

function averageCostOf(id: ReturnType<typeof seedProduct>) {
  const [row] = getDb()
    .select({ averageCost: products.averageCost })
    .from(products)
    .where(eq(products.id, id))
    .all();
  return row.averageCost;
}

const movements = () => getDb().select().from(warehouseMovements).all();

beforeEach(() => {
  getDb().run(sql.raw('DROP TRIGGER IF EXISTS fail_products'));
  resetDb();
});
afterAll(() => {
  getDb().run(sql.raw('DROP TRIGGER IF EXISTS fail_products'));
});

describe('escrituras atómicas de entradas', () => {
  it('registerEntry no deja la entrada si falla el costo promedio', async () => {
    const productId = seedProduct();
    failProductUpdates();
    await expect(
      registerEntry({ productId, quantity: 5, unitCostPrice: 20, date: '2026-07-02' }),
    ).rejects.toHaveProperty('message', 'boom');
    expect(movements()).toHaveLength(0);
  });

  it('updateEntry conserva la entrada original si falla el costo promedio', async () => {
    const productId = seedProduct();
    const entryId = seedEntry(productId, { quantity: 10, unitCostPrice: 10 });
    const before = movements();
    failProductUpdates();
    await expect(
      updateEntry(entryId, { productId, quantity: 99, unitCostPrice: 1, date: '2026-07-09' }),
    ).rejects.toHaveProperty('message', 'boom');
    expect(movements()).toEqual(before);
  });

  it('cancelEntry y restoreEntry no cambian el estado si falla el costo promedio', async () => {
    const productId = seedProduct();
    const active = seedEntry(productId);
    const cancelled = seedEntry(productId, { cancelled: true });
    const before = movements();
    failProductUpdates();
    await expect(cancelEntry(active)).rejects.toHaveProperty('message', 'boom');
    await expect(restoreEntry(cancelled)).rejects.toHaveProperty('message', 'boom');
    expect(movements()).toEqual(before);
  });

  it('updateEntry recalcula también el producto que pierde la entrada', async () => {
    const from = seedProduct({ costPrice: 45, averageCost: 45 });
    const to = seedProduct({ costPrice: 45, averageCost: 45 });
    seedEntry(from, { quantity: 10, unitCostPrice: 10 });
    const moved = seedEntry(from, { quantity: 10, unitCostPrice: 30 });

    await updateEntry(moved, { productId: to, quantity: 10, unitCostPrice: 30, date: '2026-07-02' });

    expect(averageCostOf(from)).toBe(10);
    expect(averageCostOf(to)).toBe(30);
  });
});
