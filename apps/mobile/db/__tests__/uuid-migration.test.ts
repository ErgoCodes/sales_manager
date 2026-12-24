import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { setDb } from '../client';
import { listExpenses } from '../expenses';
import { listEntries, listMovements } from '../movements';
import { calculateAllStocks, getDailySummary, getLossesBreakdown, getRangeRanking } from '../queries';
import { listSales } from '../sales';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TABLES = ['productos', 'sesiones_venta', 'movimientos_almacen', 'ventas', 'gastos'] as const;
const FROM = '2025-01-01';
const TO = '2026-12-31';

const dir = join(__dirname, '../../drizzle');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const uuidMigration = files.find((f) => f.startsWith('0004_'))!;
const syncMigration = files.find((f) => f.startsWith('0005_'))!;

type Db = Database.Database;

/** Same shape as Drizzle's Expo migrator: the whole file inside one transaction. */
function apply(db: Db, file: string) {
  db.exec('BEGIN');
  try {
    for (const stmt of readFileSync(join(dir, file), 'utf8').split('--> statement-breakpoint')) {
      if (stmt.trim()) db.exec(stmt);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function legacyDb(): Db {
  const db = new Database(':memory:');
  for (const file of files.filter((f) => f < '0004')) apply(db, file);
  return db;
}

function seedLegacy(db: Db) {
  const product = db.prepare(
    `INSERT INTO productos (nombre, unidad_medida, categoria, precio_costo, precio_efectivo, precio_transferencia, costo_promedio, umbral_alerta, activo) VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  for (let i = 1; i <= 12; i++) product.run(`Producto ${i}`, 'ud', 'Bebidas', 10 + i, 20 + i, 22 + i, 10.5 + i, 5, i % 5 ? 1 : 0);
  const session = db.prepare(
    `INSERT INTO sesiones_venta (fecha, total_efectivo, monto_recibido, vuelto, creado_en) VALUES (?,?,?,?,?)`,
  );
  for (let i = 1; i <= 10; i++) session.run('2026-07-01', 100, 120, 20, `2026-07-01T1${i % 10}:00:00.000Z`);
  const movement = db.prepare(
    `INSERT INTO movimientos_almacen (producto_id, tipo, cantidad, fecha, precio_costo_unitario, notas, anulado) VALUES (?,?,?,?,?,?,?)`,
  );
  const types = ['entrada', 'entrada', 'merma', 'retiro_owner', 'ajuste'];
  for (let i = 0; i < 200; i++) {
    movement.run((i % 12) + 1, types[i % 5], 1 + (i % 7) / 2, `2026-0${1 + (i % 9)}-15`, 9.75, i % 3 ? null : 'nota', i % 11 ? 0 : 1);
  }
  const sale = db.prepare(
    `INSERT INTO ventas (producto_id, cantidad, precio_aplicado, metodo_pago, costo_al_vender, utilidad, fecha, descuento_pct, anulada, sesion_id, es_venta_costo) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  );
  for (let i = 0; i < 500; i++) {
    sale.run((i % 12) + 1, 1 + (i % 4), 25.5, i % 2 ? 'efectivo' : 'transferencia', 12.25, 13.25, `2026-0${1 + (i % 9)}-1${i % 10}`, i % 10, i % 13 ? 0 : 1, i < 40 ? (i % 10) + 1 : null, 0);
  }
  const expense = db.prepare(`INSERT INTO gastos (tipo, concepto, monto, fecha, anulado) VALUES (?,?,?,?,?)`);
  for (let i = 0; i < 20; i++) expense.run(i % 2 ? 'salario' : 'multa', `Concepto ${i}`, 50 + i, '2026-05-05', i % 7 ? 0 : 1);
}

/** Every report, with ids replaced by the product or row they point to. */
async function reports(db: Db) {
  setDb(drizzle(db));
  // Raw SQL: the current model cannot read the table as it was before 0004.
  const productRows = db.prepare('SELECT * FROM productos').all() as { id: string; nombre: string }[];
  const names = new Map(productRows.map((p) => [p.id, p.nombre]));
  const strip = <T extends object>(rows: T[]) =>
    rows.map((row) => {
      const { id, legacy_id, productId, sessionId, ...rest } = row as Record<string, unknown>;
      return { ...rest, hasSession: sessionId != null };
    });
  const losses = await getLossesBreakdown(FROM, TO);
  return {
    products: strip(productRows),
    stocks: [...(await calculateAllStocks())].map(([id, stock]) => [names.get(id), stock]).sort(),
    sales: strip(await listSales({ includeCancelled: true })),
    entries: strip(await listEntries({ includeCancelled: true })),
    movements: strip(await listMovements({ includeCancelled: true })),
    expenses: strip(await listExpenses({ includeCancelled: true })),
    ranking: strip(await getRangeRanking(FROM, TO, 'profit')),
    daily: await getDailySummary('2026-07-16'),
    losses: { total: losses.total, categories: losses.categories.map((c) => ({ ...c, records: strip(c.records) })) },
  };
}

const count = (db: Db, table: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('migración 0004: ids UUIDv7', () => {
  it('deja todos los reportes exactamente iguales', async () => {
    const db = legacyDb();
    seedLegacy(db);
    // Only adds empty tables; today's stock queries need them to know the register is not linked.
    apply(db, syncMigration);
    const before = await reports(db);
    apply(db, uuidMigration);
    expect(await reports(db)).toEqual(before);
  });

  it('da un UUIDv7 único a cada fila, ordenado por fecha, y conserva el id viejo', () => {
    const db = legacyDb();
    seedLegacy(db);
    const counts = TABLES.map((t) => count(db, t));
    apply(db, uuidMigration);
    expect(TABLES.map((t) => count(db, t))).toEqual(counts);
    for (const table of TABLES) {
      const rows = db.prepare(`SELECT id, legacy_id FROM ${table}`).all() as { id: string; legacy_id: number }[];
      expect(rows.every((r) => UUID_V7.test(r.id))).toBe(true);
      expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
      expect(new Set(rows.map((r) => r.legacy_id)).size).toBe(rows.length);
    }
    const byId = db.prepare('SELECT fecha FROM ventas ORDER BY id').pluck().all() as string[];
    expect(byId).toEqual([...byId].sort());
  });

  it('reescribe las FKs, agrupa los tickets y no deja tablas temporales', () => {
    const db = legacyDb();
    seedLegacy(db);
    apply(db, uuidMigration);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    const fks = db.pragma('foreign_key_list(ventas)') as { table: string }[];
    expect(fks.map((fk) => fk.table).sort()).toEqual(['productos', 'sesiones_venta']);
    const wrongTickets = db
      .prepare('SELECT count(*) FROM ventas WHERE ticket_id <> COALESCE(sesion_id, id)')
      .pluck()
      .get();
    expect(wrongTickets).toBe(0);
    const names = db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE '\\_\\_%' ESCAPE '\\'`).pluck().all();
    expect(names).toEqual([]);
    const indexes = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx%'`).pluck().all();
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_ventas_producto', 'idx_ventas_fecha', 'idx_movimientos_producto', 'idx_movimientos_fecha']),
    );
  });

  it('funciona con las claves foráneas activadas y con la base vacía', () => {
    const seeded = legacyDb();
    seedLegacy(seeded);
    seeded.pragma('foreign_keys = ON');
    expect(() => apply(seeded, uuidMigration)).not.toThrow();
    expect(() => apply(legacyDb(), uuidMigration)).not.toThrow();
  });

  it('conserva una venta cuyo producto ya no existe con un producto archivado', () => {
    const db = legacyDb();
    seedLegacy(db);
    db.pragma('foreign_keys = OFF');
    db.exec('DELETE FROM productos WHERE id = 3');
    const sales = count(db, 'ventas');
    apply(db, uuidMigration);
    expect(count(db, 'ventas')).toBe(sales);
    expect(db.prepare('SELECT nombre, activo FROM productos WHERE legacy_id = 3').get()).toEqual({
      nombre: 'Producto eliminado #3',
      activo: 0,
    });
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('acepta fechas ilegibles sin perder la fila', () => {
    const db = legacyDb();
    seedLegacy(db);
    db.exec(`UPDATE ventas SET fecha = 'no-es-fecha' WHERE id = 7`);
    apply(db, uuidMigration);
    const id = db.prepare('SELECT id FROM ventas WHERE legacy_id = 7').pluck().get();
    expect(id).toMatch(UUID_V7);
  });
});
