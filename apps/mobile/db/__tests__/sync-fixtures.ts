import type { SyncPullResponse } from '@monaco/contracts';

import { getDb } from '../client';
import { syncOperations } from '../schema';
import { saveLink } from '../sync';

export const USER = '0190a000-0000-7000-8000-0000000000aa';
export const OTHER_USER = '0190a000-0000-7000-8000-0000000000ab';
export const TENANT = '0190a000-0000-7000-8000-0000000000bb';
export const LOCATION = '0190a000-0000-7000-8000-0000000000cc';
export const LEASE = '0190a000-0000-7000-8000-0000000000dd';
export const COFFEE = '0190a000-0000-7000-8000-000000000001';
export const RICE = '0190a000-0000-7000-8000-000000000002';
/** 11:00 in Havana. */
export const NOW = new Date('2026-11-20T16:00:00.000Z');
export const TODAY = '2026-11-20';
export const ALL_PERMISSIONS: SyncPullResponse['permissionLease']['permissions'] = ['sales:create', 'sales:void', 'inventory:write', 'catalog:write'];

type Product = SyncPullResponse['products'][number];
const cup = (amount: number) => ({ amount, currency: 'CUP' as const });

export function product(id: string, overrides: Partial<Product> = {}): Product {
  return {
    id,
    name: id === COFFEE ? 'Café' : 'Arroz',
    unitOfMeasure: 'ud',
    category: 'Bebidas',
    currency: 'CUP',
    lowStockThreshold: 5,
    expirationDate: null,
    archivedAt: null,
    cashPrice: cup(10_000),
    transferPrice: cup(11_000),
    costPrice: cup(6_050),
    averageCost: { amount: 6_050.5, currency: 'CUP' },
    stock: 10,
    ...overrides,
  };
}

export function snapshot(overrides: Partial<Omit<SyncPullResponse, 'permissionLease'>> & { permissions?: typeof ALL_PERMISSIONS; leaseId?: string } = {}): SyncPullResponse {
  const { permissions = ALL_PERMISSIONS, leaseId = LEASE, ...rest } = overrides;
  return {
    asOf: NOW.toISOString(),
    tenant: { id: TENANT, name: 'Negocio', timeZone: 'America/Havana' },
    location: { id: LOCATION, name: 'Centro', archivedAt: null },
    products: [product(COFFEE), product(RICE)],
    reversedDocuments: [],
    permissionLease: { id: leaseId, token: `token-${leaseId}`, expiresAt: '2026-11-27T16:00:00.000Z', permissions },
    ...rest,
  };
}

export function link(overrides: Parameters<typeof snapshot>[0] = {}): void {
  saveLink({ userId: USER, currency: 'CUP', snapshot: snapshot(overrides), etag: '"1"', now: NOW });
}

export const log = () => getDb().select().from(syncOperations).orderBy(syncOperations.seq).all();
