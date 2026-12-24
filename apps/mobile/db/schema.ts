import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { newId } from './ids';

/**
 * Primary keys are UUIDv7 made on the device, so a row keeps its identity when it
 * is sent to the server. `legacy_id` is the integer id from before migration 0004.
 */
export const products = sqliteTable('productos', {
  id: text('id').primaryKey().$defaultFn(newId),
  legacyId: integer('legacy_id').unique(),
  name: text('nombre').notNull(),
  unitOfMeasure: text('unidad_medida').notNull(),
  category: text('categoria'),
  costPrice: real('precio_costo'),
  cashPrice: real('precio_efectivo'),
  transferPrice: real('precio_transferencia'),
  averageCost: real('costo_promedio').notNull().default(0),
  lowStockThreshold: integer('umbral_alerta'),
  expirationDate: text('fecha_vencimiento'),
  active: integer('activo', { mode: 'boolean' }).notNull().default(true),
});

export const warehouseMovements = sqliteTable(
  'movimientos_almacen',
  {
    id: text('id').primaryKey().$defaultFn(newId),
    legacyId: integer('legacy_id').unique(),
    productId: text('producto_id')
      .notNull()
      .references(() => products.id),
    type: text('tipo').notNull(),
    quantity: real('cantidad').notNull(),
    date: text('fecha').notNull(),
    unitCostPrice: real('precio_costo_unitario').notNull(),
    salePrice: real('precio_venta'),
    notes: text('notas'),
    cancelled: integer('anulado', { mode: 'boolean' }).notNull().default(false),
    // ISO con zona; null en filas anteriores a la sincronización.
    occurredAt: text('occurred_at'),
  },
  (table) => ({
    productIdx: index('idx_movimientos_producto').on(table.productId),
    dateIdx: index('idx_movimientos_fecha').on(table.date),
  }),
);

// Agrupa las líneas de una misma venta (transacción del cliente) para guardar
// el cobro en efectivo: cuánto entregó y cuánto vuelto se le devolvió.
export const saleSessions = sqliteTable('sesiones_venta', {
  id: text('id').primaryKey().$defaultFn(newId),
  legacyId: integer('legacy_id').unique(),
  date: text('fecha').notNull(),
  cashTotal: real('total_efectivo').notNull(),
  amountReceived: real('monto_recibido').notNull(),
  change: real('vuelto').notNull(),
  createdAt: text('creado_en').notNull(),
});

export const sales = sqliteTable(
  'ventas',
  {
    id: text('id').primaryKey().$defaultFn(newId),
    legacyId: integer('legacy_id').unique(),
    productId: text('producto_id')
      .notNull()
      .references(() => products.id),
    quantity: real('cantidad').notNull(),
    appliedPrice: real('precio_aplicado').notNull(),
    paymentMethod: text('metodo_pago').notNull(),
    costAtSale: real('costo_al_vender').notNull(),
    profit: real('utilidad').notNull(),
    date: text('fecha').notNull(),
    discountPercent: real('descuento_pct').notNull().default(0),
    isCostSale: integer('es_venta_costo', { mode: 'boolean' }).notNull().default(false),
    cancelled: integer('anulada', { mode: 'boolean' }).notNull().default(false),
    // Nullable: las ventas sin cobro en efectivo registrado quedan sin sesión.
    sessionId: text('sesion_id').references(() => saleSessions.id),
    // Une las líneas de una misma venta, con o sin cobro en efectivo.
    ticketId: text('ticket_id').notNull().$defaultFn(newId),
    occurredAt: text('occurred_at'),
  },
  (table) => ({
    ticketIdx: index('idx_ventas_ticket').on(table.ticketId),
    productIdx: index('idx_ventas_producto').on(table.productId),
    dateIdx: index('idx_ventas_fecha').on(table.date),
  }),
);

export const expenses = sqliteTable('gastos', {
  id: text('id').primaryKey().$defaultFn(newId),
  legacyId: integer('legacy_id').unique(),
  type: text('tipo').notNull(),
  concept: text('concepto'),
  amount: real('monto').notNull(),
  date: text('fecha').notNull(),
  cancelled: integer('anulado', { mode: 'boolean' }).notNull().default(false),
});

export const configuration = sqliteTable('configuracion', {
  key: text('clave').primaryKey(),
  value: text('valor').notNull(),
});

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;

export type WarehouseMovement = typeof warehouseMovements.$inferSelect;
export type NewWarehouseMovement = typeof warehouseMovements.$inferInsert;

export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;

export type SaleSession = typeof saleSessions.$inferSelect;
export type NewSaleSession = typeof saleSessions.$inferInsert;

export type Expense = typeof expenses.$inferSelect;
export type NewExpense = typeof expenses.$inferInsert;

export type Configuration = typeof configuration.$inferSelect;
export type NewConfiguration = typeof configuration.$inferInsert;
