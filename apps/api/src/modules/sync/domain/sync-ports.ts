import type { CurrencyCode, SaleSyncFlag, SyncRejectionCode } from '@monaco/contracts';

import type { InventoryScope } from '../../inventory/domain/inventory-ports';

/** A document an earlier push already wrote. */
export interface AppliedOperation {
  readonly payloadHash: string;
  /** `created_at`: the database's clock, the same one as `asOf` of the snapshot. */
  readonly appliedAt: Date;
  /** Of its sale; empty for any other document. */
  readonly flags: readonly SaleSyncFlag[];
}

/** One product as a register needs it. Amounts in minor units of its currency. */
export interface SnapshotProduct {
  readonly id: string;
  readonly name: string;
  readonly unitOfMeasure: string;
  readonly category: string | null;
  readonly currency: CurrencyCode;
  readonly lowStockThreshold: number | null;
  readonly expirationDate: string | null;
  readonly archivedAt: Date | null;
  /** Effective in the location: override, else base price. */
  readonly cashPrice: number | null;
  readonly transferPrice: number | null;
  readonly costPrice: number | null;
  readonly averageCost: number;
  readonly stock: number;
}

export interface Snapshot {
  readonly asOf: Date;
  readonly tenant: { readonly id: string; readonly name: string; readonly timeZone: string };
  readonly location: { readonly id: string; readonly name: string; readonly archivedAt: Date | null };
  readonly products: readonly SnapshotProduct[];
  readonly reversedDocuments: readonly string[];
}

export interface NewCatalogProduct {
  readonly id: string;
  readonly name: string;
  readonly unitOfMeasure: string;
  readonly category: string | null;
  readonly currency: CurrencyCode;
  readonly costPrice: number | null;
  readonly cashPrice: number | null;
  readonly transferPrice: number | null;
  readonly lowStockThreshold: number | null;
  readonly expirationDate: string | null;
}

/** Sync reads and the few writes no other module owns, on the current tenant (RLS). */
export interface SyncRepository {
  findApplied(documentId: string): Promise<AppliedOperation | null>;
  /** The whole snapshot of a location, or null when it is missing or of another tenant. */
  snapshot(locationId: string): Promise<Snapshot | null>;
  /** Records the register's sync in `devices` (shown in the web). */
  touchDevice(deviceId: string, pending: number | null): Promise<void>;
  /** Serializes the onboardings of the tenant until the transaction ends. */
  lockOnboarding(): Promise<void>;
  /** Which of these ids already exist in the tenant's catalog. */
  existingProducts(ids: readonly string[]): Promise<ReadonlySet<string>>;
  /** True when the tenant has no product and no inventory document at all. */
  isEmpty(): Promise<boolean>;
  insertProducts(products: readonly NewCatalogProduct[], now: Date): Promise<void>;
  archiveProducts(ids: readonly string[], now: Date): Promise<void>;
}

export interface SyncScope extends InventoryScope {
  readonly sync: SyncRepository;
}

/** Same contract as `TenantUnitOfWork`: one `withTenant` transaction per `run`. */
export interface SyncUnitOfWork {
  run<T>(tenantId: string, work: (scope: SyncScope) => Promise<T>): Promise<T>;
}

/**
 * Tells a permanent failure (the register must show it) from a transient one (null: retry
 * later). An adapter, because lock timeouts and constraint violations are Postgres errors.
 */
export type RejectionClassifier = (error: unknown) => SyncRejectionCode | null;

export interface SyncLog {
  /** An operation failed for a reason that may go away: the batch stops there. */
  transientFailure(context: { readonly tenantId: string; readonly deviceId: string; readonly operationId: string; readonly type: string; readonly error: unknown }): void;
  /** One line per batch: counts by result, never amounts. */
  batch(context: { readonly tenantId: string; readonly deviceId: string; readonly size: number; readonly results: Readonly<Record<string, number>>; readonly durationMs: number }): void;
}

/** The tenant already has a catalog or movements: importing a register on top would duplicate them. */
export class OnboardingNotEmpty extends Error {
  readonly code = 'ONBOARDING_NOT_EMPTY';

  constructor() {
    super('The business already has products or movements');
    this.name = 'OnboardingNotEmpty';
  }
}

/** The operation names a lease that is forged, too old, or was not sent. */
export class LeaseInvalid extends Error {
  readonly code = 'LEASE_INVALID';
}
