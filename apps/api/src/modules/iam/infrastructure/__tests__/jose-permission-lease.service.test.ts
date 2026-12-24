import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { PERMISSION_LEASE_POLICY } from '../../domain/permission-lease';
import { type AccessTokenKeys, JoseAccessTokenService } from '../jose-access-token.service';
import { JosePermissionLeaseService, PERMISSION_LEASE_AUDIENCE, PERMISSION_LEASE_TYP } from '../jose-permission-lease.service';

const ISSUER = 'https://api.example';
const ID = '0190a000-0000-7000-8000-000000000001';
const claims = { tenantId: ID, userId: ID, deviceId: ID, locationId: ID, permissions: ['sales:create'] as const };

async function newKeys(kid: string): Promise<AccessTokenKeys> {
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  return { current: { ...(await exportJWK(privateKey)), kid } as AccessTokenKeys['current'] };
}

let keys: AccessTokenKeys;
let leases: JosePermissionLeaseService;
let access: JoseAccessTokenService;
beforeAll(async () => {
  keys = await newKeys('k1');
  leases = new JosePermissionLeaseService(keys, ISSUER);
  access = new JoseAccessTokenService(keys, { issuer: ISSUER, audience: 'monaco-api', ttlSeconds: 600 });
});
afterEach(() => vi.useRealTimers());

describe('JosePermissionLeaseService', () => {
  it('round-trips its claims for 7 days', async () => {
    const { token, id, expiresAt } = await leases.issue(claims);
    expect(await leases.verify(token)).toEqual({ ...claims, id, expiresAt });
    expect(Math.round((expiresAt.getTime() - Date.now()) / 1000)).toBeCloseTo(PERMISSION_LEASE_POLICY.ttlSeconds, -1);
  });

  it('is valid until exp + grace, by the clock of the server', async () => {
    const { token, expiresAt } = await leases.issue(claims);
    vi.useFakeTimers();
    vi.setSystemTime(expiresAt.getTime() + (PERMISSION_LEASE_POLICY.graceSeconds - 60) * 1000);
    expect(await leases.verify(token)).not.toBeNull();
    vi.setSystemTime(expiresAt.getTime() + (PERMISSION_LEASE_POLICY.graceSeconds + 60) * 1000);
    expect(await leases.verify(token)).toBeNull();
  });

  it('is not an access token, nor the other way round', async () => {
    expect(await access.verify((await leases.issue(claims)).token)).toBeNull();
    expect(await leases.verify((await access.issue({ sub: ID, tid: ID, did: ID, sid: ID })).token)).toBeNull();
  });

  it('rejects another key and malformed claims', async () => {
    const foreign = new JosePermissionLeaseService(await newKeys('k1'), ISSUER);
    expect(await leases.verify((await foreign.issue(claims)).token)).toBeNull();
    expect(await leases.verify('not-a-token')).toBeNull();

    const { importJWK } = await import('jose');
    const sign = async (extra: Record<string, unknown>) =>
      new SignJWT({ tid: ID, did: ID, loc: ID, perms: ['sales:create'], ...extra })
        .setProtectedHeader({ alg: 'EdDSA', kid: 'k1', typ: PERMISSION_LEASE_TYP })
        .setSubject(ID).setIssuer(ISSUER).setAudience(PERMISSION_LEASE_AUDIENCE).setIssuedAt().setExpirationTime('1h').setJti(ID)
        .sign(await importJWK(keys.current, 'EdDSA'));
    expect(await leases.verify(await sign({ loc: 'x' }))).toBeNull();
    expect(await leases.verify(await sign({ perms: 'sales:create' }))).toBeNull();
    // A permission this version does not know grants nothing.
    expect((await leases.verify(await sign({ perms: ['sales:create', 'root'] })))!.permissions).toEqual(['sales:create']);
  });
});
