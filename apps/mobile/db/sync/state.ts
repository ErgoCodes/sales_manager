import { businessDateIn, occurredAtFromBusinessDate, projectStock } from '@monaco/domain';
import { format } from 'date-fns';
import { and, eq, gt, inArray, or } from 'drizzle-orm';

import { type DbClient, getDb } from '../client';
import { UserError } from '../errors';
import { serverStock, syncOperations, syncState, type SyncState } from '../schema';

/** The link of this register with a location of the server, or null when it works on its own. */
export function getLink(db: DbClient = getDb()): SyncState | null {
  return db.select().from(syncState).all()[0] ?? null;
}

/** The current business day: the tenant's when linked, the phone's otherwise. */
export function businessToday(now = new Date()): string {
  const link = getLink();
  return link ? businessDateIn(now, link.timeZone) : format(now, 'yyyy-MM-dd');
}

/** `occurred_at` of something recorded with only a business date; null when not linked, as before. */
export function occurredAtFor(db: DbClient, date: string, now = new Date()): string | null {
  const link = getLink(db);
  if (!link) return null;
  const day = date.slice(0, 10);
  if (day > businessDateIn(now, link.timeZone)) throw new UserError('La fecha no puede ser futura.');
  return occurredAtFromBusinessDate(day, link.timeZone, now).toISOString();
}

/** In a linked register the catalog belongs to the web. */
export function assertCatalogIsLocal(): void {
  if (getLink()) throw new UserError('Los productos se administran en la web.');
}

/**
 * Stock of the linked location: the server's snapshot plus the local operations it does not
 * include yet. Null when not linked: the caller adds up the local movements, as always.
 */
export function linkedStock(db: DbClient): Map<string, number> | null {
  const link = getLink(db);
  if (!link) return null;
  const operations = db
    .select({ status: syncOperations.status, appliedAt: syncOperations.appliedAt, stockDeltas: syncOperations.stockDeltas })
    .from(syncOperations)
    .where(
      or(
        inArray(syncOperations.status, ['pending', 'in_flight', 'rejected']),
        and(eq(syncOperations.status, 'applied'), gt(syncOperations.appliedAt, link.asOf)),
      ),
    )
    .all();
  const snapshot = db.select().from(serverStock).all();
  return projectStock(new Map(snapshot.map(({ productId, quantity }) => [productId, quantity])), link.asOf, operations);
}

/**
 * Someone signed in. What is recorded from now on is theirs; the lease and the permissions
 * were the previous user's, so both wait for the next pull.
 */
export function switchUser(userId: string): void {
  const link = getLink();
  if (!link || link.userId === userId) return;
  getDb().update(syncState).set({ userId, leaseId: null, leaseExpiresAt: null, permissions: null, etag: null }).run();
}

export function markSynced(now = new Date()): void {
  getDb().update(syncState).set({ lastSyncAt: now.toISOString() }).run();
}
