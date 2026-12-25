import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { type DbClient, getDb } from './client';
import { recalculateAverageCostFromScratchIn, recalculateAverageCostIn } from './queries';
import { newId } from './ids';
import { products, warehouseMovements } from './schema';
import { trackMovement } from './sync/log';
import { getLink, occurredAtFor } from './sync/state';

interface EntryData {
  productId: string;
  quantity: number;
  unitCostPrice: number;
  salePrice?: number | null;
  date: string;
  notes?: string | null;
}

function saveAverageCost(tx: DbClient, productId: string, averageCost: number): void {
  tx.update(products).set({ averageCost }).where(eq(products.id, productId)).run();
}

function refreshAverageCost(tx: DbClient, productId: string): void {
  // The entries of other registers are missing here: the next pull brings the right average.
  if (getLink(tx)) return;
  saveAverageCost(tx, productId, recalculateAverageCostFromScratchIn(tx, productId));
}

function findProductId(tx: DbClient, movementId: string): string | undefined {
  const [row] = tx
    .select({ productId: warehouseMovements.productId })
    .from(warehouseMovements)
    .where(eq(warehouseMovements.id, movementId))
    .all();
  return row?.productId;
}

/** Only a new date moves the instant: editing a quantity must not change when it happened. */
function occurredAtChange(tx: DbClient, id: string, date: string | undefined): { occurredAt?: string | null } {
  if (date === undefined) return {};
  const [row] = tx.select({ date: warehouseMovements.date }).from(warehouseMovements).where(eq(warehouseMovements.id, id)).all();
  return !row || row.date === date ? {} : { occurredAt: occurredAtFor(tx, date) };
}

export async function registerEntry(data: EntryData): Promise<void> {
  getDb().transaction((tx) => {
    // Antes del INSERT: el promedio mezcla con el stock que había sin esta entrada.
    const averageCost = recalculateAverageCostIn(
      tx,
      data.productId,
      data.quantity,
      data.unitCostPrice,
    );

    const id = newId();
    tx.insert(warehouseMovements)
      .values({
        id,
        occurredAt: occurredAtFor(tx, data.date),
        productId: data.productId,
        type: 'entrada',
        quantity: data.quantity,
        date: data.date,
        unitCostPrice: data.unitCostPrice,
        salePrice: data.salePrice ?? null,
        notes: data.notes ?? null,
      })
      .run();

    saveAverageCost(tx, data.productId, averageCost);
    trackMovement(tx, id, true);
  });
}

/** Devuelve una entrada por su id (para edición). */
export async function getEntryById(id: string) {
  const [row] = await getDb()
    .select({
      id: warehouseMovements.id,
      productId: warehouseMovements.productId,
      productName: products.name,
      unitOfMeasure: products.unitOfMeasure,
      quantity: warehouseMovements.quantity,
      unitCostPrice: warehouseMovements.unitCostPrice,
      salePrice: warehouseMovements.salePrice,
      date: warehouseMovements.date,
      notes: warehouseMovements.notes,
      cancelled: warehouseMovements.cancelled,
      costPrice: products.costPrice,
      cashPrice: products.cashPrice,
      transferPrice: products.transferPrice,
      averageCost: products.averageCost,
    })
    .from(warehouseMovements)
    .innerJoin(products, eq(warehouseMovements.productId, products.id))
    .where(
      and(
        eq(warehouseMovements.id, id),
        eq(warehouseMovements.type, 'entrada'),
      ),
    );
  return row ?? null;
}

/**
 * Actualiza una entrada existente y recalcula el costo promedio del producto.
 * Si la entrada cambia de producto, también el del que la pierde.
 */
export async function updateEntry(
  id: string,
  data: {
    productId: string;
    quantity: number;
    unitCostPrice: number;
    date: string;
    notes?: string | null;
  },
): Promise<void> {
  getDb().transaction((tx) => {
    const previousProductId = findProductId(tx, id);
    if (previousProductId === undefined) return;

    tx.update(warehouseMovements)
      .set({
        productId: data.productId,
        quantity: data.quantity,
        unitCostPrice: data.unitCostPrice,
        date: data.date,
        ...occurredAtChange(tx, id, data.date),
        notes: data.notes ?? null,
      })
      .where(eq(warehouseMovements.id, id))
      .run();

    refreshAverageCost(tx, data.productId);
    if (previousProductId !== data.productId) refreshAverageCost(tx, previousProductId);
    trackMovement(tx, id);
  });
}

function setEntryCancelled(id: string, cancelled: boolean): void {
  getDb().transaction((tx) => {
    const productId = findProductId(tx, id);
    if (productId === undefined) return;

    tx.update(warehouseMovements).set({ cancelled }).where(eq(warehouseMovements.id, id)).run();
    refreshAverageCost(tx, productId);
    trackMovement(tx, id);
  });
}

/** Soft-delete: marca la entrada como anulada y recalcula costo promedio. */
export async function cancelEntry(id: string): Promise<void> {
  setEntryCancelled(id, true);
}

/** Restaura una entrada anulada y recalcula costo promedio. */
export async function restoreEntry(id: string): Promise<void> {
  setEntryCancelled(id, false);
}

interface OutflowData {
  productId: string;
  /** 'merma' | 'retiro_owner' | 'ajuste' */
  type: string;
  /** Para 'ajuste' puede ser negativo (la fórmula de stock lo suma). */
  quantity: number;
  unitCostPrice: number;
  date: string;
  notes?: string | null;
}

/**
 * Registra una salida de almacén que no es venta (T-13): merma, retiro del
 * dueño o ajuste de inventario. A diferencia de una entrada, NO recalcula el
 * costo promedio (el promedio ponderado solo cambia con entradas), lo que deja
 * el costo congelado para valorar la pérdida en reportes (T-19).
 */
export async function registerOutflow(data: OutflowData): Promise<void> {
  getDb().transaction((tx) => {
    const id = newId();
    tx.insert(warehouseMovements)
      .values({
        id,
        occurredAt: occurredAtFor(tx, data.date),
        productId: data.productId,
        type: data.type,
        quantity: data.quantity,
        date: data.date,
        unitCostPrice: data.unitCostPrice,
        salePrice: null,
        notes: data.notes ?? null,
      })
      .run();
    trackMovement(tx, id, true);
  });
}

/** Actualiza los campos editables de una salida existente (T-15). */
export async function updateOutflow(
  id: string,
  data: Partial<{
    productId: string;
    type: string;
    quantity: number;
    unitCostPrice: number;
    date: string;
    notes: string | null;
  }>,
): Promise<void> {
  changeOutflow(id, data);
}

function changeOutflow(id: string, data: Partial<typeof warehouseMovements.$inferInsert>): void {
  getDb().transaction((tx) => {
    const values = { ...data, ...occurredAtChange(tx, id, data.date) };
    const { length } = tx.update(warehouseMovements).set(values).where(eq(warehouseMovements.id, id)).returning({ id: warehouseMovements.id }).all();
    if (length > 0) trackMovement(tx, id);
  });
}

/** Devuelve una salida por su id (para edición T-15). */
export async function getOutflowById(id: string) {
  const [row] = await getDb()
    .select({
      id: warehouseMovements.id,
      productId: warehouseMovements.productId,
      productName: products.name,
      unitOfMeasure: products.unitOfMeasure,
      type: warehouseMovements.type,
      quantity: warehouseMovements.quantity,
      unitCostPrice: warehouseMovements.unitCostPrice,
      date: warehouseMovements.date,
      notes: warehouseMovements.notes,
      cancelled: warehouseMovements.cancelled,
      costPrice: products.costPrice,
      cashPrice: products.cashPrice,
      transferPrice: products.transferPrice,
      averageCost: products.averageCost,
    })
    .from(warehouseMovements)
    .innerJoin(products, eq(warehouseMovements.productId, products.id))
    .where(eq(warehouseMovements.id, id));
  return row ?? null;
}

/** Soft-delete: marca la salida como anulada (T-15). */
export async function cancelOutflow(id: string): Promise<void> {
  changeOutflow(id, { cancelled: true });
}

/** Restaura una salida anulada (undo). */
export async function restoreOutflow(id: string): Promise<void> {
  changeOutflow(id, { cancelled: false });
}

export interface EntrySummary {
  productId: string;
  productName: string;
  unitOfMeasure: string;
  totalQuantity: number;
  totalCostValue: number;
  entriesCount: number;
  lastEntryDate: string;
}

/**
 * Agrupa las entradas de inventario (tipo = 'entrada', cancelled = false) por producto
 * en un rango de fechas opcional. Devuelve cantidad total, valor total a costo,
 * cantidad de entradas y fecha de la última entrada, ordenadas por valor total descendente.
 */
export async function getEntriesSummaryByProduct(
  from?: string,
  to?: string,
): Promise<EntrySummary[]> {
  const conditions = [
    eq(warehouseMovements.type, 'entrada'),
    eq(warehouseMovements.cancelled, false),
  ];
  if (from)
    conditions.push(sql`date(${warehouseMovements.date}) >= date(${from})`);
  if (to)
    conditions.push(sql`date(${warehouseMovements.date}) <= date(${to})`);

  const totalQuantity = sql<number>`COALESCE(SUM(${warehouseMovements.quantity}), 0)`;
  const totalCostValue = sql<number>`COALESCE(SUM(${warehouseMovements.quantity} * ${warehouseMovements.unitCostPrice}), 0)`;
  const entriesCount = sql<number>`COUNT(*)`;
  const lastEntryDate = sql<string>`MAX(${warehouseMovements.date})`;

  const rows = await getDb()
    .select({
      productId: warehouseMovements.productId,
      productName: products.name,
      unitOfMeasure: products.unitOfMeasure,
      totalQuantity,
      totalCostValue,
      entriesCount,
      lastEntryDate,
    })
    .from(warehouseMovements)
    .innerJoin(products, eq(warehouseMovements.productId, products.id))
    .where(and(...conditions))
    .groupBy(warehouseMovements.productId)
    .orderBy(desc(totalCostValue));

  return rows;
}

export interface EntryWithProduct {
  id: string;
  productId: string;
  productName: string;
  unitOfMeasure: string;
  quantity: number;
  unitCostPrice: number;
  date: string;
  notes: string | null;
  cancelled: boolean;
}

interface ListOptions {
  productId?: string;
  dateFrom?: string;
  dateTo?: string;
  includeCancelled?: boolean;
}

export async function listEntries(opts: ListOptions = {}): Promise<EntryWithProduct[]> {
  const conditions = [eq(warehouseMovements.type, 'entrada')];
  if (!opts.includeCancelled) conditions.push(eq(warehouseMovements.cancelled, false));
  if (opts.productId) conditions.push(eq(warehouseMovements.productId, opts.productId));
  if (opts.dateFrom)
    conditions.push(sql`date(${warehouseMovements.date}) >= date(${opts.dateFrom})`);
  if (opts.dateTo)
    conditions.push(sql`date(${warehouseMovements.date}) <= date(${opts.dateTo})`);

  const rows = await getDb()
    .select({
      id: warehouseMovements.id,
      productId: warehouseMovements.productId,
      productName: products.name,
      unitOfMeasure: products.unitOfMeasure,
      quantity: warehouseMovements.quantity,
      unitCostPrice: warehouseMovements.unitCostPrice,
      date: warehouseMovements.date,
      notes: warehouseMovements.notes,
      cancelled: warehouseMovements.cancelled,
    })
    .from(warehouseMovements)
    .innerJoin(products, eq(warehouseMovements.productId, products.id))
    .where(and(...conditions))
    .orderBy(desc(warehouseMovements.date));

  return rows;
}

export interface MovementWithProduct {
  id: string;
  productId: string;
  productName: string;
  unitOfMeasure: string;
  type: string;
  quantity: number;
  unitCostPrice: number;
  date: string;
  notes: string | null;
  cancelled: boolean;
}

interface ListMovementsOptions {
  types?: string[];
  productId?: string;
  dateFrom?: string;
  dateTo?: string;
  includeCancelled?: boolean;
}

/** Lista movimientos de almacén (filtrable por tipo, p. ej. las salidas T-13). */
export async function listMovements(
  opts: ListMovementsOptions = {},
): Promise<MovementWithProduct[]> {
  const conditions = [];
  if (!opts.includeCancelled) conditions.push(eq(warehouseMovements.cancelled, false));
  if (opts.types && opts.types.length > 0)
    conditions.push(inArray(warehouseMovements.type, opts.types));
  if (opts.productId) conditions.push(eq(warehouseMovements.productId, opts.productId));
  if (opts.dateFrom)
    conditions.push(sql`date(${warehouseMovements.date}) >= date(${opts.dateFrom})`);
  if (opts.dateTo)
    conditions.push(sql`date(${warehouseMovements.date}) <= date(${opts.dateTo})`);

  return getDb()
    .select({
      id: warehouseMovements.id,
      productId: warehouseMovements.productId,
      productName: products.name,
      unitOfMeasure: products.unitOfMeasure,
      type: warehouseMovements.type,
      quantity: warehouseMovements.quantity,
      unitCostPrice: warehouseMovements.unitCostPrice,
      date: warehouseMovements.date,
      notes: warehouseMovements.notes,
      cancelled: warehouseMovements.cancelled,
    })
    .from(warehouseMovements)
    .innerJoin(products, eq(warehouseMovements.productId, products.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(warehouseMovements.date));
}

/**
 * Valor de las salidas que cuentan como pérdida (merma + retiro del dueño)
 * en un rango de fechas: SUM(|cantidad| × costo unitario). El 'ajuste' se
 * excluye porque es una corrección de conteo, no una pérdida.
 */
export async function sumLossOutflowsValue(
  dateFrom?: string,
  dateTo?: string,
): Promise<number> {
  const conditions = [
    inArray(warehouseMovements.type, ['merma', 'retiro_owner']),
    eq(warehouseMovements.cancelled, false),
  ];
  if (dateFrom)
    conditions.push(sql`date(${warehouseMovements.date}) >= date(${dateFrom})`);
  if (dateTo)
    conditions.push(sql`date(${warehouseMovements.date}) <= date(${dateTo})`);

  const [row] = await getDb()
    .select({
      total: sql<number>`COALESCE(SUM(ABS(${warehouseMovements.quantity}) * ${warehouseMovements.unitCostPrice}), 0)`,
    })
    .from(warehouseMovements)
    .where(and(...conditions));

  return row?.total ?? 0;
}
