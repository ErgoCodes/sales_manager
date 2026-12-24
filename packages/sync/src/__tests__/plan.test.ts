import { describe, expect, it } from 'vitest';

import { SyncOperation } from '@monaco/contracts';
import { planAggregate, stockEffect, VOID_DELAY_MS } from '..';
import { COFFEE, entry, exit, idFactory, line, ManualClock, MemoryStore, RICE, sale, START, uuid } from './fakes';

const TICKET = uuid(0x500);

function setup() {
  const store = new MemoryStore();
  const clock = new ManualClock();
  const newId = idFactory();
  const edit = (next: Parameters<MemoryStore['record']>[2], kind: 'sale' | 'movement' = 'sale') => store.record(TICKET, kind, next, clock.now(), newId);
  const sent = () => store.update([{ id: store.operations.at(-1)!.op.id, status: 'applied', attempts: 1, appliedAt: clock.now().toISOString() }]);
  const live = () => store.operations.filter(({ status }) => status !== 'superseded').map(({ op }) => op.type);
  return { store, edit, sent, live, last: () => store.operations.at(-1)! };
}

describe('planAggregate: before anything is sent', () => {
  it('the first document takes the id of the ticket and edits rewrite it in place', () => {
    const f = setup();
    f.edit(sale(line(COFFEE, 1)));
    expect(f.last().op).toMatchObject({ id: TICKET, type: 'sale.record', dependsOn: null, adopted: false });
    expect(f.edit(sale(line(COFFEE, 3)))).toMatchObject({ type: 'rewrite', id: TICKET });
    expect(f.store.operations).toHaveLength(1);
    expect(f.last()).toMatchObject({ seq: 1, stockDeltas: [{ productId: COFFEE, delta: -3 }] });
    expect(SyncOperation.parse(f.last().op)).toEqual(f.last().op);
  });

  it('undoing it sends nothing, and undoing the undo records it again', () => {
    const f = setup();
    f.edit(sale(line(COFFEE, 1)));
    expect(f.edit(null).type).toBe('supersede');
    expect(f.live()).toEqual([]);
    f.edit(sale(line(COFFEE, 1)));
    expect(f.live()).toEqual(['sale.record']);
  });

  it('the same content changes nothing, whatever the order of its keys', () => {
    const f = setup();
    f.edit(sale(line(COFFEE, 1)));
    f.sent();
    const reordered = { sale: { lines: [{ ...line(COFFEE, 1) }], occurredAt: new Date(START).toISOString() }, kind: 'sale' as const };
    expect(f.edit(reordered).type).toBe('none');
  });
});

describe('planAggregate: once the server may have it', () => {
  it('an edit is a correction with a new id that depends on the original', () => {
    const f = setup();
    f.edit(sale(line(COFFEE, 2)));
    f.sent();
    f.edit(sale(line(COFFEE, 1), line(RICE, 1)));
    const { op, stockDeltas } = f.last();
    expect(op).toMatchObject({ type: 'sale.correct', dependsOn: TICKET, payload: { saleId: TICKET } });
    expect(op.id).not.toBe(TICKET);
    expect(stockDeltas).toEqual([{ productId: COFFEE, delta: 1 }, { productId: RICE, delta: -1 }]);
    expect(SyncOperation.parse(op)).toEqual(op);

    // A second edit keeps both ids of the unsent correction.
    const { reversalId } = op.payload as { reversalId: string };
    f.edit(sale(line(COFFEE, 5)));
    expect(f.last().op).toMatchObject({ id: op.id, payload: { reversalId, saleId: TICKET } });
    // And going back to the original cancels it.
    expect(f.edit(sale(line(COFFEE, 2))).type).toBe('supersede');
  });

  it('a void waits for the undo; an edit after a sent void records a new document', () => {
    const f = setup();
    f.edit(sale(line(COFFEE, 2)));
    f.sent();
    f.edit(null);
    expect(f.last()).toMatchObject({ op: { type: 'sale.void', payload: { saleId: TICKET } }, notBefore: new Date(START + VOID_DELAY_MS).toISOString() });
    f.sent();
    f.edit(sale(line(COFFEE, 2)));
    expect(f.last().op).toMatchObject({ type: 'sale.record' });
    expect(f.last().op.id).not.toBe(TICKET);
  });

  it('one sent without an answer counts as known by the server', () => {
    const f = setup();
    f.edit(sale(line(COFFEE, 2)));
    f.store.update([{ id: TICKET, status: 'pending', attempts: 1 }]);
    expect(f.edit(sale(line(COFFEE, 1)))).toMatchObject({ type: 'append', draft: { op: { type: 'sale.correct' } } });
  });

  it('a new edit replaces a rejected attempt', () => {
    const f = setup();
    f.edit(entry(COFFEE, 5), 'movement');
    f.sent();
    f.edit(entry(COFFEE, 1), 'movement');
    const rejected = f.last().op.id;
    f.store.update([{ id: rejected, status: 'rejected', attempts: 1, code: 'INSUFFICIENT_STOCK' }]);
    expect(f.edit(entry(COFFEE, 4), 'movement')).toMatchObject({ type: 'append', supersede: [rejected], draft: { op: { type: 'inventory.correct', payload: { documentId: TICKET } } } });
    f.store.update([{ id: f.last().op.id, status: 'rejected' }]);
    // Going back to what the server has resolves it without sending anything.
    expect(f.edit(entry(COFFEE, 5), 'movement').type).toBe('supersede');
  });

  it('undoing a movement is a reversal, without delay', () => {
    const f = setup();
    f.edit(exit(COFFEE, 1), 'movement');
    f.sent();
    f.edit(null, 'movement');
    expect(f.last()).toMatchObject({ op: { type: 'inventory.reverse', payload: { documentId: TICKET } }, notBefore: null, stockDeltas: [{ productId: COFFEE, delta: 1 }] });
    expect(SyncOperation.parse(f.last().op)).toEqual(f.last().op);
  });

  it('nothing to undo in an empty history', () => {
    const context = { aggregateId: TICKET, kind: 'sale' as const, authorUserId: TICKET, locationId: TICKET, leaseId: null, now: new Date(START), newId: idFactory() };
    expect(planAggregate([], null, context)).toEqual({ type: 'none' });
  });
});

describe('stockEffect', () => {
  it('adds the lines of a product and signs every kind of movement', () => {
    expect([...stockEffect(sale(line(COFFEE, 0.1), line(COFFEE, 0.2)))]).toEqual([[COFFEE, -0.3]]);
    expect([...stockEffect(entry(COFFEE, 2))]).toEqual([[COFFEE, 2]]);
    expect([...stockEffect(exit(COFFEE, 2))]).toEqual([[COFFEE, -2]]);
    const adjustment = { kind: 'adjustment' as const, occurredAt: new Date(START).toISOString(), productId: COFFEE, quantityDelta: -4 };
    expect([...stockEffect({ kind: 'movement', movement: adjustment })]).toEqual([[COFFEE, -4]]);
  });
});
