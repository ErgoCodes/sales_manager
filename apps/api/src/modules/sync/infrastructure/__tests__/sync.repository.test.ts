import { describe, expect, it, vi } from 'vitest';

import { fakeTx, ID, NOW, NOW_TEXT, TENANT } from '../../../iam/infrastructure/__tests__/fake-tx';
import { PinoSyncLog } from '../pino-sync-log';
import { SyncDrizzleRepository } from '../sync.repository';

const LOC = '0190a000-0000-7000-8000-0000000000c1';

describe('SyncDrizzleRepository', () => {
  it('finds what was applied, with the flags of its sale', async () => {
    const { tx, queries } = fakeTx([{ payloadHash: 'h', appliedAt: NOW_TEXT, flags: ['adopted'] }], [{ payloadHash: 'h', appliedAt: NOW_TEXT, flags: null }], []);
    const repo = new SyncDrizzleRepository(tx, TENANT);
    expect(await repo.findApplied(ID)).toEqual({ payloadHash: 'h', appliedAt: NOW, flags: ['adopted'] });
    expect(await repo.findApplied(ID)).toMatchObject({ flags: [] });
    expect(await repo.findApplied(ID)).toBeNull();
    expect(queries[0]!.params).toEqual([TENANT, ID]);
  });

  it('maps the snapshot: numerics to numbers, dates to Date', async () => {
    const row = {
      id: ID, name: 'Café', unitOfMeasure: 'kg', category: null, currency: 'CUP', lowStockThreshold: '1.500', expirationDate: null, archivedAt: null,
      cashPrice: '100', transferPrice: null, costPrice: 40, averageCost: '42.500000', stock: '-2.000',
    };
    const { tx, queries } = fakeTx([{ asOf: NOW_TEXT, tenantName: 'Demo', timeZone: 'America/Havana', name: 'Centro', archivedAt: null }], [row], [{ id: LOC }]);
    const found = await new SyncDrizzleRepository(tx, TENANT).snapshot(LOC);
    expect(found).toMatchObject({ asOf: NOW, tenant: { id: TENANT, name: 'Demo' }, location: { id: LOC, archivedAt: null }, reversedDocuments: [LOC] });
    expect(found!.products).toEqual([{ ...row, lowStockThreshold: 1.5, cashPrice: 100, averageCost: 42.5, stock: -2 }]);
    expect(queries.every(({ params }) => params.includes(TENANT))).toBe(true);
    expect(await new SyncDrizzleRepository(fakeTx([]).tx, TENANT).snapshot(LOC)).toBeNull();
  });

  it('writes with bound parameters only, always inside the tenant', async () => {
    const { tx, queries } = fakeTx([], [], [{ id: ID }], [{ empty: true }], [], []);
    const repo = new SyncDrizzleRepository(tx, TENANT);
    await repo.touchDevice(ID, 3);
    await repo.lockOnboarding();
    expect(await repo.existingProducts([ID, LOC])).toEqual(new Set([ID]));
    expect(await repo.isEmpty()).toBe(true);
    const product = {
      id: ID, name: "O'Brien", unitOfMeasure: 'kg', category: null, currency: 'CUP' as const, costPrice: 1, cashPrice: 2, transferPrice: null, lowStockThreshold: null, expirationDate: null,
    };
    await repo.insertProducts([product, { ...product, id: LOC }], NOW);
    await repo.archiveProducts([ID], NOW);
    expect(queries[0]!.params).toEqual([3, TENANT, ID]);
    expect(queries[1]!.params).toEqual([`sync-onboarding:${TENANT}`]);
    expect(queries[2]!.params).toEqual([TENANT, `{${ID},${LOC}}`]);
    expect(queries[4]!.sql).not.toContain('Brien');
    expect(queries[4]!.params).toHaveLength(26);
    expect(queries[5]!.params).toEqual([NOW, NOW, TENANT, `{${ID}}`]);
  });
});

describe('PinoSyncLog', () => {
  it('logs one summary per batch and every transient failure', () => {
    const logger = { info: vi.fn(), error: vi.fn() };
    const log = new PinoSyncLog(logger);
    log.batch({ tenantId: TENANT, deviceId: ID, size: 1, results: { applied: 1 }, durationMs: 5 });
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ event: 'sync_push', results: { applied: 1 } }), expect.any(String));
    const error = new Error('lock timeout');
    log.transientFailure({ tenantId: TENANT, deviceId: ID, operationId: ID, type: 'sale.record', error });
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ event: 'sync_transient_failure', err: error }), expect.any(String));
  });
});
