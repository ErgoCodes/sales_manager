import './test-db';
import { getDb } from '../client';
import {
  configuration,
  expenses,
  products,
  saleSessions,
  sales,
  serverStock,
  syncLeases,
  syncOperations,
  syncState,
  warehouseMovements,
} from '../schema';

export function resetDb() {
  getDb().delete(sales).run();
  getDb().delete(saleSessions).run();
  getDb().delete(warehouseMovements).run();
  getDb().delete(expenses).run();
  getDb().delete(products).run();
  getDb().delete(configuration).run();
  getDb().delete(syncOperations).run();
  getDb().delete(syncState).run();
  getDb().delete(syncLeases).run();
  getDb().delete(serverStock).run();
}

type ProductOverrides = Partial<{
  id: string;
  name: string;
  category: string | null;
  unitOfMeasure: string;
  costPrice: number | null;
  cashPrice: number | null;
  transferPrice: number | null;
  averageCost: number;
  lowStockThreshold: number | null;
  expirationDate: string | null;
  active: boolean;
}>;

export function seedProduct(overrides: ProductOverrides = {}): string {
  const [row] = getDb()
    .insert(products)
    .values({
      name: 'Producto Test',
      category: 'Bebidas',
      unitOfMeasure: 'u',
      costPrice: 45,
      averageCost: 45,
      cashPrice: 60,
      transferPrice: 60,
      lowStockThreshold: 5,
      ...overrides,
    })
    .returning({ id: products.id })
    .all();
  return row.id;
}

type EntryOverrides = Partial<{
  quantity: number;
  unitCostPrice: number;
  date: string;
  salePrice: number | null;
  notes: string | null;
  cancelled: boolean;
}>;

export function seedEntry(productId: string, overrides: EntryOverrides = {}): string {
  const [row] = getDb()
    .insert(warehouseMovements)
    .values({
      productId,
      type: 'entrada',
      quantity: 10,
      unitCostPrice: 10,
      date: '2026-07-01T10:00:00Z',
      ...overrides,
    })
    .returning({ id: warehouseMovements.id })
    .all();
  return row.id;
}

type OutflowOverrides = Partial<{
  type: string;
  quantity: number;
  unitCostPrice: number;
  date: string;
  notes: string | null;
  cancelled: boolean;
}>;

export function seedOutflow(productId: string, overrides: OutflowOverrides = {}): string {
  const [row] = getDb()
    .insert(warehouseMovements)
    .values({
      productId,
      type: 'merma',
      quantity: 1,
      unitCostPrice: 10,
      date: '2026-07-01T10:00:00Z',
      ...overrides,
    })
    .returning({ id: warehouseMovements.id })
    .all();
  return row.id;
}

type SaleOverrides = Partial<{
  quantity: number;
  appliedPrice: number;
  paymentMethod: string;
  costAtSale: number;
  profit: number;
  date: string;
  discountPercent: number;
  isCostSale: boolean;
  cancelled: boolean;
  sessionId: string | null;
}>;

export function seedSale(productId: string, overrides: SaleOverrides = {}): string {
  const [row] = getDb()
    .insert(sales)
    .values({
      productId,
      quantity: 1,
      appliedPrice: 60,
      paymentMethod: 'efectivo',
      costAtSale: 45,
      profit: 15,
      date: '2026-07-01T10:00:00Z',
      ...overrides,
    })
    .returning({ id: sales.id })
    .all();
  return row.id;
}

type ExpenseOverrides = Partial<{
  type: string;
  concept: string | null;
  amount: number;
  date: string;
  cancelled: boolean;
}>;

export function seedExpense(overrides: ExpenseOverrides = {}): string {
  const [row] = getDb()
    .insert(expenses)
    .values({
      type: 'salario',
      amount: 100,
      date: '2026-07-01T10:00:00Z',
      ...overrides,
    })
    .returning({ id: expenses.id })
    .all();
  return row.id;
}
