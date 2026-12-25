import type { SaleSyncFlag, SyncMovement, SyncOperation, SyncRejectionCode } from '@monaco/contracts';
import type { ProjectedOperation, StockDelta, SyncOperationStatus } from '@monaco/domain';

export type SaleContent = Extract<SyncOperation, { type: 'sale.record' }>['payload'];

/** What a ticket or a movement of the register should be on the server. */
export type AggregateContent = { readonly kind: 'sale'; readonly sale: SaleContent } | { readonly kind: 'movement'; readonly movement: SyncMovement };
export type AggregateKind = AggregateContent['kind'];

/** One row of the register's operation log. */
export interface StoredOperation extends ProjectedOperation {
  /** Order of the queue: unique and increasing. */
  readonly seq: number;
  readonly op: SyncOperation;
  /** The local ticket or movement it belongs to. */
  readonly aggregateId: string;
  /** Content the server will have once applied; null when it undoes the document. */
  readonly result: AggregateContent | null;
  readonly status: SyncOperationStatus;
  /** Times it was sent. Zero means the server cannot know it, so it may still be rewritten. */
  readonly attempts: number;
  /** Not to be sent before (ISO), so an undo within the window sends nothing. */
  readonly notBefore: string | null;
  readonly appliedAt: string | null;
  readonly code: SyncRejectionCode | null;
  readonly flags: readonly SaleSyncFlag[];
  readonly stockDeltas: readonly StockDelta[];
}

/** An operation that has not left the register yet. */
export type DraftOperation = Pick<StoredOperation, 'op' | 'aggregateId' | 'result' | 'notBefore' | 'stockDeltas'>;
export type OperationUpdate = { readonly id: string } & Partial<Pick<StoredOperation, 'op' | 'status' | 'attempts' | 'appliedAt' | 'code' | 'flags'>>;

/** Sent at least once: the server may have it, whatever the register heard back. */
export const wasSent = ({ status, attempts }: Pick<StoredOperation, 'status' | 'attempts'>): boolean =>
  status === 'in_flight' || status === 'applied' || (status === 'pending' && attempts > 0);

export const isUnsent = ({ status, attempts }: Pick<StoredOperation, 'status' | 'attempts'>): boolean => status === 'pending' && attempts === 0;

/** Work the server still has to answer. */
export const isWaiting = ({ status }: Pick<StoredOperation, 'status'>): boolean => status === 'pending' || status === 'in_flight';
