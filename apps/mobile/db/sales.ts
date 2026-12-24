import { and, desc, eq, sql } from 'drizzle-orm';

import type { CartItem } from '@/store';

import { getDb } from './client';
import { newId } from './ids';
import { calculateAllStocks } from './queries';
import { products, saleSessions, sales } from './schema';
import { trackSale } from './sync/log';
import { occurredAtFor } from './sync/state';

export interface StockWarning {
  name: string;
  currentStock: number;
  quantityToSell: number;
  resultingStock: number;
}

export async function verifySessionStock(
  items: CartItem[],
): Promise<StockWarning[]> {
  const byProduct = new Map<string, { name: string; quantity: number }>();
  for (const item of items) {
    const existing = byProduct.get(item.productId);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      byProduct.set(item.productId, {
        name: item.name,
        quantity: item.quantity,
      });
    }
  }

  const stocks = await calculateAllStocks();
  const warnings: StockWarning[] = [];
  for (const [productId, { name, quantity }] of byProduct) {
    const stock = stocks.get(productId) ?? 0;
    const resulting = stock - quantity;
    if (resulting < 0) {
      warnings.push({
        name,
        currentStock: stock,
        quantityToSell: quantity,
        resultingStock: resulting,
      });
    }
  }
  return warnings;
}

/**
 * Registers all cart lines in a single transaction. When `cashPayment` is
 * provided (the cashier entered how much the customer handed over), a
 * `saleSessions` row is created snapshotting the cash total, amount received
 * and change, and every line of this ticket is linked to it via `sessionId`.
 * Without it, behaviour is unchanged and rows keep `sessionId = null`.
 *
 * NOTE: This function is synchronous because Drizzle's sync transaction API for expo-sqlite
 * guarantees atomicity and thread-safety without async/await interleaving.
 */
export function registerSalesSession(
  items: CartItem[],
  date: string,
  cashPayment?: { amountReceived: number },
): number {
  return getDb().transaction((tx) => {
    // Todas las líneas de esta venta comparten ticket, haya o no cobro en efectivo.
    const ticketId = newId();
    const occurredAt = occurredAtFor(tx, date);
    let sessionId: string | null = null;

    if (cashPayment && cashPayment.amountReceived > 0) {
      const cashTotal = items
        .filter((i) => i.paymentMethod === 'efectivo')
        .reduce((sum, i) => sum + i.appliedPrice * i.quantity, 0);

      const [session] = tx
        .insert(saleSessions)
        .values({
          id: ticketId,
          date,
          cashTotal,
          amountReceived: cashPayment.amountReceived,
          change: cashPayment.amountReceived - cashTotal,
          createdAt: new Date().toISOString(),
        })
        .returning({ id: saleSessions.id })
        .all();

      sessionId = session?.id ?? null;
    }

    let inserted = 0;

    for (const item of items) {
      const [prod] = tx
        .select({
          averageCost: products.averageCost,
          costPrice: products.costPrice,
        })
        .from(products)
        .where(eq(products.id, item.productId))
        .all();

      if (!prod) {
        throw new Error(`Producto ${item.productId} no encontrado`);
      }

      const costAtSale = prod.costPrice ?? 0;
      const profit = item.isCostSale
        ? 0
        : (item.appliedPrice - costAtSale) * item.quantity;

      tx.insert(sales)
        .values({
          productId: item.productId,
          quantity: item.quantity,
          appliedPrice: item.appliedPrice,
          paymentMethod: item.paymentMethod,
          costAtSale,
          profit,
          date,
          discountPercent: item.discountPercent,
          isCostSale: item.isCostSale ?? false,
          cancelled: false,
          sessionId,
          ticketId,
          occurredAt,
        })
        .run();

      inserted++;
    }

    if (inserted > 0) trackSale(tx, ticketId, true);
    return inserted;
  });
}

export interface SaleWithProduct {
  id: string;
  productId: string;
  productName: string;
  unitOfMeasure: string;
  quantity: number;
  appliedPrice: number;
  discountPercent: number;
  paymentMethod: string;
  costAtSale: number;
  profit: number;
  date: string;
  cancelled: boolean;
  sessionId: string | null;
  amountReceived: number | null;
  change: number | null;
}

interface ListSalesOptions {
  productId?: string;
  dateFrom?: string;
  dateTo?: string;
  includeCancelled?: boolean;
}

export async function listSales(opts: ListSalesOptions = {}): Promise<SaleWithProduct[]> {
  const conditions = [];
  if (!opts.includeCancelled) conditions.push(eq(sales.cancelled, false));
  if (opts.productId) conditions.push(eq(sales.productId, opts.productId));
  if (opts.dateFrom)
    conditions.push(sql`date(${sales.date}) >= date(${opts.dateFrom})`);
  if (opts.dateTo)
    conditions.push(sql`date(${sales.date}) <= date(${opts.dateTo})`);

  return getDb()
    .select({
      id: sales.id,
      productId: sales.productId,
      productName: products.name,
      unitOfMeasure: products.unitOfMeasure,
      quantity: sales.quantity,
      appliedPrice: sales.appliedPrice,
      discountPercent: sales.discountPercent,
      paymentMethod: sales.paymentMethod,
      costAtSale: sales.costAtSale,
      profit: sales.profit,
      date: sales.date,
      cancelled: sales.cancelled,
      sessionId: sales.sessionId,
      amountReceived: saleSessions.amountReceived,
      change: saleSessions.change,
    })
    .from(sales)
    .innerJoin(products, eq(sales.productId, products.id))
    .leftJoin(saleSessions, eq(sales.sessionId, saleSessions.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(sales.date));
}

function setSaleCancelled(id: string, cancelled: boolean): void {
  getDb().transaction((tx) => {
    const [row] = tx.update(sales).set({ cancelled }).where(eq(sales.id, id)).returning({ ticketId: sales.ticketId }).all();
    if (row) trackSale(tx, row.ticketId);
  });
}

/** Soft delete: marks a sale as cancelled. Stock and reports adjust automatically. */
export async function cancelSale(id: string): Promise<void> {
  setSaleCancelled(id, true);
}

/** Reverts a cancellation (undo for the "deshacer" snackbar). */
export async function restoreSale(id: string): Promise<void> {
  setSaleCancelled(id, false);
}

export interface SaleChanges {
  quantity?: number;
  paymentMethod?: string;
  appliedPrice?: number;
}

/**
 * Updates an editable sale's fields and recomputes profit using the frozen
 * costAtSale already stored on the row (never recalculated from the catalog).
 *
 * Note: the linked saleSessions row (amountReceived/change) is intentionally
 * NOT recomputed here — it is a historical snapshot of what was collected at
 * checkout, not a live total. Same applies to cancelSale/restoreSale.
 */
export async function updateSale(id: string, changes: SaleChanges): Promise<void> {
  getDb().transaction((tx) => {
    const [current] = tx
      .select({
        ticketId: sales.ticketId,
        quantity: sales.quantity,
        appliedPrice: sales.appliedPrice,
        costAtSale: sales.costAtSale,
        isCostSale: sales.isCostSale,
      })
      .from(sales)
      .where(eq(sales.id, id))
      .all();

    if (!current) return;

    const quantity = changes.quantity ?? current.quantity;
    const appliedPrice = changes.appliedPrice ?? current.appliedPrice;
    const profit = current.isCostSale ? 0 : (appliedPrice - current.costAtSale) * quantity;

    tx.update(sales)
      .set({
        quantity,
        appliedPrice,
        paymentMethod: changes.paymentMethod ?? undefined,
        profit,
      })
      .where(eq(sales.id, id))
      .run();
    trackSale(tx, current.ticketId);
  });
}

/**
 * One-pass backfill function to fix products with averageCost = 0 (or lower than costPrice)
 * and sales with diluted/zero costAtSale and profit.
 */
export async function runAverageCostBackfill(): Promise<{
  updatedProducts: number;
  updatedSales: number;
}> {
  const allProducts = await getDb()
    .select({
      id: products.id,
      averageCost: products.averageCost,
      costPrice: products.costPrice,
    })
    .from(products);

  let updatedProducts = 0;
  for (const p of allProducts) {
    if ((!p.averageCost || p.averageCost <= 0) && p.costPrice && p.costPrice > 0) {
      await getDb()
        .update(products)
        .set({ averageCost: p.costPrice })
        .where(eq(products.id, p.id));
      updatedProducts++;
    }
  }

  const freshProducts = await getDb()
    .select({
      id: products.id,
      averageCost: products.averageCost,
      costPrice: products.costPrice,
    })
    .from(products);

  const productMap = new Map<string, { averageCost: number; costPrice: number | null }>();
  for (const p of freshProducts) {
    productMap.set(p.id, { averageCost: p.averageCost, costPrice: p.costPrice });
  }

  const allSales = await getDb()
    .select({
      id: sales.id,
      productId: sales.productId,
      appliedPrice: sales.appliedPrice,
      quantity: sales.quantity,
      costAtSale: sales.costAtSale,
      isCostSale: sales.isCostSale,
    })
    .from(sales);

  let updatedSales = 0;
  for (const s of allSales) {
    const prod = productMap.get(s.productId);
    if (!prod) continue;

    const targetCost = prod.costPrice ?? 0;
    if (targetCost <= 0) continue;

    if (s.costAtSale === 0 || s.costAtSale < targetCost) {
      const correctProfit = s.isCostSale
        ? 0
        : (s.appliedPrice - targetCost) * s.quantity;

      await getDb()
        .update(sales)
        .set({
          costAtSale: targetCost,
          profit: correctProfit,
        })
        .where(eq(sales.id, s.id));
      updatedSales++;
    }
  }

  return { updatedProducts, updatedSales };
}
