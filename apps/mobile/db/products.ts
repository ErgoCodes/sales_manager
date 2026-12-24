import { and, eq, like } from 'drizzle-orm';

import { getDb } from './client';
import { calculateAllStocks } from './queries';
import { type NewProduct, type Product, products } from './schema';
import { assertCatalogIsLocal } from './sync/state';

export type ProductWithStock = Product & { stock: number };

export type ProductData = Pick<
  NewProduct,
  | 'name'
  | 'unitOfMeasure'
  | 'category'
  | 'lowStockThreshold'
  | 'costPrice'
  | 'cashPrice'
  | 'transferPrice'
  | 'expirationDate'
>;

interface ListOptions {
  search?: string;
  category?: string;
  includeArchived?: boolean;
}

export async function listProducts(opts: ListOptions = {}): Promise<ProductWithStock[]> {
  const conditions = [];
  if (!opts.includeArchived) conditions.push(eq(products.active, true));
  if (opts.search?.trim()) conditions.push(like(products.name, `%${opts.search.trim()}%`));
  if (opts.category) conditions.push(eq(products.category, opts.category));

  const rows = await getDb()
    .select()
    .from(products)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(products.name);

  const stockMap = await calculateAllStocks();
  return rows.map((p) => ({ ...p, stock: stockMap.get(p.id) ?? 0 }));
}

export async function getProduct(id: string): Promise<Product | undefined> {
  const [row] = await getDb().select().from(products).where(eq(products.id, id));
  return row;
}

export async function createProduct(data: ProductData): Promise<string> {
  assertCatalogIsLocal();
  const [row] = await getDb()
    .insert(products)
    .values({
      ...data,
      averageCost: data.costPrice ?? 0,
    })
    .returning({ id: products.id });
  return row.id;
}

export async function updateProduct(id: string, data: ProductData): Promise<void> {
  assertCatalogIsLocal();
  await getDb().update(products).set(data).where(eq(products.id, id));
}

export async function archiveProduct(id: string): Promise<void> {
  assertCatalogIsLocal();
  await getDb().update(products).set({ active: false }).where(eq(products.id, id));
}

export async function restoreProduct(id: string): Promise<void> {
  assertCatalogIsLocal();
  await getDb().update(products).set({ active: true }).where(eq(products.id, id));
}
