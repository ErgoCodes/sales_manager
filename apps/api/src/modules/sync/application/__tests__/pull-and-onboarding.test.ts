import type { OnboardingRequest } from '@monaco/contracts';
import { describe, expect, it, vi } from 'vitest';

import { actorWith, at, CASHIER_ROLE, clock, LOC_1, LOC_2, NOW, owner } from '../../../iam/application/__tests__/admin-fakes';
import { PermissionDenied, ResourceNotFound } from '../../../iam/domain/errors';
import { PRODUCT_A, PRODUCT_B } from '../../../inventory/application/__tests__/inventory-fakes';
import { memoryInventory } from '../../../inventory/application/__tests__/memory-ledger';
import { ArchivedResource, IdempotencyConflict } from '../../../inventory/domain/inventory-errors';
import { OnboardingNotEmpty, type Snapshot, type SyncRepository, type SyncUnitOfWork } from '../../domain/sync-ports';
import { OnboardRegister, OPENING_NOTE } from '../onboard-register.use-case';
import { PullSnapshot } from '../pull-snapshot.use-case';

const snapshot: Snapshot = {
  asOf: NOW,
  tenant: { id: owner().tenantId, name: 'Demo', timeZone: 'America/Havana' },
  location: { id: LOC_1, name: 'Centro', archivedAt: null },
  products: [
    {
      id: PRODUCT_A, name: 'Café', unitOfMeasure: 'kg', category: null, currency: 'CUP', lowStockThreshold: 1, expirationDate: null, archivedAt: NOW,
      cashPrice: 100, transferPrice: null, costPrice: 40, averageCost: 42.5, stock: 3,
    },
  ],
  reversedDocuments: [],
};

function setup() {
  const inventory = memoryInventory();
  const sync = {
    findApplied: vi.fn(async () => null),
    snapshot: vi.fn(async (): Promise<Snapshot | null> => snapshot),
    touchDevice: vi.fn(async () => {}),
    lockOnboarding: vi.fn(async () => {}),
    existingProducts: vi.fn(async (): Promise<ReadonlySet<string>> => new Set()),
    isEmpty: vi.fn(async () => true),
    insertProducts: vi.fn(async () => {}),
    archiveProducts: vi.fn(async () => {}),
  } satisfies SyncRepository;
  const uow: SyncUnitOfWork = { run: (_tenantId, work) => inventory.transaction(() => work({ ...inventory.scope, sync })) };
  const issue = vi.fn(async (_claims: { permissions: readonly string[] }) => ({ id: 'lease', token: 'signed', expiresAt: NOW }));
  const pullAt = (now: Date) => new PullSnapshot(uow, { issue, verify: vi.fn() }, { now: () => now });
  return { ...inventory, sync, issue, pullAt, pull: pullAt(NOW), onboard: new OnboardRegister(uow, clock) };
}

describe('PullSnapshot', () => {
  const query = { locationId: LOC_1, pending: 2 };

  it('maps the snapshot, reports the device and signs only the permissions of the location', async () => {
    const f = setup();
    const { body } = await f.pull.execute(owner(), query);
    expect(body.products[0]).toMatchObject({
      cashPrice: { amount: 100, currency: 'CUP' }, transferPrice: null, costPrice: { amount: 40, currency: 'CUP' }, averageCost: { amount: 42.5, currency: 'CUP' }, archivedAt: NOW.toISOString(),
    });
    expect(f.sync.touchDevice).toHaveBeenCalledWith(owner().deviceId, 2);
    expect(body.permissionLease).toMatchObject({ id: 'lease', token: 'signed' });
  });

  it('hides costs from a cashier, whose lease has no other permission than their own', async () => {
    const f = setup();
    const { body } = await f.pull.execute(actorWith([{ role: CASHIER_ROLE, scope: at(LOC_1) }]), { locationId: LOC_1 });
    expect(body.products[0]).toMatchObject({ costPrice: null, averageCost: null });
    expect(f.issue.mock.calls[0]![0].permissions).not.toContain('sales:void');
    expect(f.sync.touchDevice).toHaveBeenCalledWith(expect.anything(), null);
  });

  it('the ETag ignores asOf, and changes with the content, the user and the day', async () => {
    const f = setup();
    const { etag } = await f.pull.execute(owner(), query);
    f.sync.snapshot.mockResolvedValueOnce({ ...snapshot, asOf: new Date(NOW.getTime() + 1000) });
    expect((await f.pull.execute(owner(), query)).etag).toBe(etag);
    f.sync.snapshot.mockResolvedValueOnce({ ...snapshot, products: [{ ...snapshot.products[0]!, stock: 2 }] });
    expect((await f.pull.execute(owner(), query)).etag).not.toBe(etag);
    expect((await f.pull.execute({ ...owner(), userId: LOC_2 }, query)).etag).not.toBe(etag);
    expect((await f.pullAt(new Date(NOW.getTime() + 86_400_000)).execute(owner(), query)).etag).not.toBe(etag);
  });

  it('refuses a location without permissions or that does not exist, and never writes in a read-only tenant', async () => {
    const f = setup();
    await expect(f.pull.execute(actorWith([{ role: CASHIER_ROLE, scope: at(LOC_2) }]), query)).rejects.toBeInstanceOf(PermissionDenied);
    f.sync.snapshot.mockResolvedValueOnce(null);
    await expect(f.pull.execute(owner(), query)).rejects.toBeInstanceOf(ResourceNotFound);
    await f.pull.execute({ ...owner(), tenantReadOnly: true }, query);
    expect(f.sync.touchDevice).not.toHaveBeenCalled();
  });
});

describe('OnboardRegister', () => {
  const request = { actor: owner(), ip: null };
  const product = (id: string, over: Partial<OnboardingRequest['products'][number]> = {}): OnboardingRequest['products'][number] => ({
    id, name: 'Café', unitOfMeasure: 'kg', category: null, costPrice: 40, cashPrice: 100, transferPrice: null, lowStockThreshold: null, expirationDate: null,
    archived: false, openingStock: 0, openingUnitCost: 0, ...over,
  });
  const body: OnboardingRequest = {
    locationId: LOC_1, currency: 'CUP', products: [product(PRODUCT_A, { openingStock: 5, openingUnitCost: 40 }), product(PRODUCT_B, { archived: true })],
  };

  it('writes the catalog, one opening entry for what has stock, and archives last', async () => {
    const f = setup();
    expect(await f.onboard.execute(request, body)).toEqual({ products: 2, openingEntries: 1, created: true });
    expect([f.stock(PRODUCT_A), f.averageCost(PRODUCT_A), f.stock(PRODUCT_B)]).toEqual([5, 40, 0]);
    expect((await f.scope.ledger.findDocument(f.documentIds()[0]!))!.notes).toBe(OPENING_NOTE);
    expect(f.sync.archiveProducts).toHaveBeenCalledWith([PRODUCT_B], NOW);
    expect(f.auditTypes()).toEqual(['inventory_entry_recorded', 'sync_onboarding_completed']);
  });

  it('a retry changes nothing; a partial overlap or a business with data is refused', async () => {
    const f = setup();
    f.sync.existingProducts.mockResolvedValueOnce(new Set([PRODUCT_A, PRODUCT_B]));
    expect(await f.onboard.execute(request, body)).toMatchObject({ created: false });
    f.sync.existingProducts.mockResolvedValueOnce(new Set([PRODUCT_A]));
    await expect(f.onboard.execute(request, body)).rejects.toBeInstanceOf(IdempotencyConflict);
    f.sync.isEmpty.mockResolvedValueOnce(false);
    await expect(f.onboard.execute(request, body)).rejects.toBeInstanceOf(OnboardingNotEmpty);
    expect(f.sync.insertProducts).not.toHaveBeenCalled();
  });

  it('needs an active location and tenant-wide permissions', async () => {
    const f = setup();
    await expect(f.onboard.execute(request, { ...body, locationId: PRODUCT_A })).rejects.toBeInstanceOf(ResourceNotFound);
    vi.spyOn(f.scope.ledger, 'lockLocations').mockResolvedValueOnce([{ id: LOC_1, archivedAt: NOW }]);
    await expect(f.onboard.execute(request, body)).rejects.toBeInstanceOf(ArchivedResource);
    await expect(f.onboard.execute({ actor: actorWith([{ role: CASHIER_ROLE, scope: at(LOC_1) }]), ip: null }, body)).rejects.toBeInstanceOf(PermissionDenied);
  });
});
