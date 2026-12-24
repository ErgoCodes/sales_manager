import type { SyncOperation, SyncOperationResult } from '@monaco/contracts';

import { isWaiting, type OperationUpdate, type StoredOperation } from './operations';
import type { SyncClock, SyncStore, SyncTransport, TransportFailure } from './ports';

export const MAX_BATCH_OPERATIONS = 100;
/** Under the 256 KB the server accepts, with room for the envelope. */
export const MAX_BATCH_BYTES = 240 * 1024;
export const MAX_BATCH_LEASES = 10;
export const BACKOFF = { baseMs: 2_000, maxMs: 15 * 60_000 } as const;

export type SyncOutcome =
  /** Queue sent and snapshot up to date. */
  | 'synced'
  /** Something to retry later; `nextAttemptAt` says when. */
  | 'offline'
  | 'waiting'
  | 'unauthenticated';

export interface SyncEngineOptions {
  readonly store: SyncStore;
  readonly transport: SyncTransport;
  readonly clock: SyncClock;
  /** In [0, 1). */
  readonly random?: () => number;
  readonly locationId: string;
  /** Who is signed in now: only their operations, and the ones they adopted, are sent. */
  readonly userId: () => string | null;
}

/**
 * Sends the queue of a linked register and refreshes its snapshot (SP5, ADR 0009).
 *
 * It never loses or repeats a sale: an operation stays in the log until the server answers
 * about it by id, and that id is the document's, so a resend after a lost answer is a
 * `duplicate`. Only one run at a time; a call during a run asks for one more pass.
 */
export class SyncEngine {
  private running: Promise<SyncOutcome> | null = null;
  private again = false;
  private failures = 0;
  private retryAt = 0;
  private batchLimit = MAX_BATCH_OPERATIONS;
  private readonly random: () => number;

  constructor(private readonly options: SyncEngineOptions) {
    this.random = options.random ?? Math.random;
    // The app died while a batch was on its way: nobody knows its result, so it is sent again.
    const interrupted = options.store.unresolved().filter(({ status }) => status === 'in_flight');
    if (interrupted.length > 0) options.store.update(interrupted.map(({ op }) => ({ id: op.id, status: 'pending' })));
  }

  /** When the backoff ends, or null when the engine may run right away. */
  get nextAttemptAt(): Date | null {
    return this.retryAt > this.options.clock.now().getTime() ? new Date(this.retryAt) : null;
  }

  /** `force`: the user asked, so the backoff is skipped. */
  sync({ force = false }: { force?: boolean } = {}): Promise<SyncOutcome> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (!force && this.nextAttemptAt) return Promise.resolve('waiting');
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Sends a rejected operation again as it is, with everything that was rejected because of it. */
  retry(id: string): void {
    this.revive(id, () => ({}));
  }

  /** The signed-in user takes responsibility for someone else's operation, with their own permissions. */
  adopt(id: string): void {
    this.revive(id, (op) => ({ op: { ...op, adopted: true } }));
  }

  /** What the user must decide: rejected operations and the ones of somebody who is not signed in. */
  attention(): StoredOperation[] {
    return this.options.store.unresolved().filter((stored) => stored.status === 'rejected' || (isWaiting(stored) && !this.isMine(stored.op)));
  }

  private revive(id: string, change: (op: SyncOperation) => Partial<OperationUpdate>): void {
    const unresolved = this.options.store.unresolved();
    const ids = new Set([id]);
    const updates: OperationUpdate[] = [];
    for (const { op, status, code } of unresolved) {
      const follows = op.dependsOn !== null && ids.has(op.dependsOn) && code === 'DEPENDENCY_REJECTED';
      if (op.id !== id && !follows) continue;
      ids.add(op.id);
      // It keeps its attempts: it was sent, so it is never rewritten.
      if (status === 'rejected' || status === 'pending') updates.push({ id: op.id, status: 'pending', code: null, ...change(op) });
    }
    if (updates.length > 0) this.options.store.update(updates);
  }

  private async run(): Promise<SyncOutcome> {
    let outcome: SyncOutcome;
    do {
      this.again = false;
      outcome = await this.pass();
    } while (this.again && outcome === 'synced');
    return outcome;
  }

  private async pass(): Promise<SyncOutcome> {
    for (let batch = this.nextBatch(); batch.length > 0; batch = this.nextBatch()) {
      const failure = await this.push(batch);
      if (failure) return this.fail(failure);
    }
    const { store, transport, locationId } = this.options;
    const pulled = await transport.pull({ locationId, pending: store.unresolved().filter(isWaiting).length, etag: store.etag() });
    if (pulled.type === 'ok') store.saveSnapshot(pulled.snapshot, pulled.etag);
    else if (pulled.type !== 'unchanged') return this.fail(pulled);
    this.failures = 0;
    this.retryAt = 0;
    return 'synced';
  }

  /**
   * The next operations in order. One that cannot go yet (its delay, another author) holds
   * back only what depends on it. What depends on a rejected one is rejected here too.
   */
  private nextBatch(): StoredOperation[] {
    const { store, clock } = this.options;
    const now = clock.now().getTime();
    const unresolved = store.unresolved();
    const rejected = new Set(unresolved.filter(({ status }) => status === 'rejected').map(({ op }) => op.id));
    const held = new Set<string>();
    const orphans: OperationUpdate[] = [];
    const batch: StoredOperation[] = [];
    const leases = new Set<string>();
    let bytes = 0;

    for (const stored of unresolved) {
      const { op, status, notBefore } = stored;
      if (status !== 'pending') continue;
      if (op.dependsOn !== null && rejected.has(op.dependsOn)) {
        rejected.add(op.id);
        orphans.push({ id: op.id, status: 'rejected', code: 'DEPENDENCY_REJECTED' });
        continue;
      }
      const early = notBefore !== null && Date.parse(notBefore) > now;
      if (early || !this.isMine(op) || (op.dependsOn !== null && held.has(op.dependsOn))) {
        held.add(op.id);
        continue;
      }
      const newLease = op.leaseId !== null && !leases.has(op.leaseId);
      const size = byteLength(op) + (newLease ? 2_048 : 0);
      const full = batch.length >= this.batchLimit || (newLease && leases.size >= MAX_BATCH_LEASES) || (batch.length > 0 && bytes + size > MAX_BATCH_BYTES);
      if (full) break;
      if (op.leaseId !== null) leases.add(op.leaseId);
      bytes += size;
      batch.push(stored);
    }
    if (orphans.length > 0) store.update(orphans);
    return batch;
  }

  private async push(batch: readonly StoredOperation[]): Promise<TransportFailure | null> {
    const { store, transport } = this.options;
    const tokens = store.leaseTokens([...new Set(batch.flatMap(({ op }) => op.leaseId ?? []))]);
    // Written before the request leaves: from now on the server may have them.
    store.update(batch.map(({ op, attempts }) => ({ id: op.id, status: 'in_flight', attempts: attempts + 1 })));
    const outcome = await transport.push({ leases: [...tokens.values()], ops: batch.map(({ op }) => op) });

    if (outcome.type === 'ok') return this.settle(batch, outcome.response.results);
    if (outcome.type === 'refused') {
      if (batch.length === 1) {
        store.update([{ id: batch[0]!.op.id, status: 'rejected', code: 'VALIDATION_FAILED' }]);
        this.batchLimit = MAX_BATCH_OPERATIONS;
        return null;
      }
      // Halve until the culprit is alone: the others must not pay for it.
      this.batchLimit = Math.floor(batch.length / 2);
    }
    store.update(batch.map(({ op }) => ({ id: op.id, status: 'pending' })));
    return outcome.type === 'refused' ? null : outcome;
  }

  /** Results are matched by id, never by position. One without an answer goes back to the queue. */
  private settle(batch: readonly StoredOperation[], results: readonly SyncOperationResult[]): TransportFailure | null {
    const byId = new Map(results.map((result) => [result.id, result]));
    let incomplete = false;
    this.options.store.update(
      batch.map(({ op }): OperationUpdate => {
        const result = byId.get(op.id);
        switch (result?.status) {
          case 'applied':
          case 'duplicate':
            return { id: op.id, status: 'applied', appliedAt: result.appliedAt, code: null, flags: result.flags };
          case 'rejected':
            return { id: op.id, status: 'rejected', code: result.code };
          default:
            incomplete = true;
            return { id: op.id, status: 'pending' };
        }
      }),
    );
    return incomplete ? { type: 'retry', retryAfterMs: null } : null;
  }

  /** Exponential backoff with full jitter on its upper half; the server's `Retry-After` wins when longer. */
  private fail(failure: TransportFailure): SyncOutcome {
    if (failure.type === 'unauthenticated') return 'unauthenticated';
    const ceiling = Math.min(BACKOFF.maxMs, BACKOFF.baseMs * 2 ** Math.min(this.failures, 20));
    this.failures += 1;
    const delay = ceiling / 2 + (ceiling / 2) * this.random();
    const requested = failure.type === 'retry' ? (failure.retryAfterMs ?? 0) : 0;
    this.retryAt = this.options.clock.now().getTime() + Math.max(delay, requested);
    return 'offline';
  }

  private isMine(op: SyncOperation): boolean {
    return op.adopted || op.authorUserId === this.options.userId();
  }
}

/** UTF-8 size of its JSON; Hermes has no `Buffer`. */
function byteLength(op: SyncOperation): number {
  let bytes = 0;
  for (const character of JSON.stringify(op)) {
    const code = character.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

