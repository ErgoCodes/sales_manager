import type { OnboardingProduct, SyncPullResponse } from '@monaco/contracts';
import { effectiveUnitCost, fromThousandths, toMinorUnits } from '@monaco/domain';

import { getDb } from '../client';
import { UserError } from '../errors';
import { calculateAllStocks } from '../queries';
import { products, syncState } from '../schema';
import { getLink } from './state';
import { saveSnapshotIn } from './store';

/** The server's limit: the upload is one transaction. */
const MAX_PRODUCTS = 1000;

/** The local catalog with its current stock, to open the books of a tenant without products. */
export async function onboardingProducts(): Promise<OnboardingProduct[]> {
  const stocks = await calculateAllStocks();
  const rows = getDb().select().from(products).all();
  if (rows.length > MAX_PRODUCTS) throw new UserError(`La caja tiene ${rows.length} productos y se pueden subir hasta ${MAX_PRODUCTS}.`);
  const minor = (amount: number | null) => (amount === null ? null : toMinorUnits(Math.max(0, amount)));
  return rows.map((row) => ({
    id: row.id,
    name: row.name.trim().slice(0, 200),
    unitOfMeasure: row.unitOfMeasure.trim().slice(0, 32) || 'ud',
    category: row.category?.trim().slice(0, 64) || null,
    costPrice: minor(row.costPrice),
    cashPrice: minor(row.cashPrice),
    transferPrice: minor(row.transferPrice),
    lowStockThreshold: row.lowStockThreshold,
    expirationDate: row.expirationDate?.slice(0, 10) || null,
    archived: !row.active,
    // A negative stock is a mistake of the past: the server opens at zero.
    openingStock: Math.max(0, fromThousandths(Math.round((stocks.get(row.id) ?? 0) * 1000))),
    openingUnitCost: toMinorUnits(Math.max(0, effectiveUnitCost(row))),
  }));
}

export function localProductIds(): string[] {
  return getDb().select({ id: products.id }).from(products).all().map(({ id }) => id);
}

/** From here on every write of the register is also an operation for the server. */
export function saveLink(input: { userId: string; currency: string; snapshot: SyncPullResponse; etag: string | null; now?: Date }): void {
  const { userId, currency, snapshot, etag } = input;
  const now = (input.now ?? new Date()).toISOString();
  getDb().transaction((tx) => {
    if (getLink(tx)) throw new UserError('Esta caja ya está vinculada.');
    tx.insert(syncState)
      .values({
        id: 1,
        tenantId: snapshot.tenant.id,
        tenantName: snapshot.tenant.name,
        locationId: snapshot.location.id,
        locationName: snapshot.location.name,
        currency,
        timeZone: snapshot.tenant.timeZone,
        userId,
        permissions: null,
        asOf: snapshot.asOf,
        linkedAt: now,
        lastSyncAt: now,
      })
      .run();
    saveSnapshotIn(tx, snapshot, etag);
  });
}
