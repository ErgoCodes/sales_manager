import { sql } from 'drizzle-orm';

import type { TenantTransaction } from '../../../infrastructure/db/with-tenant';
import { rows, toDate } from '../../iam/infrastructure/sql-helpers';
import type { AppliedOperation, NewCatalogProduct, Snapshot, SnapshotProduct, SyncRepository } from '../domain/sync-ports';

type Dated = Date | string;

interface ProductRow {
  id: string;
  name: string;
  unitOfMeasure: string;
  category: string | null;
  currency: SnapshotProduct['currency'];
  lowStockThreshold: string | null;
  expirationDate: string | null;
  archivedAt: Dated | null;
  cashPrice: string | number | null;
  transferPrice: string | number | null;
  costPrice: string | number | null;
  averageCost: string;
  stock: string;
}

const uuids = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;
const numberOrNull = (value: string | number | null) => (value === null ? null : Number(value));

export class SyncDrizzleRepository implements SyncRepository {
  constructor(
    private readonly tx: TenantTransaction,
    private readonly tenantId: string,
  ) {}

  async findApplied(documentId: string): Promise<AppliedOperation | null> {
    const [found] = await rows<{ payloadHash: string; appliedAt: Dated; flags: AppliedOperation['flags'] | null }>(
      this.tx,
      sql`select d.payload_hash as "payloadHash", d.created_at as "appliedAt", s.sync_flags as flags
          from inventory_documents d left join sales s on s.id = d.id and s.tenant_id = d.tenant_id
          where d.tenant_id = ${this.tenantId} and d.id = ${documentId}`,
    );
    return found ? { payloadHash: found.payloadHash, appliedAt: toDate(found.appliedAt), flags: found.flags ?? [] } : null;
  }

  async snapshot(locationId: string): Promise<Snapshot | null> {
    // `now()` is the transaction's start: everything this register pushed before asking is older.
    const [head] = await rows<{ asOf: Dated; tenantName: string; timeZone: string; name: string; archivedAt: Dated | null }>(
      this.tx,
      sql`select now() as "asOf", t.name as "tenantName", t.time_zone as "timeZone", l.name, l.archived_at as "archivedAt"
          from locations l join tenants t on t.id = l.tenant_id
          where l.tenant_id = ${this.tenantId} and l.id = ${locationId}`,
    );
    if (!head) return null;
    const products = await rows<ProductRow>(
      this.tx,
      sql`select p.id, p.name, p.unit_of_measure as "unitOfMeasure", p.category, p.currency,
                 p.low_stock_threshold::text as "lowStockThreshold", p.expiration_date::text as "expirationDate", p.archived_at as "archivedAt",
                 coalesce(lp.cash_price_override, p.cash_price) as "cashPrice",
                 coalesce(lp.transfer_price_override, p.transfer_price) as "transferPrice",
                 p.cost_price as "costPrice", coalesce(lp.average_cost, 0)::text as "averageCost", coalesce(s.stock, 0)::text as stock
          from products p
          left join location_products lp on lp.tenant_id = p.tenant_id and lp.location_id = ${locationId} and lp.product_id = p.id
          left join (select product_id, sum(quantity_delta) as stock from inventory_movements
                     where tenant_id = ${this.tenantId} and location_id = ${locationId} group by product_id) s on s.product_id = p.id
          where p.tenant_id = ${this.tenantId}
          order by p.id`,
    );
    const reversed = await rows<{ id: string }>(
      this.tx,
      sql`select reverses_document_id as id from inventory_documents
          where tenant_id = ${this.tenantId} and location_id = ${locationId} and kind = 'reversal' and created_at > now() - interval '30 days'
          order by reverses_document_id`,
    );
    return {
      asOf: toDate(head.asOf),
      tenant: { id: this.tenantId, name: head.tenantName, timeZone: head.timeZone },
      location: { id: locationId, name: head.name, archivedAt: toDate(head.archivedAt) },
      products: products.map((row) => ({
        ...row,
        lowStockThreshold: numberOrNull(row.lowStockThreshold),
        archivedAt: toDate(row.archivedAt),
        cashPrice: numberOrNull(row.cashPrice),
        transferPrice: numberOrNull(row.transferPrice),
        costPrice: numberOrNull(row.costPrice),
        averageCost: Number(row.averageCost),
        stock: Number(row.stock),
      })),
      reversedDocuments: reversed.map(({ id }) => id),
    };
  }

  async touchDevice(deviceId: string, pending: number | null): Promise<void> {
    await this.tx.execute(
      sql`update devices set last_sync_at = now(), last_reported_pending = ${pending} where tenant_id = ${this.tenantId} and id = ${deviceId}`,
    );
  }

  async lockOnboarding(): Promise<void> {
    await this.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sync-onboarding:${this.tenantId}`}, 0))`);
  }

  async existingProducts(ids: readonly string[]): Promise<ReadonlySet<string>> {
    const found = await rows<{ id: string }>(this.tx, sql`select id from products where tenant_id = ${this.tenantId} and id = any(${uuids(ids)})`);
    return new Set(found.map(({ id }) => id));
  }

  async isEmpty(): Promise<boolean> {
    const [row] = await rows<{ empty: boolean }>(
      this.tx,
      sql`select not exists (select 1 from products where tenant_id = ${this.tenantId})
             and not exists (select 1 from inventory_documents where tenant_id = ${this.tenantId}) as empty`,
    );
    return row!.empty;
  }

  async insertProducts(products: readonly NewCatalogProduct[], now: Date): Promise<void> {
    const values = products.map(
      (p) => sql`(${p.id}, ${this.tenantId}, ${p.name}, ${p.unitOfMeasure}, ${p.category}, ${p.currency}, ${p.costPrice}, ${p.cashPrice}, ${p.transferPrice},
                  ${p.lowStockThreshold}, ${p.expirationDate}, ${now}, ${now})`,
    );
    await this.tx.execute(
      sql`insert into products (id, tenant_id, name, unit_of_measure, category, currency, cost_price, cash_price, transfer_price,
                                low_stock_threshold, expiration_date, created_at, updated_at)
          values ${sql.join(values, sql`, `)}`,
    );
  }

  async archiveProducts(ids: readonly string[], now: Date): Promise<void> {
    await this.tx.execute(sql`update products set archived_at = ${now}, updated_at = ${now} where tenant_id = ${this.tenantId} and id = any(${uuids(ids)})`);
  }
}
