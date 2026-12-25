import type { SyncPullResponse, SyncPushRequest, SyncPushResponse } from '@monaco/contracts';

import type { OperationUpdate, StoredOperation } from './operations';

/** The register's log and snapshot. Synchronous, like expo-sqlite inside a transaction. */
export interface SyncStore {
  /** Operations still to resolve (`pending`, `in_flight`, `rejected`), by `seq`. */
  unresolved(): StoredOperation[];
  /** All or nothing. */
  update(changes: readonly OperationUpdate[]): void;
  /** Signed tokens of those leases; unknown ids are left out. */
  leaseTokens(ids: readonly string[]): ReadonlyMap<string, string>;
  etag(): string | null;
  /** Replaces the snapshot and its ETag, and stores the new lease, in one transaction. */
  saveSnapshot(snapshot: SyncPullResponse, etag: string | null): void;
}

export type TransportFailure =
  /** No connection, a timeout, 429 or 5xx: nothing is known about the request. */
  | { readonly type: 'retry'; readonly retryAfterMs: number | null }
  /** The session ended: the queue waits for the next login. */
  | { readonly type: 'unauthenticated' }
  /** The server refuses the request as a whole (400 or 413): some operation in it is the reason. */
  | { readonly type: 'refused' };

export type PushOutcome = { readonly type: 'ok'; readonly response: SyncPushResponse } | TransportFailure;
export type PullOutcome =
  | { readonly type: 'ok'; readonly snapshot: SyncPullResponse; readonly etag: string | null }
  | { readonly type: 'unchanged' }
  | TransportFailure;

/** Never throws for a network problem: it answers `retry`. */
export interface SyncTransport {
  push(request: SyncPushRequest): Promise<PushOutcome>;
  pull(query: { readonly locationId: string; readonly pending: number; readonly etag: string | null }): Promise<PullOutcome>;
}

export interface SyncClock {
  now(): Date;
}
