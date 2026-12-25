import { MAX_ONBOARDING_PRODUCTS, MAX_SYNC_BODY_BYTES, type ReportSummary, type SyncOperation, SyncPullResponse } from '@monaco/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { uuidv7 } from '../../src/infrastructure/db/uuidv7';
import type { PermissionLeaseService } from '../../src/modules/iam/domain/permission-lease';
import { PERMISSION_LEASE_SERVICE } from '../../src/modules/iam/iam.tokens';
import { auditRows, loginAs, resetAll, type SeededTenant, Seeder, Session } from './admin-fixtures';
import { createAuthApp } from './auth-fixtures';
import { adminPool } from './helpers';
import { averageCostOf, countRows, insertProduct, stockOf } from './inventory-fixtures';
import { movementsOutsideDocumentLocations, salesOutsideTheirDocuments } from './inventory-invariants';
import { cup, entry, exit, line, Register } from './sync-fixtures';

/* POST /sync/push, GET /sync/pull and POST /sync/onboarding against Postgres as monaco_app (SP5, ADR 0009). */

let app: NestExpressApplication;
let admin: Pool;
let seeder: Seeder;
let a: SeededTenant;
let coffee: string;
let rice: string;
/** The Owner's register, and a Cashier's, both in L1. */
let owner: Register;
let cashier: Register;
let cashierId: string;

const L1 = () => a.locations[0];

beforeAll(async () => {
  admin = adminPool();
  seeder = new Seeder(admin);
  app = await createAuthApp();
  app.getHttpServer().setMaxListeners(0);
});
afterAll(async () => {
  await app.close();
  await resetAll(admin);
  await admin.end();
});
beforeEach(async () => {
  await resetAll(admin);
  a = await seeder.tenant('a');
  coffee = await insertProduct(admin, a.id, 'Café');
  rice = await insertProduct(admin, a.id, 'Arroz');
  cashierId = await seeder.user(a.id, 'cashier@a.example', [[a.roles.cashier, [L1()]]]);
  owner = new Register(await loginAs(app, 'owner@a.example'), a.owner, L1());
  cashier = new Register(await loginAs(app, 'cashier@a.example'), cashierId, L1());
});

const stock = (product = coffee) => stockOf(admin, a.id, L1(), product);
const audited = async (type: string) => (await auditRows(admin, a.id)).filter((row) => row.type === type);
async function storedSale(id: string) {
  const { rows } = await admin.query<{ cashier_user_id: string; device_id: string; adopted_by: string | null; sync_flags: string[]; occurred_at: Date }>(
    'select cashier_user_id, device_id, adopted_by, sync_flags, occurred_at from sales where id = $1',
    [id],
  );
  return rows[0];
}
async function expectConsistentLedger() {
  expect(await movementsOutsideDocumentLocations(admin)).toEqual([]);
  expect(await salesOutsideTheirDocuments(admin)).toEqual([]);
}

describe('push: a batch in order', () => {
  it('applies entries and sales, and a resend is a duplicate with the same result', async () => {
    await cashier.pull();
    const load = owner.movement(entry(coffee, 10));
    const sale = cashier.sale([line(coffee, 2), line(coffee, 1, 110, 'transfer')]);
    expect(await owner.push(load)).toMatchObject([{ id: load.id, status: 'applied', code: null, flags: [] }]);
    const [first] = await cashier.push(sale);
    expect(first).toMatchObject({ status: 'applied', flags: [] });
    expect(await cashier.push(sale)).toEqual([{ ...first, status: 'duplicate' }]);

    expect(await stock()).toBe(7);
    expect(await storedSale(sale.id)).toMatchObject({ cashier_user_id: cashierId, device_id: cashier.session.deviceId, adopted_by: null, sync_flags: [] });
    expect(await countRows(admin, 'inventory_documents', a.id)).toBe(2);
    await expectConsistentLedger();
  });

  it('the same id with other content is a conflict, and nothing changes', async () => {
    const sale = owner.sale([line(coffee, 1)]);
    await owner.push(sale);
    const tampered = { ...sale, payload: { ...sale.payload, lines: [line(coffee, 5)] } } as SyncOperation;
    expect(await owner.push(tampered)).toMatchObject([{ status: 'rejected', code: 'IDEMPOTENCY_CONFLICT' }]);
    expect(await stock()).toBe(-1);
  });

  it('a rejected operation takes its dependents with it, never the independent ones', async () => {
    const bad = owner.movement(exit(coffee, 5));
    const dependent = owner.reverse(bad.id);
    const good = owner.movement(entry(rice, 3));
    expect(await owner.push(bad, dependent, good)).toMatchObject([
      { status: 'rejected', code: 'INSUFFICIENT_STOCK' },
      { status: 'rejected', code: 'DEPENDENCY_REJECTED' },
      { status: 'applied' },
    ]);
    expect(await stock(rice)).toBe(3);
  });

  it('two registers sending the same batch at once write it once', async () => {
    const sale = owner.sale([line(coffee, 1)]);
    const results = (await Promise.all([owner.push(sale), owner.push(sale), owner.push(sale)])).flat();
    expect(results.map((r) => r.status).sort()).toEqual(['applied', 'duplicate', 'duplicate']);
    expect(new Set(results.map((r) => r.appliedAt)).size).toBe(1);
    expect(await stock()).toBe(-1);
  });
});

describe('push: sales are facts', () => {
  it('two registers sell the last unit offline: both sales stay and the second is flagged', async () => {
    await owner.push(owner.movement(entry(coffee, 1)));
    expect(await owner.push(owner.sale([line(coffee, 1)]))).toMatchObject([{ status: 'applied', flags: [] }]);
    const second = cashier.sale([line(coffee, 1)]);
    expect(await cashier.push(second)).toMatchObject([{ status: 'applied', flags: ['stock_shortfall'] }]);
    expect(await stock()).toBe(-1);
    expect(await audited('sale_stock_shortfall')).toMatchObject([{ target_id: second.id, metadata: { products: [{ productId: coffee, shortBy: 1 }] } }]);

    // An entry fixes the shortage, even if it does not cover all of it.
    expect(await owner.push(owner.movement(entry(coffee, 5, 70)))).toMatchObject([{ status: 'applied' }]);
    expect(await stock()).toBe(4);
    expect(await averageCostOf(admin, a.id, L1(), coffee)).toBe(70);
  });

  it('a register with a fast clock is corrected; a sale of last month keeps its date', async () => {
    const future = cashier.sale([line(coffee, 1)], {}, new Date(Date.now() + 86_400_000).toISOString());
    const past = cashier.sale([line(coffee, 1)], {}, '2026-01-15T17:00:00.000Z');
    expect(await cashier.push(future, past)).toMatchObject([{ flags: ['stock_shortfall', 'clock_adjusted'] }, { flags: ['stock_shortfall'] }]);
    expect((await storedSale(future.id))!.occurred_at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect((await storedSale(past.id))!.occurred_at.toISOString()).toBe('2026-01-15T17:00:00.000Z');
    // The resend carries the original date: it must still match.
    expect(await cashier.push(future)).toMatchObject([{ status: 'duplicate' }]);
  });

  it('an archived product still takes its sales, never an entry', async () => {
    await owner.session.post(`/products/${coffee}/archive`).expect((res) => expect(res.status).toBeLessThan(300));
    expect(await owner.push(owner.sale([line(coffee, 1)]), owner.movement(entry(coffee, 1)))).toMatchObject([
      { status: 'applied' },
      { status: 'rejected', code: 'ARCHIVED' },
    ]);
  });
});

describe('push: corrections', () => {
  /** Sales of the day in the reports: a corrected one counts once, a voided one never. */
  async function tickets(): Promise<number> {
    const { body } = await owner.session.get('/reports/summary').expect(200);
    return (body as ReportSummary).currencies.find((c) => c.currency === 'CUP')?.tickets ?? 0;
  }

  it('voids and corrects a sale for its cashier, on the net stock', async () => {
    await owner.push(owner.movement(entry(coffee, 10)));
    const sale = cashier.sale([line(coffee, 8)]);
    await cashier.push(sale);
    const correction = owner.correctSale(sale.id, [line(coffee, 9), line(rice, 1)]);
    expect(await owner.push(correction)).toMatchObject([{ status: 'applied', flags: ['stock_shortfall'] }]);
    expect(await stock()).toBe(1);
    expect(await storedSale(correction.id)).toMatchObject({ cashier_user_id: cashierId });
    expect(await owner.push(correction)).toMatchObject([{ status: 'duplicate' }]);
    expect(await tickets()).toBe(1);

    expect(await owner.push(owner.voidSale(correction.id))).toMatchObject([{ status: 'applied' }]);
    expect([await stock(), await stock(rice)]).toEqual([10, 0]);
    expect(await owner.push(owner.voidSale(sale.id))).toMatchObject([{ status: 'rejected', code: 'ALREADY_REVERSED' }]);
    expect(await tickets()).toBe(0);
    await expectConsistentLedger();
  });

  it('lowers an entry whose stock was partly sold, but not below what was sold', async () => {
    const load = owner.movement(entry(coffee, 10, 40));
    await owner.push(load, owner.sale([line(coffee, 7)]));
    const tooLow = owner.correct(load.id, entry(coffee, 6, 40));
    expect(await owner.push(tooLow)).toMatchObject([{ status: 'rejected', code: 'INSUFFICIENT_STOCK' }]);
    expect(await stock()).toBe(3);
    const lower = owner.correct(load.id, entry(coffee, 8, 45));
    expect(await owner.push(lower)).toMatchObject([{ status: 'applied' }]);
    expect(await stock()).toBe(1);
    expect(await averageCostOf(admin, a.id, L1(), coffee)).toBe(45);
  });

  it('moves an entry to another product, and undoes it', async () => {
    const load = owner.movement(entry(coffee, 4));
    const moved = owner.correct(load.id, entry(rice, 4));
    expect(await owner.push(load, moved, owner.reverse(moved.id))).toMatchObject([{ status: 'applied' }, { status: 'applied' }, { status: 'applied' }]);
    expect([await stock(), await stock(rice)]).toEqual([0, 0]);
  });

  it('a correction of something the web already reversed is refused', async () => {
    const load = owner.movement(entry(coffee, 4));
    await owner.push(load);
    await owner.session.post(`/inventory/documents/${load.id}/reversal`, { id: uuidv7() }).expect(201);
    expect(await owner.push(owner.correct(load.id, entry(coffee, 5)))).toMatchObject([{ status: 'rejected', code: 'ALREADY_REVERSED' }]);
    expect((await owner.pull()).reversedDocuments).toEqual([load.id]);
  });
});

describe('push: permissions', () => {
  const revokeCashier = () => admin.query('delete from role_assignment_locations where tenant_id = $1', [a.id]);

  it('a sale made under a valid lease survives the revocation; voiding it does not', async () => {
    await cashier.pull();
    await revokeCashier();
    const sale = cashier.sale([line(coffee, 1)]);
    const withoutLease = cashier.sale([line(coffee, 1)], { leaseId: null });
    expect(await cashier.push(sale, withoutLease, cashier.voidSale(sale.id))).toMatchObject([
      { status: 'applied', flags: ['stock_shortfall', 'authorized_by_lease'] },
      { status: 'rejected', code: 'FORBIDDEN' },
      { status: 'rejected', code: 'FORBIDDEN' },
    ]);
    expect(await audited('sale_accepted_under_stale_permission')).toHaveLength(1);
  });

  it('a forged, missing or foreign lease is never enough', async () => {
    await cashier.pull();
    const genuine = cashier.lease!;
    await revokeCashier();
    cashier.lease = { ...genuine, token: `${genuine.token.slice(0, -4)}AAAA` };
    expect(await cashier.push(cashier.sale([line(coffee, 1)]))).toMatchObject([{ code: 'LEASE_INVALID' }]);

    const issue = (over: Partial<Parameters<PermissionLeaseService['issue']>[0]>) =>
      app.get<PermissionLeaseService>(PERMISSION_LEASE_SERVICE).issue({
        tenantId: a.id, userId: cashierId, deviceId: cashier.session.deviceId, locationId: L1(), permissions: ['sales:create'], ...over,
      });
    for (const over of [{ deviceId: uuidv7() }, { userId: a.owner }, { locationId: a.locations[1] }, { tenantId: uuidv7() }, { permissions: [] }]) {
      const lease = await issue(over);
      cashier.lease = { ...genuine, id: lease.id, token: lease.token };
      expect(await cashier.push(cashier.sale([line(coffee, 1)]))).toMatchObject([{ code: 'FORBIDDEN' }]);
    }
    expect(await countRows(admin, 'inventory_documents', a.id)).toBe(0);
  });

  it('a lease is not a bearer token', async () => {
    const { permissionLease } = await cashier.pull();
    await new Session(app, permissionLease.token, cashier.session.deviceId).get('/me').expect(401);
  });

  it('a cashier cannot void, nor load stock, nor write in another location', async () => {
    const sale = cashier.sale([line(coffee, 1)]);
    const elsewhere = cashier.sale([line(coffee, 1)], { locationId: a.locations[1], leaseId: null });
    const results = await cashier.push(sale, cashier.voidSale(sale.id), cashier.movement(entry(coffee, 1)), elsewhere);
    expect(results.map((r) => r.code)).toEqual([null, 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
  });

  it("someone else's operation needs an explicit adoption, which is recorded", async () => {
    const sale = cashier.sale([line(coffee, 1)]);
    expect(await owner.push(sale)).toMatchObject([{ status: 'rejected', code: 'FORBIDDEN' }]);
    expect(await owner.push({ ...sale, adopted: true })).toMatchObject([{ status: 'applied', flags: ['stock_shortfall', 'adopted'] }]);
    expect(await storedSale(sale.id)).toMatchObject({ cashier_user_id: cashierId, adopted_by: a.owner });
    expect(await audited('sync_operation_adopted')).toMatchObject([{ actor_user_id: a.owner, target_id: sale.id }]);
  });
});

describe('push: isolation and limits', () => {
  it("another tenant's ids look like missing ones", async () => {
    const b = await seeder.tenant('b');
    const foreignProduct = await insertProduct(admin, b.id, 'Ajeno');
    const foreign = new Register(await loginAs(app, 'owner@b.example'), b.owner, b.locations[0]);
    const theirs = foreign.sale([line(foreignProduct, 1)]);
    await foreign.push(theirs);

    const results = await owner.push(
      owner.sale([line(foreignProduct, 1)]),
      owner.sale([line(coffee, 1)], { locationId: b.locations[0] }),
      owner.voidSale(theirs.id, { dependsOn: null }),
      { ...owner.sale([line(coffee, 1)]), id: theirs.id },
    );
    expect(results.map((r) => r.code)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'IDEMPOTENCY_CONFLICT']);
    await owner.session.get(`/sync/pull?locationId=${b.locations[0]}`).expect(404);
    expect(await countRows(admin, 'inventory_documents', a.id)).toBe(0);
  });

  it('takes a big batch, but not beyond the limit, and refuses a malformed one whole', async () => {
    const ops = Array.from({ length: 100 }, () => owner.sale(Array.from({ length: 6 }, () => line(coffee, 1))));
    const size = Buffer.byteLength(JSON.stringify({ leases: [], ops }));
    expect(size).toBeGreaterThan(100 * 1024);
    expect(size).toBeLessThan(MAX_SYNC_BODY_BYTES);
    expect((await owner.push(...ops)).every((r) => r.status === 'applied')).toBe(true);
    expect(await stock()).toBe(-600);
    await owner.session.post('/sync/push', { leases: ['x'.repeat(MAX_SYNC_BODY_BYTES)], ops: [] }).expect(413);
    await owner.session.post('/sync/push', { leases: [], ops: [{ ...owner.sale([line(coffee, 1)]), tenantId: a.id }] }).expect(400);
    // The larger body is only for /sync.
    await owner.session.post('/products', { name: 'x'.repeat(150 * 1024) }).expect(413);
  });

  it('limits each register, not the whole shop behind one IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) statuses.push((await cashier.session.get(`/sync/pull?locationId=${L1()}`)).status);
    expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
    const neighbour = new Session(app, owner.session.token, owner.session.deviceId, cashier.session.ip);
    await neighbour.get(`/sync/pull?locationId=${L1()}`).expect(200);
  });
});

describe('pull', () => {
  it('returns the catalog with effective prices, stock and costs only for who may see them', async () => {
    await admin.query('update products set cost_price = 40, cash_price = 100, transfer_price = 120 where id = $1', [coffee]);
    await owner.session.put(`/locations/${L1()}/products/${coffee}/price`, { cashPrice: cup(90), transferPrice: null }).expect(200);
    await admin.query('update products set archived_at = now() where id = $1', [rice]);
    await owner.push(owner.movement(entry(coffee, 2.5, 60)));

    const mine = SyncPullResponse.parse(await owner.pull());
    expect(mine.tenant).toMatchObject({ id: a.id, timeZone: 'America/Havana' });
    expect(mine.products.find((p) => p.id === coffee)).toMatchObject({
      cashPrice: cup(90), transferPrice: cup(120), costPrice: cup(40), averageCost: cup(60), stock: 2.5, archivedAt: null,
    });
    expect(mine.products.find((p) => p.id === rice)!.archivedAt).not.toBeNull();

    const theirs = await cashier.pull();
    expect(theirs.products.find((p) => p.id === coffee)).toMatchObject({ costPrice: null, averageCost: null, stock: 2.5 });
    expect(theirs.permissionLease.permissions).toContain('sales:create');
    expect(theirs.permissionLease.permissions).not.toContain('sales:void');
  });

  it('answers 304 until something changes, and reports the sync to the devices page', async () => {
    const path = `/sync/pull?locationId=${L1()}&pending=4`;
    const first = await owner.session.get(path).expect(200);
    const etag = first.headers['etag'] as string;
    const unchanged = await owner.session.get(path).set('if-none-match', etag).expect(304);
    expect(unchanged.text).toBe('');
    await owner.push(owner.sale([line(coffee, 1)]));
    const changed = await owner.session.get(path).set('if-none-match', etag).expect(200);
    expect(changed.headers['etag']).not.toBe(etag);
    expect(changed.headers['cache-control']).toBe('private, no-cache');

    const devices = await owner.session.get('/devices').expect(200);
    const current = (devices.body as { items: { current: boolean; pendingOperations: number; lastSyncAt: string }[] }).items.find((d) => d.current)!;
    expect(current.pendingOperations).toBe(4);
    expect(Date.parse(current.lastSyncAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('needs some permission in the location', async () => {
    await cashier.session.get(`/sync/pull?locationId=${a.locations[1]}`).expect(403);
  });

  it('a sale is newer than the snapshot before it and older than the one after it', async () => {
    const before = await owner.pull();
    const [sold] = await owner.push(owner.sale([line(coffee, 1)]));
    const after = await owner.pull();
    expect(Date.parse(sold!.appliedAt!)).toBeGreaterThan(Date.parse(before.asOf));
    expect(Date.parse(sold!.appliedAt!)).toBeLessThanOrEqual(Date.parse(after.asOf));
  });
});

describe('onboarding', () => {
  const product = (over: object = {}) => ({
    id: uuidv7(), name: 'Azúcar', unitOfMeasure: 'kg', category: null, costPrice: 50, cashPrice: 80, transferPrice: null,
    lowStockThreshold: null, expirationDate: null, archived: false, openingStock: 0, openingUnitCost: 0, ...over,
  });
  const body = (products: object[], over: object = {}) => ({ locationId: L1(), currency: 'CUP', products, ...over });

  it('imports the catalog with its ids and opening stock once', async () => {
    await admin.query('delete from products where tenant_id = $1', [a.id]);
    const stocked = Array.from({ length: 101 }, (_, i) => product({ name: `P${i}`, openingStock: 1.5, openingUnitCost: 45 }));
    const archived = product({ name: 'Viejo', archived: true, openingStock: 2, openingUnitCost: 10 });
    const request = body([...stocked, archived, product()]);
    const res = await owner.session.post('/sync/onboarding', request).expect(200);
    expect(res.body).toEqual({ products: 103, openingEntries: 2, created: true });
    expect((await owner.session.post('/sync/onboarding', request).expect(200)).body).toMatchObject({ created: false });

    const snapshot = await owner.pull();
    expect(snapshot.products).toHaveLength(103);
    expect(snapshot.products.find((p) => p.id === stocked[0]!.id)).toMatchObject({ stock: 1.5, averageCost: cup(45), cashPrice: cup(80) });
    expect(snapshot.products.find((p) => p.id === archived.id)).toMatchObject({ stock: 2 });
    expect(snapshot.products.find((p) => p.id === archived.id)!.archivedAt).not.toBeNull();
    expect(await audited('sync_onboarding_completed')).toHaveLength(1);
  });

  it('takes the largest catalog the contract allows', async () => {
    await admin.query('delete from products where tenant_id = $1', [a.id]);
    const products = Array.from({ length: MAX_ONBOARDING_PRODUCTS }, (_, i) => product({ name: `Producto ${i} con un nombre bastante largo`, openingStock: 1.125, openingUnitCost: 123456 }));
    const res = await owner.session.post('/sync/onboarding', body(products)).expect(200);
    expect(res.body).toEqual({ products: MAX_ONBOARDING_PRODUCTS, openingEntries: MAX_ONBOARDING_PRODUCTS / 100, created: true });
  });

  it('refuses a business that already has data, unknown values and people without the permission', async () => {
    expect((await owner.session.post('/sync/onboarding', body([product()])).expect(409)).body).toMatchObject({ error: { code: 'ONBOARDING_NOT_EMPTY' } });
    await owner.session.post('/sync/onboarding', body([product({ unitOfMeasure: 'nope' })])).expect(400);
    await cashier.session.post('/sync/onboarding', body([product()])).expect(403);
    await admin.query('delete from products where tenant_id = $1', [a.id]);
    await owner.session.post('/sync/onboarding', body([product()], { locationId: uuidv7() })).expect(404);
    expect(await countRows(admin, 'inventory_documents', a.id)).toBe(0);
  });
});
