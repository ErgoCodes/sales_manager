import type { Permission } from '@monaco/contracts';

/**
 * A signed copy of what a user could do in one location (SP5 spec, "Auth offline"; ADR 0009).
 * It authenticates nothing: the AuthGuard rejects it as a bearer. It only lets the server
 * accept, later, a sale made offline while the permission was still held.
 */
export interface PermissionLeaseClaims {
  /** `jti`: the operations refer to it by this id. */
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly locationId: string;
  readonly permissions: readonly Permission[];
  readonly expiresAt: Date;
}

export interface PermissionLeaseService {
  issue(claims: Omit<PermissionLeaseClaims, 'id' | 'expiresAt'>): Promise<{ token: string; id: string; expiresAt: Date }>;
  /** Claims of a genuine lease that arrived before `exp` + the grace period, or null. */
  verify(token: string): Promise<PermissionLeaseClaims | null>;
}

const DAY_SECONDS = 24 * 60 * 60;

export const PERMISSION_LEASE_POLICY = {
  /** How long a register may work offline under it (D3). */
  ttlSeconds: 7 * DAY_SECONDS,
  /** Extra time for the operations to arrive, by the server's clock (D2): the register's clock is not trusted. */
  graceSeconds: 7 * DAY_SECONDS,
  /** An unchanged snapshot still renews the lease this often. */
  renewalSeconds: DAY_SECONDS,
} as const;
