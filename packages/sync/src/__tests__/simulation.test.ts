import { projectStock } from '@monaco/domain';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type AggregateContent, baseOf, isUnsent, SyncEngine, VOID_DELAY_MS } from '..';
import { COFFEE, entry, exit, FakeServer, FakeTransport, idFactory, line, LOCATION, ManualClock, MemoryStore, type Network, RICE, sale, USER } from './fakes';

/*
 * Two registers, one server, a bad network. Every scenario is a random list of steps with a
 * fixed seed; at the end the network comes back and the invariants of the spec must hold.
 */

const product = fc.constantFrom(COFFEE, RICE);
const quantity = fc.integer({ min: 1, max: 5 });
const device = fc.constantFrom(0, 1);
const step = fc.oneof(
  { weight: 4, arbitrary: fc.record({ type: fc.constant('sell' as const), device, product, quantity }) },
  { weight: 2, arbitrary: fc.record({ type: fc.constant('load' as const), device, product, quantity }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constant('waste' as const), device, product, quantity }) },
  { weight: 3, arbitrary: fc.record({ type: fc.constant('edit' as const), device, product, quantity, pick: fc.nat() }) },
  { weight: 2, arbitrary: fc.record({ type: fc.constant('undo' as const), device, pick: fc.nat() }) },
  { weight: 5, arbitrary: fc.record({ type: fc.constant('sync' as const), device }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constant('restart' as const), device }) },
  { weight: 2, arbitrary: fc.record({ type: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 60_000 }) }) },
  { weight: 3, arbitrary: fc.record({ type: fc.constant('network' as const), state: fc.constantFrom<Network>('up', 'down', 'lost') }) },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

class Register {
  readonly store = new MemoryStore();
  readonly transport: FakeTransport;
  /** What the user sees: the current content of every ticket and movement. */
  readonly local = new Map<string, AggregateContent | null>();
  engine: SyncEngine;
  constructor(server: FakeServer, private readonly clock: ManualClock, private readonly newId: () => string, network: () => Network) {
    this.transport = new FakeTransport(server);
    this.transport.network = network;
    this.engine = this.start();
  }
  start() {
    return (this.engine = new SyncEngine({ store: this.store, transport: this.transport, clock: this.clock, random: () => 0.5, locationId: LOCATION, userId: () => USER }));
  }
  write(id: string, kind: 'sale' | 'movement', content: AggregateContent | null) {
    const before = this.store.history(id).filter((stored) => !isUnsent(stored)).map((stored) => JSON.stringify(stored.op));
    this.store.record(id, kind, content, this.clock.now(), this.newId);
    this.local.set(id, content);
    // Coalescing never touches what already left the register.
    const after = this.store.history(id).map((stored) => JSON.stringify(stored.op));
    for (const op of before) expect(after).toContain(op);
    expect(this.store.history(id).filter(isUnsent).length).toBeLessThanOrEqual(1);
  }
}

async function play(steps: readonly Step[]) {
  const clock = new ManualClock();
  const server = new FakeServer(clock);
  const newId = idFactory();
  let network: Network = 'up';
  const registers = [0, 1].map(() => new Register(server, clock, newId, () => network));

  for (const s of steps) {
    if (s.type === 'network') network = s.state;
    else if (s.type === 'wait') clock.advance(s.ms);
    else {
      const register = registers[s.device]!;
      const existing = [...register.local.keys()];
      if (s.type === 'sell') register.write(newId(), 'sale', sale(line(s.product, s.quantity)));
      if (s.type === 'load') register.write(newId(), 'movement', entry(s.product, s.quantity));
      if (s.type === 'waste') register.write(newId(), 'movement', exit(s.product, s.quantity));
      if ((s.type === 'edit' || s.type === 'undo') && existing.length > 0) {
        const id = existing[s.pick % existing.length]!;
        const kind = register.store.history(id)[0]!.op.type.startsWith('sale.') ? 'sale' : 'movement';
        const next = s.type === 'undo' ? null : kind === 'sale' ? sale(line(s.product, s.quantity)) : entry(s.product, s.quantity);
        register.write(id, kind, next);
      }
      if (s.type === 'sync') await register.engine.sync({ force: true });
      if (s.type === 'restart') register.start();
    }
  }
  network = 'up';
  clock.advance(VOID_DELAY_MS);
  for (const register of registers) expect(await register.engine.sync({ force: true })).toBe('synced');
  for (const register of registers) await register.engine.sync({ force: true });
  return { registers, server };
}

/** Long on purpose: fast-check prefers short lists, and with five steps nothing ever collides. */
const scenario = fc.array(step, { minLength: 20, maxLength: 60, size: 'max' });
const runs = { numRuns: 500, seed: 20261120 };

describe('two registers and a bad network', () => {
  it('every sale ends up exactly once on the server, with its last content', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (steps) => {
        const { registers, server } = await play(steps);
        const expected = registers.flatMap(({ local, store }) =>
          [...local].filter(([id, content]) => content !== null && store.history(id)[0]!.op.type.startsWith('sale.')).map(([id]) => baseOf(store.history(id))!.op.id),
        );
        expect(server.live('sale').sort()).toEqual(expected.sort());
        for (const { store, local } of registers) {
          for (const [id, content] of local) if (content?.kind === 'sale') expect(baseOf(store.history(id))!.result).toEqual(content);
          // Sales are facts: nothing of a sale is ever rejected here.
          expect(store.unresolved().filter(({ op }) => op.type.startsWith('sale.'))).toEqual([]);
        }
      }),
      runs,
    );
  });

  it('the queue only keeps what the server rejected, always after its dependency', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (steps) => {
        const { registers } = await play(steps);
        for (const { store, transport } of registers) {
          expect(store.unresolved().every(({ status, code }) => status === 'rejected' && code !== null)).toBe(true);
          const seen = new Set<string>();
          const known = new Set(store.operations.map(({ op }) => op.id));
          for (const { ops } of transport.pushes) {
            for (const op of ops) {
              if (op.dependsOn !== null && known.has(op.dependsOn)) expect(seen.has(op.dependsOn)).toBe(true);
              seen.add(op.id);
            }
          }
        }
      }),
      runs,
    );
  });

  it('the stock on the screen is the server plus what is still in the register', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (steps) => {
        const { registers, server } = await play(steps);
        for (const { store } of registers) {
          const snapshot = store.snapshot!;
          const shown = projectStock(new Map(snapshot.products.map(({ id, stock }) => [id, stock])), snapshot.asOf, store.operations);
          for (const id of [COFFEE, RICE]) {
            const rejected = store.unresolved().flatMap(({ stockDeltas }) => stockDeltas).filter((d) => d.productId === id).reduce((sum, { delta }) => sum + delta, 0);
            expect(shown.get(id)).toBe(server.stock(id) + rejected);
          }
        }
      }),
      runs,
    );
  });
});

describe('named conflicts of the spec', () => {
  it('two registers sell the last unit offline: both sales stay, stock -1', async () => {
    const { server } = await play([
      { type: 'load', device: 0, product: COFFEE, quantity: 1 },
      { type: 'sync', device: 0 },
      { type: 'network', state: 'down' },
      { type: 'sell', device: 0, product: COFFEE, quantity: 1 },
      { type: 'sell', device: 1, product: COFFEE, quantity: 1 },
      { type: 'sync', device: 0 },
    ]);
    expect(server.live('sale')).toHaveLength(2);
    expect(server.stock(COFFEE)).toBe(-1);
  });

  it('an answer lost during a void does not void twice', async () => {
    const { server } = await play([
      { type: 'sell', device: 0, product: COFFEE, quantity: 2 },
      { type: 'sync', device: 0 },
      { type: 'undo', device: 0, pick: 0 },
      { type: 'wait', ms: VOID_DELAY_MS },
      { type: 'network', state: 'lost' },
      { type: 'sync', device: 0 },
      { type: 'restart', device: 0 },
    ]);
    expect(server.stock(COFFEE)).toBe(0);
    expect(server.documents.size).toBe(2);
  });

});
