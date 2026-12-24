import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import type { Database } from '../../infrastructure/db/database';
import { DATABASE } from '../../infrastructure/db/database.tokens';
import type { Clock } from '../iam/domain/auth-ports';
import type { PermissionLeaseService } from '../iam/domain/permission-lease';
import { IamModule } from '../iam/iam.module';
import { CLOCK, PERMISSION_LEASE_SERVICE } from '../iam/iam.tokens';
import { SyncedInventory } from '../inventory/application/synced-inventory.use-case';
import { InventoryModule } from '../inventory/inventory.module';
import { SyncedSales } from '../sales/application/synced-sales.use-case';
import { SalesModule } from '../sales/sales.module';
import { OnboardRegister } from './application/onboard-register.use-case';
import { PullSnapshot } from './application/pull-snapshot.use-case';
import { PushOperations } from './application/push-operations.use-case';
import type { SyncUnitOfWork } from './domain/sync-ports';
import { SyncController } from './http/sync.controller';
import { DrizzleSyncUnitOfWork } from './infrastructure/drizzle-sync-unit-of-work';
import { PinoSyncLog } from './infrastructure/pino-sync-log';
import { toRejectionCode } from './infrastructure/rejection-code';
import { SYNC_UNIT_OF_WORK } from './sync.tokens';

/** Offline registers (SP5, ADR 0009): push, pull and onboarding over the sales and inventory use cases. */
@Module({
  imports: [IamModule, InventoryModule, SalesModule],
  controllers: [SyncController],
  providers: [
    { provide: SYNC_UNIT_OF_WORK, inject: [DATABASE], useFactory: (db: Database) => new DrizzleSyncUnitOfWork(db) },
    {
      provide: PushOperations,
      inject: [SYNC_UNIT_OF_WORK, SyncedSales, SyncedInventory, PERMISSION_LEASE_SERVICE, CLOCK, PinoLogger],
      useFactory: (
        uow: SyncUnitOfWork,
        sales: SyncedSales,
        inventory: SyncedInventory,
        leases: PermissionLeaseService,
        clock: Clock,
        logger: PinoLogger,
      ) => {
        logger.setContext('Sync');
        return new PushOperations(uow, sales, inventory, leases, toRejectionCode, clock, new PinoSyncLog(logger));
      },
    },
    {
      provide: PullSnapshot,
      inject: [SYNC_UNIT_OF_WORK, PERMISSION_LEASE_SERVICE, CLOCK],
      useFactory: (uow: SyncUnitOfWork, leases: PermissionLeaseService, clock: Clock) => new PullSnapshot(uow, leases, clock),
    },
    { provide: OnboardRegister, inject: [SYNC_UNIT_OF_WORK, CLOCK], useFactory: (uow: SyncUnitOfWork, clock: Clock) => new OnboardRegister(uow, clock) },
  ],
})
export class SyncModule {}
