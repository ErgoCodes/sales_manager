import type { SyncOperation, SyncOperationResult, SyncPushRequest, SyncRejectionCode } from '@monaco/contracts';

import type { AdminRequest } from '../../iam/application/admin-support';
import type { Clock } from '../../iam/domain/auth-ports';
import { can } from '../../iam/domain/permissions';
import type { PermissionLeaseClaims, PermissionLeaseService } from '../../iam/domain/permission-lease';
import { payloadHash } from '../../inventory/application/payload-hash';
import type { SyncedInventory } from '../../inventory/application/synced-inventory.use-case';
import type { SyncedSales } from '../../sales/application/synced-sales.use-case';
import { LeaseInvalid, type RejectionClassifier, type SyncLog, type SyncUnitOfWork } from '../domain/sync-ports';

/** Beyond this the clock of the register is wrong, not just a little ahead (the same margin as online). */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

type Leases = ReadonlyMap<string, PermissionLeaseClaims>;

/**
 * POST /sync/push (SP5 spec, "Push"; ADR 0009). Operations run in the order received, each
 * in its own transaction, so one failure never undoes the previous ones:
 *
 *  - already written with the same content: `duplicate`, whatever the permissions say now;
 *  - permanent failure: `rejected`, and so is everything in the batch that depends on it;
 *  - transient failure: the batch stops there and the rest is `not_processed`, which keeps
 *    the order when the register retries.
 */
export class PushOperations {
  constructor(
    private readonly uow: SyncUnitOfWork,
    private readonly sales: SyncedSales,
    private readonly inventory: SyncedInventory,
    private readonly leases: PermissionLeaseService,
    private readonly classify: RejectionClassifier,
    private readonly clock: Clock,
    private readonly log: SyncLog,
  ) {}

  async execute(request: AdminRequest, body: SyncPushRequest): Promise<SyncOperationResult[]> {
    const startedAt = this.clock.now().getTime();
    const { tenantId, deviceId } = request.actor;
    const leases = await this.verifyLeases(body.leases);
    const results: SyncOperationResult[] = [];
    const rejected = new Set<string>();
    let stopped = false;

    for (const op of body.ops) {
      if (stopped) {
        results.push(notProcessed(op.id));
        continue;
      }
      const result = await this.process(request, op, leases, rejected);
      if (result.status === 'rejected') rejected.add(op.id);
      stopped = result.status === 'not_processed';
      results.push(result);
    }

    const counts: Record<string, number> = {};
    for (const { status, code } of results) counts[code ?? status] = (counts[code ?? status] ?? 0) + 1;
    this.log.batch({ tenantId, deviceId, size: body.ops.length, results: counts, durationMs: this.clock.now().getTime() - startedAt });
    return results;
  }

  private async process(request: AdminRequest, op: SyncOperation, leases: Leases, rejectedIds: ReadonlySet<string>): Promise<SyncOperationResult> {
    const { actor } = request;
    if (op.dependsOn !== null && rejectedIds.has(op.dependsOn)) return rejection(op.id, 'DEPENDENCY_REJECTED');
    const hash = payloadHash(op.type, { locationId: op.locationId, payload: op.payload });
    try {
      const previous = await this.findApplied(actor.tenantId, op.id);
      if (previous) {
        if (previous.payloadHash !== hash) return rejection(op.id, 'IDEMPOTENCY_CONFLICT');
        return { id: op.id, status: 'duplicate', appliedAt: previous.appliedAt.toISOString(), code: null, flags: [...previous.flags] };
      }
      // Someone else's operation is only taken over on purpose, and leaves a trace.
      if (op.authorUserId !== actor.userId && !op.adopted) return rejection(op.id, 'FORBIDDEN');
      const { created } = await this.apply(request, op, hash, leases);
      const applied = await this.findApplied(actor.tenantId, op.id);
      /* v8 ignore next -- the document was committed just above and the ledger is append-only */
      if (!applied) throw new Error('Applied operation without its document');
      if (created && op.authorUserId !== actor.userId) await this.auditAdoption(request, op);
      return { id: op.id, status: created ? 'applied' : 'duplicate', appliedAt: applied.appliedAt.toISOString(), code: null, flags: [...applied.flags] };
    } catch (error) {
      const code = this.classify(error);
      if (code) return rejection(op.id, code);
      this.log.transientFailure({ tenantId: actor.tenantId, deviceId: actor.deviceId, operationId: op.id, type: op.type, error });
      return notProcessed(op.id);
    }
  }

  private apply(request: AdminRequest, op: SyncOperation, hash: string, leases: Leases): Promise<{ created: boolean }> {
    const { id, locationId } = op;
    const base = { id, locationId, payloadHash: hash };
    switch (op.type) {
      case 'sale.record':
        return this.sales.record(request, {
          ...base,
          ...this.instant(op.payload.occurredAt),
          lines: op.payload.lines,
          authorUserId: op.authorUserId,
          authorizedByLease: !can(request.actor.effective, 'sales:create', locationId) && this.coveredByLease(request, op, leases),
        });
      case 'sale.void':
        return this.sales.void(request, { ...base, saleId: op.payload.saleId });
      case 'sale.correct': {
        const { saleId, reversalId, occurredAt, lines } = op.payload;
        return this.sales.correct(request, { ...base, saleId, reversalId, ...this.instant(occurredAt), lines });
      }
      case 'inventory.record':
        return this.inventory.record(request, { ...base, movement: this.clamped(op.payload) });
      case 'inventory.reverse':
        return this.inventory.reverse(request, { ...base, documentId: op.payload.documentId });
      case 'inventory.correct': {
        const { documentId, reversalId, movement } = op.payload;
        return this.inventory.correct(request, { ...base, documentId, reversalId, movement: this.clamped(movement) });
      }
    }
  }

  /**
   * A sale made offline while the author could still sell there (D2): genuine lease, same
   * tenant, user, register and location. Adopting someone's operation never uses a lease.
   */
  private coveredByLease({ actor }: AdminRequest, op: SyncOperation, leases: Leases): boolean {
    if (op.leaseId === null || op.authorUserId !== actor.userId) return false;
    const lease = leases.get(op.leaseId);
    if (!lease) throw new LeaseInvalid();
    return (
      lease.tenantId === actor.tenantId &&
      lease.userId === op.authorUserId &&
      lease.deviceId === actor.deviceId &&
      lease.locationId === op.locationId &&
      lease.permissions.includes('sales:create')
    );
  }

  private async verifyLeases(tokens: readonly string[]): Promise<Leases> {
    const claims = await Promise.all(tokens.map((token) => this.leases.verify(token)));
    return new Map(claims.flatMap((lease) => (lease ? [[lease.id, lease] as const] : [])));
  }

  /** What happened cannot be in the future: a register with a fast clock is corrected, not refused. */
  private instant(occurredAt: string): { occurredAt: Date; clockAdjusted: boolean } {
    const now = this.clock.now();
    const reported = new Date(occurredAt);
    const clockAdjusted = reported.getTime() > now.getTime() + FUTURE_TOLERANCE_MS;
    return { occurredAt: clockAdjusted ? now : reported, clockAdjusted };
  }

  private clamped<T extends { occurredAt: string }>(movement: T): T {
    return { ...movement, occurredAt: this.instant(movement.occurredAt).occurredAt.toISOString() };
  }

  private findApplied(tenantId: string, id: string) {
    return this.uow.run(tenantId, (scope) => scope.sync.findApplied(id));
  }

  private auditAdoption({ actor, ip }: AdminRequest, op: SyncOperation): Promise<void> {
    return this.uow.run(actor.tenantId, (scope) =>
      scope.audit.record({
        type: 'sync_operation_adopted',
        actorUserId: actor.userId,
        targetType: 'inventory_document',
        targetId: op.id,
        metadata: { authorUserId: op.authorUserId, operation: op.type, locationId: op.locationId },
        ip,
      }),
    );
  }
}

const rejection = (id: string, code: SyncRejectionCode): SyncOperationResult => ({ id, status: 'rejected', appliedAt: null, code, flags: [] });
const notProcessed = (id: string): SyncOperationResult => ({ id, status: 'not_processed', appliedAt: null, code: null, flags: [] });
