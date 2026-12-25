import { describe, expect, it, vi } from 'vitest';

import { owner } from '../../../iam/application/__tests__/admin-fakes';
import { OnboardingNotEmpty } from '../../domain/sync-ports';
import { SyncController } from '../sync.controller';
import { toSyncMappedError } from '../sync-http-errors';

describe('SyncController', () => {
  const push = { execute: vi.fn(async () => ['result']) };
  const pull = { execute: vi.fn(async () => ({ body: { asOf: 'now' }, etag: '"abc"' })) };
  const onboard = { execute: vi.fn(async () => ({ created: true })) };
  const controller = new SyncController(push as never, pull as never, onboard as never);
  const actor = owner();

  it('delegates with the actor and the client IP, and sends the ETag of the snapshot', async () => {
    const body = { leases: [], ops: [] };
    expect(await controller.push(actor, '10.0.0.1', body as never)).toEqual({ results: ['result'] });
    expect(push.execute).toHaveBeenCalledWith({ actor, ip: '10.0.0.1' }, body);

    const setHeader = vi.fn();
    expect(await controller.pull(actor, { locationId: 'l' } as never, { setHeader } as never)).toEqual({ asOf: 'now' });
    expect(setHeader.mock.calls).toEqual([['ETag', '"abc"'], ['Cache-Control', 'private, no-cache']]);

    expect(await controller.onboarding(actor, null, {} as never)).toEqual({ created: true });
  });

  it('maps only its own error', () => {
    expect(toSyncMappedError(new OnboardingNotEmpty())).toMatchObject({ status: 409, body: { error: { code: 'ONBOARDING_NOT_EMPTY' } } });
    expect(toSyncMappedError(new Error('x'))).toBeNull();
  });
});
