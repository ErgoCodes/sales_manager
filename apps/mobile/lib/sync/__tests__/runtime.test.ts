import '@/db/__tests__/test-db';

import { getDb } from '@/db/client';
import { resetDb, seedEntry, seedProduct } from '@/db/__tests__/helpers';
import { ALL_PERMISSIONS, COFFEE, LEASE, link, LOCATION, log, NOW, OTHER_USER, product, RICE, snapshot, TODAY, USER } from '@/db/__tests__/sync-fixtures';
import { registerOutflow } from '@/db/movements';
import { listProducts } from '@/db/products';
import { registerSalesSession } from '@/db/sales';
import { syncState } from '@/db/schema';
import { getLink } from '@/db/sync';
import { BASE_URL, createFakeApi, json, me, secureStoreData, secureStoreMock, tokens } from '@/lib/session/__tests__/fake-api';
import { createSession } from '@/lib/session/session';
import { REFRESH_TOKEN_KEY } from '@/lib/session/secure-storage';
import type { CartItem } from '@/store';

import { DEBOUNCE_MS, PULL_EVERY_MS, SyncRuntime } from '../runtime';
import { createSyncTransport, SYNC_TIMEOUT_MS } from '../transport';

const sell = (quantity = 1) =>
  registerSalesSession([{ productId: COFFEE, name: 'x', quantity, appliedPrice: 100, paymentMethod: 'efectivo', discountPercent: 0 } as CartItem], TODAY);

const pulled = (overrides: Parameters<typeof snapshot>[0] = {}, etag = '"9"') =>
  new Response(JSON.stringify(snapshot(overrides)), { status: 200, headers: { 'Content-Type': 'application/json', ETag: etag } });

/** Answers `applied` to everything, as a server without conflicts. */
const applyAll = (call: { body: unknown }) =>
  json(200, {
    results: (call.body as { ops: { id: string }[] }).ops.map(({ id }) => ({ id, status: 'applied', appliedAt: '2026-11-20T16:00:05.000Z', code: null, flags: [] })),
  });

function setup() {
  const api = createFakeApi();
  api.on('POST /auth/refresh', json(200, tokens(1)));
  api.on('GET /me', json(200, me()));
  api.on('POST /sync/push', applyAll);
  api.on('GET /sync/pull', pulled({ asOf: '2026-11-20T16:01:00.000Z' }));
  secureStoreData.set(REFRESH_TOKEN_KEY, 'stored');
  const storage = {
    get: (key: string) => secureStoreMock.getItemAsync(key),
    set: (key: string, value: string) => secureStoreMock.setItemAsync(key, value),
    delete: (key: string) => secureStoreMock.deleteItemAsync(key),
  };
  const session = createSession({ baseUrl: BASE_URL, fetch: api.fetch, storage, platform: 'android' });
  const runtime = new SyncRuntime(session, createSyncTransport(session));
  const settle = () => jest.advanceTimersByTimeAsync(1);
  return { api, session, runtime, settle };
}
const pushed = (api: ReturnType<typeof createFakeApi>) => api.callsTo('POST /sync/push').map(({ body }) => (body as { ops: { id: string }[] }).ops);
const running: SyncRuntime[] = [];

async function linkedAndSignedIn() {
  const f = setup();
  link();
  running.push(f.runtime);
  f.runtime.start();
  await f.session.restore();
  await f.settle();
  f.api.calls.length = 0;
  return f;
}

beforeEach(() => {
  resetDb();
  secureStoreData.clear();
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  for (const runtime of running.splice(0)) runtime.stop();
  jest.useRealTimers();
});

describe('triggers', () => {
  it('syncs on sign-in, and after a write waits to group several', async () => {
    const { api, runtime, settle } = await linkedAndSignedIn();
    expect(runtime.getStatus()).toMatchObject({ linked: true, pending: 0, attention: 0, offline: false, locationName: 'Centro' });
    const redrawn = jest.fn();
    const unsubscribe = runtime.subscribe(redrawn);
    sell();
    sell();
    await settle();
    expect(runtime.getStatus()).toMatchObject({ pending: 2 });
    expect(redrawn).toHaveBeenCalled();
    expect(api.calls).toEqual([]);
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(pushed(api).map((ops) => ops.length)).toEqual([2]);
    expect(runtime.getStatus()).toMatchObject({ pending: 0, syncing: false });
    // Its own writes in the log do not start it again.
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS * 5);
    expect(pushed(api)).toHaveLength(1);
    unsubscribe();
  });

  it('every minute only when there is something to send or the snapshot is old', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    await runtime.tick();
    expect(api.calls).toEqual([]);
    jest.setSystemTime(Date.now() + PULL_EVERY_MS);
    await runtime.tick();
    expect(api.callsTo('GET /sync/pull')).toHaveLength(1);
  });

  it('does nothing in a register that is not linked', async () => {
    const { api, runtime, session, settle } = setup();
    running.push(runtime);
    runtime.start();
    await session.restore();
    await runtime.sync(true);
    await runtime.tick();
    await settle();
    expect(runtime.getStatus()).toEqual({ linked: false });
    expect(runtime.attention()).toEqual([]);
    await runtime.retry(COFFEE);
    await runtime.adopt(COFFEE);
    expect(api.callsTo('GET /sync/pull')).toEqual([]);
  });
});

describe('failures', () => {
  it('offline keeps the queue and recovers on its own', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    api.on('POST /sync/push', new Error('network'), applyAll);
    sell();
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runtime.getStatus()).toMatchObject({ offline: true, pending: 1 });
    await runtime.tick();
    expect(pushed(api)).toHaveLength(1);
    jest.setSystemTime(Date.now() + 10_000);
    await runtime.tick();
    expect(runtime.getStatus()).toMatchObject({ offline: false, pending: 0 });
    // The same operation, with the same id.
    expect(pushed(api)[0]).toEqual(pushed(api)[1]);
  });

  it('a request that hangs is given up', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    api.fetch.mockImplementationOnce((request) => new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    sell();
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS + SYNC_TIMEOUT_MS);
    expect(runtime.getStatus()).toMatchObject({ syncing: false, offline: true, pending: 1 });
  });

  it('respects Retry-After', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    api.on('POST /sync/push', new Response('{}', { status: 429, headers: { 'Retry-After': '120', 'Content-Type': 'application/json' } }), applyAll);
    sell();
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS);
    jest.setSystemTime(Date.now() + 100_000);
    await runtime.tick();
    expect(pushed(api)).toHaveLength(1);
    jest.setSystemTime(Date.now() + 21_000);
    await runtime.tick();
    expect(pushed(api)).toHaveLength(2);
  });

  it('the session ends: sales go on and wait for the next login', async () => {
    const { api, runtime, session, settle } = await linkedAndSignedIn();
    api.on('POST /auth/logout', json(204));
    await session.logout();
    sell();
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runtime.getStatus()).toMatchObject({ signedOut: true, pending: 1, attention: 0 });
    expect(pushed(api)).toEqual([]);

    // Somebody else signs in: they must take responsibility for it.
    api.on('POST /auth/login', json(200, tokens(5)));
    api.on('GET /me', json(200, { ...me(), user: { ...me().user, id: OTHER_USER } }));
    await session.login('other@demo.test', 'x');
    await settle();
    expect(getLink()).toMatchObject({ userId: OTHER_USER });
    expect(pushed(api)).toEqual([]);
    expect(runtime.getStatus()).toMatchObject({ pending: 0, attention: 1 });
    const [{ op }] = runtime.attention();
    await runtime.adopt(op.id);
    expect(pushed(api)[0]).toMatchObject([{ id: op.id, adopted: true, authorUserId: USER }]);
    expect(runtime.getStatus()).toMatchObject({ attention: 0, pending: 0 });
  });

  it('the app opens without a network: its sales are pending, not a problem', async () => {
    const { api, runtime, session, settle } = setup();
    link();
    sell();
    api.on('POST /auth/refresh', new Error('network'));
    running.push(runtime);
    runtime.start();
    await session.restore();
    await settle();
    expect(runtime.getStatus()).toMatchObject({ offline: true, signedOut: false, pending: 1, attention: 0 });
  });

  it('a session revoked by the server is not "offline"', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    api.on('GET /sync/pull', json(401));
    api.on('POST /auth/refresh', json(401));
    await runtime.sync(true);
    expect(runtime.getStatus()).toMatchObject({ signedOut: true, offline: false });
  });

  it('a session of another business sends nothing', async () => {
    const { api, session, runtime, settle } = setup();
    link();
    sell();
    api.on('GET /me', json(200, { ...me(), tenant: { ...me().tenant, id: RICE } }));
    running.push(runtime);
    runtime.start();
    await session.restore();
    await settle();
    expect(runtime.getStatus()).toMatchObject({ otherTenant: true });
    expect(pushed(api)).toEqual([]);
    expect(getLink()!.userId).toBe(USER);
  });

  it('without access to the location it says so', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    api.on('GET /sync/pull', json(403));
    await runtime.sync(true);
    expect(runtime.getStatus()).toMatchObject({ forbidden: true, offline: false });
  });

  it('a rejected operation is retried or discarded by hand', async () => {
    const { api, runtime, settle } = await linkedAndSignedIn();
    const reject = (call: { body: unknown }) =>
      json(200, { results: (call.body as { ops: { id: string }[] }).ops.map(({ id }) => ({ id, status: 'rejected', appliedAt: null, code: 'INSUFFICIENT_STOCK', flags: [] })) });
    api.on('POST /sync/push', reject);
    await registerOutflow({ productId: COFFEE, type: 'merma', quantity: 99, unitCostPrice: 1, date: TODAY });
    await jest.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runtime.getStatus()).toMatchObject({ attention: 1, pending: 0 });
    const [{ op }] = runtime.attention();
    await runtime.retry(op.id);
    expect(pushed(api)).toHaveLength(2);
    runtime.discard(op.id);
    await settle();
    expect(runtime.getStatus()).toMatchObject({ attention: 0 });
    expect(log()[0].status).toBe('discarded');
  });

  it('an unchanged snapshot costs one empty answer', async () => {
    const { api, runtime } = await linkedAndSignedIn();
    api.on('GET /sync/pull', new Response(null, { status: 304 }));
    jest.setSystemTime(NOW.getTime() + 60_000);
    await runtime.sync(true);
    expect(api.fetch.mock.calls.at(-1)![0].headers.get('If-None-Match')).toBe('"9"');
    expect(getLink()).toMatchObject({ etag: '"9"', lastSyncAt: new Date(NOW.getTime() + 60_000).toISOString() });
  });
});

describe('linking', () => {
  async function signedIn() {
    const f = setup();
    running.push(f.runtime);
    f.runtime.start();
    await f.session.restore();
    f.api.calls.length = 0;
    return f;
  }

  it('an empty business receives the catalog and the stock of the register', async () => {
    const { api, runtime } = await signedIn();
    seedEntry(seedProduct({ id: COFFEE, name: 'Café' }), { quantity: 12 });
    api.on('GET /sync/pull', pulled({ products: [] }), pulled({ products: [product(COFFEE, { stock: 12 })] }));
    api.on('POST /sync/onboarding', json(201, { products: 1, openingEntries: 1, created: true }));
    const preview = await runtime.previewLink(LOCATION);
    expect(preview).toEqual({ ok: true, currency: 'CUP', plan: { type: 'upload', products: 1 } });
    expect(getLink()).toBeNull();
    expect(await runtime.link(LOCATION, 'CUP', { type: 'upload', products: 1 })).toEqual({ ok: true });
    expect(api.callsTo('POST /sync/onboarding')[0].body).toMatchObject({ locationId: LOCATION, currency: 'CUP', products: [{ id: COFFEE, openingStock: 12 }] });
    expect(getLink()).toMatchObject({ locationId: LOCATION, leaseId: LEASE, permissions: ALL_PERMISSIONS });
    expect(await listProducts()).toMatchObject([{ id: COFFEE, stock: 12 }]);
    expect(runtime.getStatus()).toMatchObject({ linked: true, pending: 0 });
  });

  it('a business with products keeps its catalog, in its most common currency', async () => {
    const { api, runtime } = await signedIn();
    seedProduct({ name: 'Local' });
    api.on('GET /sync/pull', pulled({ products: [product(COFFEE, { currency: 'USD' }), product(RICE, { currency: 'USD' })] }));
    expect(await runtime.previewLink(LOCATION)).toEqual({ ok: true, currency: 'USD', plan: { type: 'join', products: 2, archived: 1 } });
  });

  it.each([
    [json(409, {}), 'notEmpty'],
    [json(403, {}), 'forbidden'],
    [json(500, {}), 'offline'],
    [new Error('network'), 'offline'],
  ])('a failed upload does not link the register', async (reply, reason) => {
    const { api, runtime } = await signedIn();
    seedProduct();
    api.on('POST /sync/onboarding', reply);
    expect(await runtime.link(LOCATION, 'CUP', { type: 'upload', products: 1 })).toEqual({ ok: false, reason });
    expect(getDb().select().from(syncState).all()).toEqual([]);
  });

  it('neither does a pull that fails, nor a register without a session', async () => {
    const { api, runtime } = await signedIn();
    api.on('GET /sync/pull', json(404), new Error('network'));
    expect(await runtime.previewLink(LOCATION)).toEqual({ ok: false, reason: 'forbidden' });
    expect(await runtime.link(LOCATION, 'CUP', { type: 'join', products: 0, archived: 0 })).toEqual({ ok: false, reason: 'offline' });
    const signedOut = setup();
    expect(await signedOut.runtime.link(LOCATION, 'CUP', { type: 'join', products: 0, archived: 0 })).toEqual({ ok: false, reason: 'offline' });
    expect(getLink()).toBeNull();
  });
});
