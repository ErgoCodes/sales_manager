import { createHash } from 'node:crypto';

import type { CurrencyCode, Permission, SyncPullQuery, SyncPullResponse } from '@monaco/contracts';
import { PERMISSIONS } from '@monaco/contracts';

import { canSeeCosts } from '../../catalog/domain/cost-visibility';
import { iso, isoOrNull } from '../../iam/application/admin-support';
import type { AuthenticatedActor } from '../../iam/domain/actor';
import type { Clock } from '../../iam/domain/auth-ports';
import { PermissionDenied, ResourceNotFound } from '../../iam/domain/errors';
import { PERMISSION_LEASE_POLICY, type PermissionLeaseService } from '../../iam/domain/permission-lease';
import { can } from '../../iam/domain/permissions';
import type { Snapshot, SnapshotProduct, SyncUnitOfWork } from '../domain/sync-ports';

/** Any of these makes a register useful in the location. */
const REGISTER_PERMISSIONS = ['sales:create', 'catalog:view', 'catalog:write', 'inventory:view', 'inventory:write'] as const satisfies readonly Permission[];

export interface PulledSnapshot {
  readonly body: SyncPullResponse;
  /** Strong validator of everything but `asOf` and the lease's own signature and dates. */
  readonly etag: string;
}

/**
 * GET /sync/pull (SP5 spec, "Pull"): the whole catalog and stock of one location plus a
 * fresh permission lease. Costs follow the catalog's rule (SP3 · D10). The ETag changes
 * once a day even if nothing else does, so an idle register still renews its lease.
 */
export class PullSnapshot {
  constructor(
    private readonly uow: SyncUnitOfWork,
    private readonly leases: PermissionLeaseService,
    private readonly clock: Clock,
  ) {}

  async execute(actor: AuthenticatedActor, { locationId, pending }: SyncPullQuery): Promise<PulledSnapshot> {
    if (!REGISTER_PERMISSIONS.some((permission) => can(actor.effective, permission, locationId))) throw new PermissionDenied('sales:create');
    const snapshot = await this.uow.run(actor.tenantId, async (scope) => {
      const found = await scope.sync.snapshot(locationId);
      if (!found) throw new ResourceNotFound('location');
      // The public demo is read-only, bookkeeping included.
      if (!actor.tenantReadOnly) await scope.sync.touchDevice(actor.deviceId, pending ?? null);
      return found;
    });

    const permissions = PERMISSIONS.filter((permission) => can(actor.effective, permission, locationId));
    const content = toContent(snapshot, canSeeCosts(actor.effective, locationId));
    const renewal = Math.floor(this.clock.now().getTime() / 1000 / PERMISSION_LEASE_POLICY.renewalSeconds);
    const etag = createHash('sha256')
      .update(JSON.stringify([content, permissions, actor.userId, actor.deviceId, renewal]))
      .digest('base64url');
    const lease = await this.leases.issue({ tenantId: actor.tenantId, userId: actor.userId, deviceId: actor.deviceId, locationId, permissions });
    return {
      etag: `"${etag}"`,
      body: {
        asOf: iso(snapshot.asOf),
        ...content,
        permissionLease: { id: lease.id, token: lease.token, expiresAt: iso(lease.expiresAt), permissions },
      },
    };
  }
}

function toContent({ tenant, location, products, reversedDocuments }: Snapshot, showCosts: boolean) {
  return {
    tenant: { ...tenant },
    location: { ...location, archivedAt: isoOrNull(location.archivedAt) },
    products: products.map((product) => toProduct(product, showCosts)),
    reversedDocuments: [...reversedDocuments],
  };
}

const money = (amount: number | null, currency: CurrencyCode) => (amount === null ? null : { amount, currency });

function toProduct({ archivedAt, cashPrice, transferPrice, costPrice, averageCost, ...product }: SnapshotProduct, showCosts: boolean) {
  return {
    ...product,
    archivedAt: isoOrNull(archivedAt),
    cashPrice: money(cashPrice, product.currency),
    transferPrice: money(transferPrice, product.currency),
    costPrice: showCosts ? money(costPrice, product.currency) : null,
    averageCost: showCosts ? { amount: averageCost, currency: product.currency } : null,
  };
}
