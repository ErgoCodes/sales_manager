import { describe, expect, it } from 'vitest';

import { PermissionDenied, ResourceNotFound } from '../../../iam/domain/errors';
import { AlreadyReversed, InsufficientStock } from '../../../inventory/domain/inventory-errors';
import { LeaseInvalid } from '../../domain/sync-ports';
import { toRejectionCode } from '../rejection-code';

describe('toRejectionCode', () => {
  const pg = (code: string, constraint?: string) => Object.assign(new Error('Failed query'), { cause: { code, constraint } });
  it.each([
    [new PermissionDenied('sales:create'), 'FORBIDDEN'],
    [new ResourceNotFound('location'), 'NOT_FOUND'],
    [new InsufficientStock([]), 'INSUFFICIENT_STOCK'],
    [new AlreadyReversed(), 'ALREADY_REVERSED'],
    [new LeaseInvalid(), 'LEASE_INVALID'],
    [pg('23503'), 'NOT_FOUND'],
    [pg('23505'), 'IDEMPOTENCY_CONFLICT'],
    [pg('23505', 'inventory_documents_tenant_id_reverses_document_id_unique'), 'ALREADY_REVERSED'],
    [pg('22003'), 'VALIDATION_FAILED'],
    [pg('40P01'), null],
    [pg('57014'), null],
    [new Error('connect ECONNREFUSED'), null],
  ])('%#', (error, code) => {
    expect(toRejectionCode(error)).toBe(code);
  });
});
