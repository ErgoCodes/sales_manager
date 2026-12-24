import { MAX_SYNC_BODY_BYTES, MAX_SYNC_LEASES, MAX_SYNC_OPERATIONS } from '@monaco/contracts';
import { describe, expect, it } from 'vitest';

import { BACKOFF, MAX_BATCH_BYTES, MAX_BATCH_LEASES, MAX_BATCH_OPERATIONS, SyncEngine, VOID_DELAY_MS } from '..';
import { COFFEE, entry, exit, FakeServer, FakeTransport, idFactory, line, LOCATION, ManualClock, MemoryStore, RICE, sale, USER, uuid } from './fakes';

const OTHER = uuid(0xb2);

function setup() {
  const clock = new ManualClock();
  const server = new FakeServer(clock);
  const transport = new FakeTransport(server);
  const store = new MemoryStore();
  const newId = idFactory();
  let user: string | null = USER;
  const start = () => new SyncEngine({ store, transport, clock, random: () => 1, locationId: LOCATION, userId: () => user });
  const add = (n: number, content = sale(line(COFFEE, 1)), author = USER) => {
    store.record(uuid(n), content.kind, content, clock.now(), newId, author);
    return uuid(n);
  };
  const edit = (id: string, next: Parameters<MemoryStore['record']>[2], kind: 'sale' | 'movement' = 'sale') => store.record(id, kind, next, clock.now(), newId);
  const status = (id: string) => store.operations.find(({ op }) => op.id === id)!.status;
  return { clock, server, transport, store, start, add, edit, status, signIn: (id: string | null) => (user = id) };
}

it('the limits of a batch fit in what the server accepts', () => {
  expect(MAX_BATCH_OPERATIONS).toBeLessThanOrEqual(MAX_SYNC_OPERATIONS);
  expect(MAX_BATCH_BYTES).toBeLessThan(MAX_SYNC_BODY_BYTES);
  expect(MAX_BATCH_LEASES).toBeLessThanOrEqual(MAX_SYNC_LEASES);
});

describe('SyncEngine: the happy path', () => {
  it('sends in order, in batches, then pulls', async () => {
    const f = setup();
    for (let i = 0; i < 230; i++) f.add(0x500 + i);
    expect(await f.start().sync()).toBe('synced');
    expect(f.transport.pushes.map(({ ops }) => ops.length)).toEqual([100, 100, 30]);
    expect(f.transport.pushes.flatMap(({ ops }) => ops.map(({ id }) => id))).toEqual(f.store.operations.map(({ op }) => op.id));
    expect(f.store.snapshot!.products[0]!.stock).toBe(-230);
    expect(f.store.unresolved()).toEqual([]);
  });

  it('splits by size in bytes, accents included', async () => {
    const f = setup();
    const notes = 'ñ€😀'.repeat(200);
    for (let i = 0; i < 60; i++) {
      const base = entry(COFFEE, 1);
      if (base.kind === 'movement') f.add(0x500 + i, { kind: 'movement', movement: { ...base.movement, notes: notes.repeat(5) } });
    }
    await f.start().sync();
    expect(f.transport.pushes.length).toBeGreaterThan(1);
    for (const push of f.transport.pushes) expect(Buffer.byteLength(JSON.stringify(push))).toBeLessThan(MAX_SYNC_BODY_BYTES);
    expect(f.server.live('movement')).toHaveLength(60);
  });

  it('sends each lease once and never more than the limit', async () => {
    const f = setup();
    for (let i = 0; i < 24; i++) {
      const id = f.add(0x500 + i);
      const leaseId = uuid(0x900 + Math.floor(i / 2));
      f.store.leases.set(leaseId, `token-${leaseId}`);
      const stored = f.store.operations.find(({ op }) => op.id === id)!;
      f.store.update([{ id, op: { ...stored.op, leaseId } }]);
    }
    await f.start().sync();
    expect(f.transport.pushes.map(({ leases }) => leases.length)).toEqual([10, 2]);
  });

  it('an unchanged snapshot keeps the one it has', async () => {
    const f = setup();
    f.transport.pullOutcome = { type: 'unchanged' };
    expect(await f.start().sync()).toBe('synced');
    expect(f.store.snapshot).toBeNull();
  });

  it('one run at a time: a call during a run asks for another pass', async () => {
    const f = setup();
    const engine = f.start();
    f.add(0x500);
    const first = engine.sync();
    f.add(0x501);
    expect(engine.sync()).toBe(first);
    await first;
    expect(f.server.live('sale')).toHaveLength(2);
  });
});

describe('SyncEngine: failures', () => {
  it('backs off exponentially, up to a limit, and forgets it after a success', async () => {
    const f = setup();
    const engine = f.start();
    f.add(0x500);
    f.transport.network = () => 'down';
    const delays: number[] = [];
    for (let i = 0; i < 12; i++) {
      expect(await engine.sync()).toBe('offline');
      delays.push(engine.nextAttemptAt!.getTime() - f.clock.ms);
      expect(await engine.sync()).toBe('waiting');
      f.clock.ms = engine.nextAttemptAt!.getTime();
    }
    expect(delays.slice(0, 3)).toEqual([BACKOFF.baseMs, BACKOFF.baseMs * 2, BACKOFF.baseMs * 4]);
    expect(Math.max(...delays)).toBe(BACKOFF.maxMs);
    expect(f.status(uuid(0x500))).toBe('pending');

    f.transport.network = () => 'up';
    expect(await engine.sync()).toBe('synced');
    expect(engine.nextAttemptAt).toBeNull();
  });

  it('respects Retry-After, unless the user asks', async () => {
    const f = setup();
    const engine = f.start();
    f.add(0x500);
    f.transport.script.push({ type: 'retry', retryAfterMs: 60_000 });
    await engine.sync();
    expect(engine.nextAttemptAt!.getTime()).toBe(f.clock.ms + 60_000);
    expect(await engine.sync({ force: true })).toBe('synced');
  });

  it('a lost answer is a duplicate next time, never a second sale', async () => {
    const f = setup();
    const id = f.add(0x500);
    f.transport.network = () => 'lost';
    const engine = f.start();
    await engine.sync();
    // Edited before knowing: a correction, not a rewrite.
    f.edit(id, sale(line(COFFEE, 3)));
    f.transport.network = () => 'up';
    await engine.sync({ force: true });
    expect(f.server.live('sale')).toHaveLength(1);
    expect(f.server.stock(COFFEE)).toBe(-3);
  });

  it('the app dying during a push resends what was on its way', async () => {
    const f = setup();
    const id = f.add(0x500);
    f.store.update([{ id, status: 'in_flight', attempts: 1 }]);
    const engine = f.start();
    expect(f.status(id)).toBe('pending');
    await engine.sync();
    expect(f.status(id)).toBe('applied');
  });

  it('without a session nothing is lost and there is no backoff', async () => {
    const f = setup();
    const id = f.add(0x500);
    const engine = f.start();
    f.transport.script.push({ type: 'unauthenticated' });
    expect(await engine.sync()).toBe('unauthenticated');
    expect(engine.nextAttemptAt).toBeNull();
    expect(f.status(id)).toBe('pending');
  });

  it('a refused batch is halved until only the culprit is rejected', async () => {
    const f = setup();
    const ids = Array.from({ length: 9 }, (_, i) => f.add(0x500 + i));
    const culprit = ids[4]!;
    const push = f.transport.push.bind(f.transport);
    f.transport.push = async (request) => (request.ops.some(({ id }) => id === culprit) ? { type: 'refused' } : push(request));
    expect(await f.start().sync()).toBe('synced');
    expect(f.store.unresolved()).toMatchObject([{ op: { id: culprit }, status: 'rejected', code: 'VALIDATION_FAILED' }]);
    expect(f.server.live('sale')).toHaveLength(8);
  });

  it('not_processed or a missing result keeps the operation and its order', async () => {
    const f = setup();
    const [a, b, c] = [f.add(0x500), f.add(0x501), f.add(0x502)];
    f.transport.script.push({
      type: 'ok',
      response: {
        results: [
          { id: b!, status: 'not_processed', appliedAt: null, code: null, flags: [] },
          { id: a!, status: 'applied', appliedAt: f.clock.now().toISOString(), code: null, flags: ['stock_shortfall'] },
        ],
      },
    });
    const engine = f.start();
    expect(await engine.sync()).toBe('offline');
    expect([a, b, c].map((id) => f.status(id!))).toEqual(['applied', 'pending', 'pending']);
    expect(f.store.operations[0]!.flags).toEqual(['stock_shortfall']);
    await engine.sync({ force: true });
    expect(f.transport.pushes.at(-1)!.ops.map(({ id }) => id)).toEqual([b, c]);
  });

  it('a pull that fails after a good push only delays the snapshot', async () => {
    const f = setup();
    const id = f.add(0x500);
    f.transport.pullOutcome = { type: 'retry', retryAfterMs: null };
    expect(await f.start().sync()).toBe('offline');
    expect(f.status(id)).toBe('applied');
  });
});

describe('SyncEngine: order and dependencies', () => {
  it('a void waits its delay and only holds back what depends on it', async () => {
    const f = setup();
    const engine = f.start();
    const id = f.add(0x500);
    await engine.sync();
    f.edit(id, null);
    f.add(0x501, sale(line(RICE, 1)));
    await engine.sync();
    expect([f.server.stock(COFFEE), f.server.stock(RICE)]).toEqual([-1, -1]);
    f.clock.advance(VOID_DELAY_MS);
    await engine.sync();
    expect(f.server.stock(COFFEE)).toBe(0);
  });

  it('what depends on a rejected operation is rejected with it, and both can be retried', async () => {
    const f = setup();
    const engine = f.start();
    const load = f.add(0x500, exit(COFFEE, 2));
    f.store.update([{ id: load, attempts: 1 }]);
    f.edit(load, exit(COFFEE, 1), 'movement');
    await engine.sync();
    expect(f.store.unresolved().map(({ code }) => code)).toEqual(['INSUFFICIENT_STOCK', 'DEPENDENCY_REJECTED']);
    expect(engine.attention()).toHaveLength(2);

    f.add(0x600, entry(COFFEE, 5));
    await engine.sync();
    engine.retry(load);
    await engine.sync();
    expect(f.store.unresolved()).toEqual([]);
    expect(f.server.stock(COFFEE)).toBe(4);
  });

  it('a dependent created after the rejection never leaves the register', async () => {
    const f = setup();
    const engine = f.start();
    const load = f.add(0x500, exit(COFFEE, 2));
    f.store.update([{ id: load, attempts: 1 }]);
    f.edit(load, null, 'movement');
    f.store.update([{ id: load, status: 'rejected', code: 'INSUFFICIENT_STOCK' }]);
    await engine.sync();
    expect(f.transport.pushes).toHaveLength(0);
    expect(f.store.unresolved()[1]).toMatchObject({ status: 'rejected', code: 'DEPENDENCY_REJECTED' });
  });

  it("someone else's operations wait until they return or somebody adopts them", async () => {
    const f = setup();
    const theirs = f.add(0x500, sale(line(COFFEE, 1)), OTHER);
    const mine = f.add(0x501);
    const engine = f.start();
    await engine.sync();
    expect([f.status(theirs), f.status(mine)]).toEqual(['pending', 'applied']);
    expect(engine.attention().map(({ op }) => op.id)).toEqual([theirs]);
    engine.adopt(theirs);
    await engine.sync();
    expect(f.transport.pushes.at(-1)!.ops).toMatchObject([{ id: theirs, adopted: true, authorUserId: OTHER }]);
    expect(f.status(theirs)).toBe('applied');
  });
});
