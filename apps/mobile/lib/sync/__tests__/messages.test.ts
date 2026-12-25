import type { StoredOperation } from '@monaco/sync';

import { ago, attentionReason, describeOperation, syncBadge } from '../messages';
import type { SyncStatus } from '../runtime';

const NOW = new Date('2026-11-20T16:00:00Z');
const status = (overrides: object = {}): SyncStatus =>
  ({
    linked: true, syncing: false, offline: false, forbidden: false, signedOut: false, otherTenant: false, pending: 0, attention: 0,
    lastSyncAt: '2026-11-20T15:58:00Z', leaseExpiresAt: null, tenantName: 'T', locationName: 'L', ...overrides,
  }) as SyncStatus;

it.each([
  [{}, 'Sincronizado · hace 2 min', 'success'],
  [{ pending: 1 }, '1 pendiente', 'info'],
  [{ pending: 3 }, '3 pendientes', 'info'],
  [{ syncing: true, pending: 3 }, 'Sincronizando…', 'info'],
  [{ offline: true, pending: 3 }, 'Sin conexión · 3 pendientes', 'warning'],
  [{ signedOut: true }, 'Sin sesión', 'warning'],
  [{ forbidden: true }, 'Sin acceso', 'danger'],
  [{ otherTenant: true }, 'Otro negocio', 'danger'],
  [{ attention: 1, offline: true, pending: 3 }, '1 por revisar', 'danger'],
])('badge %j', (overrides, label, tone) => {
  expect(syncBadge(status(overrides), NOW)).toEqual({ label, tone });
});

it.each([
  [{}, 'Al día'],
  [{ offline: true, pending: 3 }, 'Sin conexión · 3'],
  [{ pending: 3 }, '3 pendientes'],
])('compact badge %j', (overrides, label) => {
  expect(syncBadge(status(overrides), NOW, true)?.label).toBe(label);
});

it('a register that is not linked shows nothing', () => expect(syncBadge({ linked: false })).toBeNull());

it('tells how long ago', () => {
  const at = (ms: number) => ago(new Date(NOW.getTime() - ms).toISOString(), NOW);
  expect([at(-5_000), at(59_000), at(60 * 60_000), at(24 * 3_600_000), at(72 * 3_600_000)]).toEqual(['ahora', 'ahora', 'hace 1 h', 'hace 1 día', 'hace 3 días']);
});

const operation = (type: StoredOperation['op']['type'], result: StoredOperation['result'], rest: object = {}) =>
  ({ op: { type }, result, status: 'rejected', code: null, ...rest }) as unknown as StoredOperation;
const name = (id: string) => ({ a: 'Café' })[id] ?? '?';
const line = { productId: 'a', quantity: 2, unitPrice: { amount: 1_050, currency: 'CUP' }, discountPercent: 0, paymentMethod: 'cash', isCostSale: false } as const;

it('describes what the operation does', () => {
  const sale = describeOperation(operation('sale.record', { kind: 'sale', sale: { occurredAt: '', lines: [line] } }), name);
  expect(sale.title).toBe('Venta');
  expect(sale.detail).toMatch(/^2 × Café · \$21/);
  const movement = (m: object) => describeOperation(operation('inventory.record', { kind: 'movement', movement: { productId: 'a', ...m } } as never), name).detail;
  expect(movement({ kind: 'entry', quantity: 5 })).toBe('+5 × Café');
  expect(movement({ kind: 'exit', quantity: 5 })).toBe('-5 × Café');
  expect(movement({ kind: 'adjustment', quantityDelta: -1 })).toBe('-1 × Café');
  expect(describeOperation(operation('sale.void', null), name)).toEqual({ title: 'Anulación de venta', detail: 'Deja la operación sin efecto.' });
});

it('explains why it needs a decision', () => {
  expect(attentionReason(operation('sale.record', null, { code: 'INSUFFICIENT_STOCK' }))).toContain('stock');
  expect(attentionReason(operation('sale.record', null))).toContain('no acepta');
  expect(attentionReason(operation('sale.record', null, { status: 'pending' }))).toContain('otra persona');
});
