import type { SyncRejectionCode } from '@monaco/contracts';
import { InvalidQuantityError } from '@monaco/domain';

import { pgError, REVERSED_ONCE_CONSTRAINT } from '../../../infrastructure/db/pg-error';
import { PermissionDenied, ResourceNotFound } from '../../iam/domain/errors';
import {
  AlreadyReversed,
  ArchivedResource,
  CurrencyMismatch,
  FutureOccurredAt,
  IdempotencyConflict,
  InsufficientStock,
} from '../../inventory/domain/inventory-errors';
import { LeaseInvalid } from '../domain/sync-ports';

const BY_ERROR: readonly (readonly [abstract new (...args: never[]) => Error, SyncRejectionCode])[] = [
  [PermissionDenied, 'FORBIDDEN'],
  [ResourceNotFound, 'NOT_FOUND'],
  [ArchivedResource, 'ARCHIVED'],
  [InsufficientStock, 'INSUFFICIENT_STOCK'],
  [AlreadyReversed, 'ALREADY_REVERSED'],
  [IdempotencyConflict, 'IDEMPOTENCY_CONFLICT'],
  [CurrencyMismatch, 'CURRENCY_MISMATCH'],
  [LeaseInvalid, 'LEASE_INVALID'],
  [FutureOccurredAt, 'VALIDATION_FAILED'],
  [InvalidQuantityError, 'VALIDATION_FAILED'],
];

/** Constraint violations: the same content fails again however many times it is sent. */
const BY_SQLSTATE: Readonly<Record<string, SyncRejectionCode>> = {
  '23503': 'NOT_FOUND',
  '23505': 'IDEMPOTENCY_CONFLICT',
  '23514': 'VALIDATION_FAILED',
  '22003': 'VALIDATION_FAILED',
};

/** Anything not listed (locks, timeouts, a lost connection, a bug) is worth a retry: a sale is never dropped by mistake. */
export function toRejectionCode(error: unknown): SyncRejectionCode | null {
  const known = BY_ERROR.find(([type]) => error instanceof type);
  if (known) return known[1];
  const pg = pgError(error);
  if (!pg) return null;
  if (pg.constraint === REVERSED_ONCE_CONSTRAINT) return 'ALREADY_REVERSED';
  return BY_SQLSTATE[pg.code] ?? null;
}
