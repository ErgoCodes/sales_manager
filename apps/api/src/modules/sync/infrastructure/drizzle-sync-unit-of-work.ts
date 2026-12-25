import type { Database } from '../../../infrastructure/db/database';
import { withTenant } from '../../../infrastructure/db/with-tenant';
import { AuditRepository } from '../../iam/infrastructure/repositories/audit.repository';
import { InventoryLedgerRepository } from '../../inventory/infrastructure/repositories/inventory-ledger.repository';
import { InventoryReaderRepository } from '../../inventory/infrastructure/repositories/inventory-reader.repository';
import type { SyncScope, SyncUnitOfWork } from '../domain/sync-ports';
import { SyncDrizzleRepository } from './sync.repository';

export class DrizzleSyncUnitOfWork implements SyncUnitOfWork {
  constructor(private readonly db: Database) {}

  run<T>(tenantId: string, work: (scope: SyncScope) => Promise<T>): Promise<T> {
    return withTenant(this.db, tenantId, (tx) =>
      work({
        ledger: new InventoryLedgerRepository(tx, tenantId),
        reader: new InventoryReaderRepository(tx, tenantId),
        audit: new AuditRepository(tx, tenantId),
        sync: new SyncDrizzleRepository(tx, tenantId),
      }),
    );
  }
}
