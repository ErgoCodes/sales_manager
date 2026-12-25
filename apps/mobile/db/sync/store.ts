import type { SyncPullResponse } from '@monaco/contracts';
import { fromMinorUnits } from '@monaco/domain';
import { baseOf, type OperationUpdate, type StoredOperation, type SyncStore } from '@monaco/sync';
import { asc, eq, inArray, ne } from 'drizzle-orm';

import { type DbClient, getDb } from '../client';
import { products, serverStock, syncLeases, syncOperations, syncState } from '../schema';
import { closeReversed, historyOf, notifyLogChange, toStored } from './log';
import { getLink } from './state';

const UNRESOLVED = ['pending', 'in_flight', 'rejected'] as const;

export function unresolvedOperations(db: DbClient = getDb()): StoredOperation[] {
  return db
    .select()
    .from(syncOperations)
    .where(inArray(syncOperations.status, [...UNRESOLVED]))
    .orderBy(asc(syncOperations.seq))
    .all()
    .map(toStored);
}

/** The log and the snapshot in SQLite, for the engine of `@monaco/sync`. */
export const sqliteSyncStore: SyncStore = {
  unresolved: () => unresolvedOperations(),

  update(changes: readonly OperationUpdate[]) {
    getDb().transaction((tx) => {
      for (const { id, flags, appliedAt, ...change } of changes) {
        tx.update(syncOperations)
          .set({
            ...change,
            ...(flags ? { flags: [...flags] } : {}),
            // One format for every server time: they are compared as text.
            ...(appliedAt !== undefined ? { appliedAt: appliedAt === null ? null : iso(appliedAt) } : {}),
          })
          .where(eq(syncOperations.id, id))
          .run();
      }
    });
    notifyLogChange('sync');
  },

  leaseTokens(ids) {
    if (ids.length === 0) return new Map();
    const rows = getDb().select().from(syncLeases).where(inArray(syncLeases.id, [...ids])).all();
    return new Map(rows.map(({ id, token }) => [id, token]));
  },

  etag: () => getLink()?.etag ?? null,

  saveSnapshot(snapshot, etag) {
    getDb().transaction((tx) => saveSnapshotIn(tx, snapshot, etag));
    notifyLogChange('sync');
  },
};

/** Needs the `sync_state` row: it says the currency of the register. */
export function saveSnapshotIn(tx: DbClient, snapshot: SyncPullResponse, etag: string | null): void {
  const link = getLink(tx);
  if (!link) return;
  const { permissionLease: lease, tenant, location } = snapshot;

  saveCatalog(tx, snapshot, link.currency);
  applyWebReversals(tx, snapshot.reversedDocuments);

  tx.insert(syncLeases).values({ id: lease.id, token: lease.token, expiresAt: lease.expiresAt }).onConflictDoNothing().run();
  const inUse = new Set([lease.id, ...unresolvedOperations(tx).flatMap(({ op }) => op.leaseId ?? [])]);
  for (const { id } of tx.select({ id: syncLeases.id }).from(syncLeases).all()) {
    if (!inUse.has(id)) tx.delete(syncLeases).where(eq(syncLeases.id, id)).run();
  }

  tx.update(syncState)
    .set({
      tenantName: tenant.name,
      timeZone: tenant.timeZone,
      locationName: location.name,
      permissions: lease.permissions,
      leaseId: lease.id,
      leaseExpiresAt: lease.expiresAt,
      asOf: iso(snapshot.asOf),
      etag,
    })
    .run();
}

/**
 * The whole catalog of the server, in the register's currency. A local product that is not
 * in it is archived, never deleted: old sales still refer to it.
 */
function saveCatalog(tx: DbClient, snapshot: SyncPullResponse, currency: string): void {
  const { permissions } = snapshot.permissionLease;
  const seesCosts = permissions.includes('catalog:write') || permissions.includes('inventory:write');
  const major = (money: { amount: number } | null) => (money === null ? null : fromMinorUnits(money.amount));
  const known = new Set<string>();

  tx.delete(serverStock).run();
  for (const product of snapshot.products) {
    if (product.currency !== currency) continue;
    known.add(product.id);
    const values = {
      name: product.name,
      unitOfMeasure: product.unitOfMeasure,
      category: product.category,
      cashPrice: major(product.cashPrice),
      transferPrice: major(product.transferPrice),
      lowStockThreshold: product.lowStockThreshold,
      expirationDate: product.expirationDate,
      active: product.archivedAt === null,
      // Whoever cannot see costs must not find the previous user's in the phone.
      costPrice: seesCosts ? major(product.costPrice) : null,
      averageCost: seesCosts ? (major(product.averageCost) ?? 0) : 0,
    };
    tx.insert(products).values({ id: product.id, ...values }).onConflictDoUpdate({ target: products.id, set: values }).run();
    tx.insert(serverStock).values({ productId: product.id, quantity: product.stock }).run();
  }
  for (const { id } of tx.select({ id: products.id }).from(products).where(eq(products.active, true)).all()) {
    if (!known.has(id)) tx.update(products).set({ active: false }).where(eq(products.id, id)).run();
  }
}

/**
 * A document reversed in the web is cancelled here too, unless the register has something
 * to say about it: then the server rejects that operation and the user decides.
 */
function applyWebReversals(tx: DbClient, reversed: readonly string[]): void {
  for (let i = 0; i < reversed.length; i += 500) {
    const rows = tx
      .select({ id: syncOperations.id, aggregateId: syncOperations.aggregateId, kind: syncOperations.kind, status: syncOperations.status })
      .from(syncOperations)
      .where(inArray(syncOperations.id, reversed.slice(i, i + 500)))
      .all();
    for (const { id, aggregateId, kind, status } of rows) {
      if (status !== 'applied') continue;
      const history = historyOf(tx, aggregateId);
      const busy = history.some((stored) => (UNRESOLVED as readonly string[]).includes(stored.status));
      const live = baseOf(history);
      if (!busy && live?.op.id === id && live.result !== null) closeReversed(tx, kind, aggregateId);
    }
  }
}

/**
 * After restoring a backup, the server may have operations the file still has as never sent:
 * they are marked as sent, so they are corrected instead of rewritten, and the snapshot is
 * downloaded again.
 */
export function afterRestore(): void {
  getDb().transaction((tx) => {
    tx.update(syncOperations).set({ attempts: 1 }).where(inArray(syncOperations.id, unsentIds(tx))).run();
    tx.update(syncState).set({ etag: null }).run();
  });
}

function unsentIds(tx: DbClient): string[] {
  return tx
    .select({ id: syncOperations.id, attempts: syncOperations.attempts })
    .from(syncOperations)
    .where(ne(syncOperations.status, 'applied'))
    .all()
    .filter(({ attempts }) => attempts === 0)
    .map(({ id }) => id);
}

const iso = (instant: string): string => new Date(instant).toISOString();
