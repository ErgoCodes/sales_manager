import { Module } from '@nestjs/common';

import type { Database } from '../../infrastructure/db/database';
import { DATABASE } from '../../infrastructure/db/database.tokens';
import type { Clock } from '../iam/domain/auth-ports';
import { IamModule } from '../iam/iam.module';
import { CLOCK } from '../iam/iam.tokens';
import { RecordSale } from './application/record-sale.use-case';
import { SyncedSales } from './application/synced-sales.use-case';
import type { SalesUnitOfWork } from './domain/sales-ports';
import { DrizzleSalesUnitOfWork } from './infrastructure/drizzle-sales-unit-of-work';
import { SALES_UNIT_OF_WORK } from './sales.tokens';

/**
 * Sales (SP4, ADR 0007), with no controller: the demo seed records them with `RecordSale`
 * and the sync module applies what the registers push with `SyncedSales` (SP5, ADR 0009).
 */
@Module({
  imports: [IamModule],
  providers: [
    { provide: SALES_UNIT_OF_WORK, inject: [DATABASE], useFactory: (db: Database) => new DrizzleSalesUnitOfWork(db) },
    { provide: RecordSale, inject: [SALES_UNIT_OF_WORK, CLOCK], useFactory: (uow: SalesUnitOfWork, clock: Clock) => new RecordSale(uow, clock) },
    { provide: SyncedSales, inject: [SALES_UNIT_OF_WORK, CLOCK], useFactory: (uow: SalesUnitOfWork, clock: Clock) => new SyncedSales(uow, clock) },
  ],
  exports: [RecordSale, SyncedSales],
})
export class SalesModule {}
