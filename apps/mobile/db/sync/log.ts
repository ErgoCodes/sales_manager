import type { SyncMovement, SyncOperationType } from '@monaco/contracts';
import { businessDateIn, fromMinorUnits, LEGACY_MOVEMENT_KIND, LEGACY_PAYMENT_METHOD, toMinorUnits, toThousandths } from '@monaco/domain';
import { type AggregateContent, type AggregateKind, baseOf, planAggregate, type StoredOperation } from '@monaco/sync';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { type DbClient, getDb } from '../client';
import { UserError } from '../errors';
import { newId } from '../ids';
import { sales, syncOperations, type SyncOperationRow, type SyncState, syncState, warehouseMovements } from '../schema';
import { getLink } from './state';

/** The server's limit of lines per document and of characters per note (`@monaco/contracts`). */
const MAX_LINES = 100;
const MAX_NOTES = 500;

/** `local`: the user did something. `sync`: the engine moved the queue. */
export type LogChange = 'local' | 'sync';
const listeners = new Set<(change: LogChange) => void>();
/** Called when the log changes. It may run before the transaction commits: only schedule work in it. */
export function onLogChange(listener: (change: LogChange) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function notifyLogChange(change: LogChange): void {
  for (const listener of listeners) listener(change);
}

/**
 * Writes in the log what the server must do so this ticket matches the local rows. Call it
 * at the end of the same transaction that changed them: both are saved, or neither is.
 */
export function trackSale(tx: DbClient, ticketId: string, isNew = false): void {
  track(tx, 'sale', ticketId, isNew);
}

export function trackMovement(tx: DbClient, movementId: string, isNew = false): void {
  track(tx, 'movement', movementId, isNew);
}

function track(tx: DbClient, kind: AggregateKind, aggregateId: string, isNew: boolean): void {
  const link = getLink(tx);
  if (!link) return;
  const history = historyOf(tx, aggregateId);
  if (!isNew && history.length === 0) {
    throw new UserError('Esta operación es anterior a la vinculación de la caja. Corrige el inventario con un ajuste.');
  }
  const { content, rowIds } = kind === 'sale' ? saleContent(tx, aggregateId, link) : movementContent(tx, aggregateId, link);
  const now = new Date();
  const plan = planAggregate(history, content, {
    aggregateId,
    kind,
    authorUserId: link.userId,
    locationId: link.locationId,
    leaseId: link.leaseId,
    now,
    newId,
  });
  if (plan.type === 'none') return;
  if (plan.type === 'supersede') close(tx, plan.ids, 'superseded');
  else {
    assertAllowed(link, plan.draft.op.type);
    const { op, result, notBefore, stockDeltas } = plan.draft;
    const values = { op, result, rowIds, notBefore, stockDeltas: [...stockDeltas] };
    if (plan.type === 'rewrite') tx.update(syncOperations).set(values).where(eq(syncOperations.id, plan.id)).run();
    else {
      close(tx, plan.supersede, 'superseded');
      tx.insert(syncOperations)
        .values({ ...values, id: op.id, aggregateId, kind, status: 'pending', flags: [], createdAt: now.toISOString() })
        .run();
    }
  }
  notifyLogChange('local');
}

/** Only to warn early: the server decides again when it receives the operation. */
function assertAllowed({ permissions }: SyncState, type: SyncOperationType): void {
  if (permissions === null) return;
  const [needed, action] =
    type === 'sale.record' ? ['sales:create', 'registrar ventas'] : type.startsWith('sale.') ? ['sales:void', 'cambiar ni anular ventas ya enviadas'] : ['inventory:write', 'mover el inventario'];
  if (!permissions.includes(needed)) throw new UserError(`No tienes permiso para ${action} en este punto de venta.`);
}

export function historyOf(db: DbClient, aggregateId: string): StoredOperation[] {
  return db.select().from(syncOperations).where(eq(syncOperations.aggregateId, aggregateId)).orderBy(asc(syncOperations.seq)).all().map(toStored);
}

export function toStored(row: SyncOperationRow): StoredOperation {
  const { seq, op, aggregateId, result, status, attempts, notBefore, appliedAt, code, flags, stockDeltas } = row;
  return { seq, op, aggregateId, result, status, attempts, notBefore, appliedAt, code, flags, stockDeltas };
}

function close(tx: DbClient, ids: readonly string[], status: 'superseded' | 'discarded'): void {
  if (ids.length > 0) tx.update(syncOperations).set({ status }).where(inArray(syncOperations.id, [...ids])).run();
}

interface LocalContent {
  content: AggregateContent | null;
  /** Rows of the content, in the order of its lines. */
  rowIds: string[];
}

function saleContent(tx: DbClient, ticketId: string, { currency }: SyncState): LocalContent {
  const lines = tx
    .select()
    .from(sales)
    .where(and(eq(sales.ticketId, ticketId), eq(sales.cancelled, false)))
    // As they were added to the cart: ids made in the same millisecond have no order.
    .orderBy(sql`rowid`)
    .all();
  if (lines.length === 0) return { content: null, rowIds: [] };
  if (lines.length > MAX_LINES) throw new UserError(`Una venta admite como máximo ${MAX_LINES} líneas. Divídela en dos.`);
  return {
    content: {
      kind: 'sale',
      sale: {
        occurredAt: occurredAtOf(lines[0]),
        lines: lines.map((line) => ({
          productId: line.productId,
          quantity: quantityOf(line.quantity),
          unitPrice: money(line.appliedPrice, currency),
          discountPercent: Math.round(line.discountPercent * 100) / 100,
          ...paymentOf(line),
        })),
      },
    },
    rowIds: lines.map(({ id }) => id),
  };
}

/** The history screen can turn a line into "costo": for the server, a cost sale paid in cash. */
function paymentOf({ paymentMethod, isCostSale }: { paymentMethod: string; isCostSale: boolean }) {
  if (paymentMethod === 'costo') return { paymentMethod: LEGACY_PAYMENT_METHOD.efectivo, isCostSale: true };
  return { paymentMethod: LEGACY_PAYMENT_METHOD[paymentMethod as keyof typeof LEGACY_PAYMENT_METHOD], isCostSale };
}

function movementContent(tx: DbClient, id: string, { currency }: SyncState): LocalContent {
  const [row] = tx.select().from(warehouseMovements).where(eq(warehouseMovements.id, id)).all();
  if (!row || row.cancelled) return { content: null, rowIds: [] };
  const notes = row.notes?.trim().slice(0, MAX_NOTES);
  const common = { occurredAt: occurredAtOf(row), productId: row.productId, ...(notes ? { notes } : {}) };
  const kind = LEGACY_MOVEMENT_KIND[row.type as keyof typeof LEGACY_MOVEMENT_KIND];
  const quantity = quantityOf(row.quantity);
  const movement: SyncMovement =
    kind === 'entry'
      ? { kind, ...common, quantity, unitCost: money(row.unitCostPrice, currency) }
      : kind === 'adjustment'
        ? { kind, ...common, quantityDelta: quantity }
        : { kind: 'exit', reason: kind, ...common, quantity };
  return { content: { kind: 'movement', movement }, rowIds: [id] };
}

/** Rows of a linked register always have it; the noon of the day covers one written by an older version. */
function occurredAtOf({ occurredAt, date }: { occurredAt: string | null; date: string }): string {
  return occurredAt ?? `${date.slice(0, 10)}T12:00:00.000Z`;
}

function quantityOf(quantity: number): number {
  try {
    toThousandths(quantity);
    return quantity;
  } catch {
    throw new UserError('La cantidad admite como máximo 3 decimales.');
  }
}

function money(amount: number, currency: string) {
  return { amount: toMinorUnits(amount), currency: currency as 'CUP' };
}

/**
 * The user gives up on a rejected change: the ticket or movement goes back to what the
 * server has, or is cancelled if the server never got it. The log keeps the operation.
 */
export function discardOperation(id: string): void {
  getDb().transaction((tx) => {
    const [row] = tx.select().from(syncOperations).where(eq(syncOperations.id, id)).all();
    if (!row || row.status !== 'rejected') return;
    const rows = tx.select().from(syncOperations).where(eq(syncOperations.aggregateId, row.aggregateId)).orderBy(asc(syncOperations.seq)).all();
    if (rows.some(({ status, attempts }) => status === 'in_flight' || (status === 'pending' && attempts > 0))) {
      throw new UserError('Hay un cambio de esta operación en camino. Sincroniza y vuelve a intentarlo.');
    }
    close(
      tx,
      rows.filter(({ status }) => status === 'rejected' || status === 'pending').map((r) => r.id),
      'discarded',
    );
    if (row.code === 'ALREADY_REVERSED') {
      closeReversed(tx, row.kind, row.aggregateId);
    } else {
      const history = historyOf(tx, row.aggregateId);
      const base = baseOf(history);
      const rowIds = rows.find((r) => r.id === base?.op.id)?.rowIds ?? [];
      revert(tx, row.kind, row.aggregateId, base?.result ?? null, rowIds);
    }
    // The next pull brings everything again: it may have a reversal that waited for this.
    tx.update(syncState).set({ etag: null }).run();
  });
  notifyLogChange('local');
}

/** The document was reversed in the web: the local rows are cancelled and its history is closed. */
export function closeReversed(tx: DbClient, kind: AggregateKind, aggregateId: string): void {
  close(
    tx,
    historyOf(tx, aggregateId)
      .filter(({ status }) => status === 'applied')
      .map(({ op }) => op.id),
    'superseded',
  );
  revert(tx, kind, aggregateId, null, []);
}

function revert(tx: DbClient, kind: AggregateKind, aggregateId: string, content: AggregateContent | null, rowIds: readonly string[]): void {
  if (kind === 'sale') {
    tx.update(sales).set({ cancelled: true }).where(eq(sales.ticketId, aggregateId)).run();
    if (content?.kind !== 'sale') return;
    content.sale.lines.forEach((line, index) => {
      const [row] = tx.select().from(sales).where(eq(sales.id, rowIds[index])).all();
      const appliedPrice = fromMinorUnits(line.unitPrice.amount);
      tx.update(sales)
        .set({
          quantity: line.quantity,
          appliedPrice,
          paymentMethod: line.isCostSale && !row.isCostSale ? 'costo' : line.paymentMethod === 'cash' ? 'efectivo' : 'transferencia',
          profit: row.isCostSale ? 0 : (appliedPrice - row.costAtSale) * line.quantity,
          cancelled: false,
        })
        .where(eq(sales.id, row.id))
        .run();
    });
    return;
  }
  const byId = eq(warehouseMovements.id, aggregateId);
  if (content?.kind !== 'movement') {
    tx.update(warehouseMovements).set({ cancelled: true }).where(byId).run();
    return;
  }
  const { movement } = content;
  const [link] = tx.select({ timeZone: syncState.timeZone }).from(syncState).all();
  tx.update(warehouseMovements)
    .set({
      productId: movement.productId,
      type: movement.kind === 'entry' ? 'entrada' : movement.kind === 'adjustment' ? 'ajuste' : movement.reason === 'shrinkage' ? 'merma' : 'retiro_owner',
      quantity: movement.kind === 'adjustment' ? movement.quantityDelta : movement.quantity,
      ...(movement.kind === 'entry' ? { unitCostPrice: fromMinorUnits(movement.unitCost.amount) } : {}),
      occurredAt: movement.occurredAt,
      date: businessDateIn(new Date(movement.occurredAt), link.timeZone),
      notes: movement.notes ?? null,
      cancelled: false,
    })
    .where(byId)
    .run();
}
