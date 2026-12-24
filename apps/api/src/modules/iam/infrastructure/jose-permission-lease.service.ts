import { PERMISSIONS, type Permission } from '@monaco/contracts';
import { importJWK, jwtVerify, SignJWT } from 'jose';

import { uuidv7 } from '../../../infrastructure/db/uuidv7';
import type { PermissionLeaseClaims, PermissionLeaseService } from '../domain/permission-lease';
import { PERMISSION_LEASE_POLICY } from '../domain/permission-lease';
import { type AccessTokenKeys, ALGORITHM, isUuid, type SigningKey, verificationKeyResolver } from './jose-access-token.service';

/** Own `typ` and `aud`: an access token is not a lease and a lease is not an access token. */
export const PERMISSION_LEASE_TYP = 'perm-lease+jwt';
export const PERMISSION_LEASE_AUDIENCE = 'monaco-mobile-lease';

const KNOWN = new Set<string>(PERMISSIONS);

/** Permission leases signed with the API's Ed25519 key (same rotation as the access tokens). */
export class JosePermissionLeaseService implements PermissionLeaseService {
  private readonly signingKey: Promise<SigningKey>;
  private readonly resolveKey;

  constructor(
    private readonly keys: AccessTokenKeys,
    private readonly issuer: string,
  ) {
    this.signingKey = importJWK(keys.current, ALGORITHM) as Promise<SigningKey>;
    this.resolveKey = verificationKeyResolver(keys);
  }

  async issue(claims: Omit<PermissionLeaseClaims, 'id' | 'expiresAt'>): Promise<{ token: string; id: string; expiresAt: Date }> {
    const id = uuidv7();
    const issuedAt = Math.floor(Date.now() / 1000);
    const exp = issuedAt + PERMISSION_LEASE_POLICY.ttlSeconds;
    const token = await new SignJWT({ tid: claims.tenantId, did: claims.deviceId, loc: claims.locationId, perms: [...claims.permissions] })
      .setProtectedHeader({ alg: ALGORITHM, kid: this.keys.current.kid, typ: PERMISSION_LEASE_TYP })
      .setSubject(claims.userId)
      .setIssuer(this.issuer)
      .setAudience(PERMISSION_LEASE_AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(exp)
      .setJti(id)
      .sign(await this.signingKey);
    return { token, id, expiresAt: new Date(exp * 1000) };
  }

  async verify(token: string): Promise<PermissionLeaseClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.resolveKey, {
        algorithms: [ALGORITHM],
        typ: PERMISSION_LEASE_TYP,
        issuer: this.issuer,
        audience: PERMISSION_LEASE_AUDIENCE,
        clockTolerance: PERMISSION_LEASE_POLICY.graceSeconds,
        requiredClaims: ['sub', 'tid', 'did', 'loc', 'perms', 'jti', 'iat', 'exp'],
      });
      const { sub, tid, did, loc, perms, jti, exp } = payload as Record<string, unknown>;
      if (![sub, tid, did, loc, jti].every(isUuid) || !Array.isArray(perms)) return null;
      return {
        id: jti as string,
        tenantId: tid as string,
        userId: sub as string,
        deviceId: did as string,
        locationId: loc as string,
        permissions: perms.filter((permission): permission is Permission => KNOWN.has(permission as string)),
        expiresAt: new Date((exp as number) * 1000),
      };
    } catch {
      return null;
    }
  }
}
