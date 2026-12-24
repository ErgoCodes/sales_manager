import type { SaleLineInput, SyncMovement, SyncOperation, SyncOperationResult, SyncPullResponse, SyncPushRequest } from '@monaco/contracts';
import type { StockDelta } from '@monaco/domain';

import { type AggregateContent, type AggregateKind, type DraftOperation, type OperationUpdate, planAggregate, type StoredOperation, stockEffect } from '..';
import type { PullOutcome, PushOutcome, SyncStore, SyncTransport } from '..';

export const uuid = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
export const LOCATION = uuid(0xa1);
export const USER = uuid(0xb1);
export const COFFEE = uuid(0xc1);
export const RICE = uuid(0xc2);
export const START = Date.parse('2026-11-20T15:00:00.000Z');

/** Ids are shared by both registers of a simulation, so they never collide by accident. */
export function idFactory(start = 0x1000) {
  let next = start;
  return () => uuid(next++);
}

export class ManualClock {
  constructor(public ms = START) {}
  now = () => new Date(this.ms);
  advance(ms: number) {
    this.ms += ms;
  }
}

export const line = (productId: string, quantity: number): SaleLineInput => ({
  productId, quantity, unitPrice: { amount: 100, currency: 'CUP' }, discountPercent: 0, paymentMethod: 'cash', isCostSale: false,
});
export const sale = (...lines: SaleLineInput[]): AggregateContent => ({ kind: 'sale', sale: { occurredAt: new Date(START).toISOString(), lines } });
export const entry = (productId: string, quantity: number): AggregateContent => ({
  kind: 'movement',
  movement: { kind: 'entry', occurredAt: new Date(START).toISOString(), productId, quantity, unitCost: { amount: 40, currency: 'CUP' } } satisfies SyncMovement,
});
export const exit = (productId: string, quantity: number): AggregateContent => ({
  kind: 'movement',
  movement: { kind: 'exit', reason: 'shrinkage', occurredAt: new Date(START).toISOString(), productId, quantity },
});

/** The log in memory. It outlives the engine, as the database outlives the app. */
export class MemoryStore implements SyncStore {
  readonly operations: StoredOperation[] = [];
  readonly leases = new Map<string, string>();
  snapshot: SyncPullResponse | null = null;
  private savedEtag: string | null = null;

  unresolved() {
    return this.operations.filter(({ status }) => status === 'pending' || status === 'in_flight' || status === 'rejected').sort((a, b) => a.seq - b.seq);
  }
  update(changes: readonly OperationUpdate[]) {
    for (const { id, ...change } of changes) {
      const index = this.operations.findIndex(({ op }) => op.id === id);
      if (index < 0) throw new Error(`Unknown operation ${id}`);
      this.operations[index] = { ...this.operations[index]!, ...change };
    }
  }
  leaseTokens(ids: readonly string[]) {
    return new Map(ids.flatMap((id) => (this.leases.has(id) ? [[id, this.leases.get(id)!] as const] : [])));
  }
  etag() {
    return this.savedEtag;
  }
  saveSnapshot(snapshot: SyncPullResponse, etag: string | null) {
    this.snapshot = snapshot;
    this.savedEtag = etag;
  }

  history(aggregateId: string) {
    return this.operations.filter((stored) => stored.aggregateId === aggregateId);
  }
  append(draft: DraftOperation): StoredOperation {
    const stored: StoredOperation = { ...draft, seq: this.operations.length + 1, status: 'pending', attempts: 0, appliedAt: null, code: null, flags: [] };
    this.operations.push(stored);
    return stored;
  }
  /** What the mobile adapter does inside the transaction of the business write. */
  record(aggregateId: string, kind: AggregateKind, next: AggregateContent | null, now: Date, newId: () => string, userId = USER) {
    const plan = planAggregate(this.history(aggregateId), next, { aggregateId, kind, authorUserId: userId, locationId: LOCATION, leaseId: null, now, newId });
    if (plan.type === 'supersede') this.update(plan.ids.map((id) => ({ id, status: 'superseded' })));
    if (plan.type === 'append') {
      this.update(plan.supersede.map((id) => ({ id, status: 'superseded' })));
      this.append(plan.draft);
    }
    if (plan.type === 'rewrite') {
      const index = this.operations.findIndex(({ op }) => op.id === plan.id);
      this.operations[index] = { ...this.operations[index]!, ...plan.draft };
    }
    return plan;
  }
}

interface ServerDocument {
  readonly deltas: ReadonlyMap<string, number>;
  readonly kind: 'sale' | 'movement' | 'reversal';
  readonly reverses: string | null;
  readonly fingerprint: string;
  readonly createdAt: string;
}

/** The rules of the real server that matter to the queue: idempotency, one reversal per document, strict stock except for sales. */
export class FakeServer {
  readonly documents = new Map<string, ServerDocument>();
  constructor(private readonly clock: ManualClock) {}

  stock(productId: string): number {
    return [...this.documents.values()].reduce((sum, { deltas }) => sum + (deltas.get(productId) ?? 0), 0);
  }
  isReversed(id: string): boolean {
    return [...this.documents.values()].some(({ reverses }) => reverses === id);
  }
  /** Documents that count: neither reversals nor reversed. */
  live(kind: 'sale' | 'movement'): string[] {
    return [...this.documents].filter(([id, document]) => document.kind === kind && !this.isReversed(id)).map(([id]) => id);
  }

  push({ ops }: SyncPushRequest): SyncOperationResult[] {
    const rejected = new Set<string>();
    return ops.map((op) => {
      const code = op.dependsOn !== null && rejected.has(op.dependsOn) ? 'DEPENDENCY_REJECTED' : this.apply(op);
      if (typeof code === 'string') {
        rejected.add(op.id);
        return { id: op.id, status: 'rejected', appliedAt: null, code, flags: [] };
      }
      return { id: op.id, status: code.duplicate ? 'duplicate' : 'applied', appliedAt: this.documents.get(op.id)!.createdAt, code: null, flags: [] };
    });
  }

  snapshot(): SyncPullResponse {
    this.clock.advance(1);
    const products = [COFFEE, RICE].map((id) => ({
      id, name: id, unitOfMeasure: 'u', category: null, currency: 'CUP' as const, lowStockThreshold: null, expirationDate: null, archivedAt: null,
      cashPrice: null, transferPrice: null, costPrice: null, averageCost: null, stock: this.stock(id),
    }));
    return {
      asOf: this.clock.now().toISOString(),
      tenant: { id: uuid(1), name: 'T', timeZone: 'America/Havana' },
      location: { id: LOCATION, name: 'L', archivedAt: null },
      products,
      reversedDocuments: [],
      permissionLease: { id: uuid(2), token: 't', expiresAt: this.clock.now().toISOString(), permissions: [] },
    };
  }

  private apply(op: SyncOperation): 'NOT_FOUND' | 'ALREADY_REVERSED' | 'INSUFFICIENT_STOCK' | 'IDEMPOTENCY_CONFLICT' | { duplicate: boolean } {
    this.clock.advance(1);
    const fingerprint = JSON.stringify([op.type, op.payload]);
    const existing = this.documents.get(op.id);
    if (existing) return existing.fingerprint === fingerprint ? { duplicate: true } : 'IDEMPOTENCY_CONFLICT';
    const target = 'saleId' in op.payload ? op.payload.saleId : 'documentId' in op.payload ? op.payload.documentId : null;
    if (target !== null && !this.documents.has(target)) return 'NOT_FOUND';
    if (target !== null && this.isReversed(target)) return 'ALREADY_REVERSED';

    const undo = target === null ? new Map<string, number>() : new Map([...this.documents.get(target)!.deltas].map(([id, delta]) => [id, -delta]));
    const content = contentOf(op);
    const effect = stockEffect(content);
    const isSale = op.type.startsWith('sale.');
    if (!isSale) {
      for (const id of new Set([...undo.keys(), ...effect.keys()])) {
        const change = (undo.get(id) ?? 0) + (effect.get(id) ?? 0);
        if (change < 0 && this.stock(id) + change < 0) return 'INSUFFICIENT_STOCK';
      }
    }
    const createdAt = this.clock.now().toISOString();
    if (target !== null) {
      const id = 'reversalId' in op.payload ? op.payload.reversalId : op.id;
      this.documents.set(id, { deltas: undo, kind: 'reversal', reverses: target, fingerprint, createdAt });
    }
    if (content) this.documents.set(op.id, { deltas: effect, kind: content.kind, reverses: null, fingerprint, createdAt });
    return { duplicate: false };
  }
}

function contentOf(op: SyncOperation): AggregateContent | null {
  switch (op.type) {
    case 'sale.record':
    case 'sale.correct':
      return { kind: 'sale', sale: { occurredAt: op.payload.occurredAt, lines: op.payload.lines } };
    case 'inventory.record':
      return { kind: 'movement', movement: op.payload };
    case 'inventory.correct':
      return { kind: 'movement', movement: op.payload.movement };
    default:
      return null;
  }
}

/** `lost`: the server did the work and the answer never came back. */
export type Network = 'up' | 'down' | 'lost';

export class FakeTransport implements SyncTransport {
  readonly pushes: SyncPushRequest[] = [];
  network: () => Network = () => 'up';
  /** Overrides the next answers, in order. */
  readonly script: PushOutcome[] = [];
  pullOutcome: PullOutcome | null = null;
  constructor(private readonly server: FakeServer) {}

  async push(request: SyncPushRequest): Promise<PushOutcome> {
    this.pushes.push(request);
    const scripted = this.script.shift();
    if (scripted) return scripted;
    const network = this.network();
    if (network === 'down') return { type: 'retry', retryAfterMs: null };
    const results = this.server.push(request);
    return network === 'lost' ? { type: 'retry', retryAfterMs: null } : { type: 'ok', response: { results } };
  }
  async pull(): Promise<PullOutcome> {
    if (this.pullOutcome) return this.pullOutcome;
    if (this.network() !== 'up') return { type: 'retry', retryAfterMs: null };
    return { type: 'ok', snapshot: this.server.snapshot(), etag: '"e"' };
  }
}

export const total = (deltas: readonly StockDelta[], productId: string) => deltas.reduce((sum, d) => (d.productId === productId ? sum + d.delta : sum), 0);
