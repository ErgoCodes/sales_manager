import { MAX_DOCUMENT_LINES, type OnboardingRequest, type OnboardingResponse, uuidv7 } from '@monaco/contracts';

import { assertCatalogValues } from '../../catalog/application/catalog.use-cases';
import type { AdminRequest } from '../../iam/application/admin-support';
import type { Clock } from '../../iam/domain/auth-ports';
import { ResourceNotFound } from '../../iam/domain/errors';
import { authorize } from '../../iam/domain/permissions';
import { entryPlan } from '../../inventory/application/inventory.use-cases';
import { writeDocument } from '../../inventory/application/record-document';
import { ArchivedResource, IdempotencyConflict } from '../../inventory/domain/inventory-errors';
import { OnboardingNotEmpty, type SyncUnitOfWork } from '../domain/sync-ports';

export const OPENING_NOTE = 'Saldo inicial';

/**
 * POST /sync/onboarding (SP5 spec, "Onboarding"): the catalog and the stock of a business
 * that lived in one register, in one transaction. The products keep their local ids, so
 * nothing has to be remapped there, and the stock enters as `entry` documents at the
 * average cost the register had. Its sales history stays in the register (D7).
 */
export class OnboardRegister {
  constructor(
    private readonly uow: SyncUnitOfWork,
    private readonly clock: Clock,
  ) {}

  async execute(request: AdminRequest, body: OnboardingRequest): Promise<OnboardingResponse> {
    const { actor, ip } = request;
    authorize(actor, 'catalog:write');
    authorize(actor, 'inventory:write');
    for (const product of body.products) assertCatalogValues({ unitOfMeasure: product.unitOfMeasure, category: product.category });

    const now = this.clock.now();
    const stocked = body.products.filter((product) => product.openingStock > 0);
    const chunks = Array.from({ length: Math.ceil(stocked.length / MAX_DOCUMENT_LINES) }, (_, i) =>
      stocked.slice(i * MAX_DOCUMENT_LINES, (i + 1) * MAX_DOCUMENT_LINES),
    );
    const plans = chunks.map((products) =>
      entryPlan(request, this.clock, {
        id: uuidv7(),
        locationId: body.locationId,
        notes: OPENING_NOTE,
        lines: products.map((product) => ({
          productId: product.id,
          quantity: product.openingStock,
          unitCost: { amount: product.openingUnitCost, currency: body.currency },
        })),
      }),
    );
    const summary = { products: body.products.length, openingEntries: plans.length };

    return this.uow.run(actor.tenantId, async (scope) => {
      await scope.sync.lockOnboarding();
      const existing = await scope.sync.existingProducts(body.products.map((product) => product.id));
      // The ids are the register's own UUIDv7: finding them all means this import already ran.
      if (existing.size === body.products.length) return { ...summary, created: false };
      if (existing.size > 0) throw new IdempotencyConflict();
      if (!(await scope.sync.isEmpty())) throw new OnboardingNotEmpty();

      const [location] = await scope.ledger.lockLocations([body.locationId]);
      if (!location) throw new ResourceNotFound('location');
      if (location.archivedAt !== null) throw new ArchivedResource('location');

      await scope.sync.insertProducts(body.products.map((product) => ({ ...product, currency: body.currency })), now);
      for (const plan of plans) await writeDocument(scope, request, plan);
      // After their opening entry: an archived product takes none.
      const archived = body.products.filter((product) => product.archived).map((product) => product.id);
      if (archived.length > 0) await scope.sync.archiveProducts(archived, now);
      await scope.audit.record({
        type: 'sync_onboarding_completed',
        actorUserId: actor.userId,
        targetType: 'location',
        targetId: body.locationId,
        metadata: { ...summary, deviceId: actor.deviceId },
        ip,
      });
      return { ...summary, created: true };
    });
  }
}
