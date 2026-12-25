import { z } from 'zod';

import { AverageCost, CURRENCIES, IsoDateTime, Money, Quantity, SignedQuantity, Uuid } from '../common';
import { PERMISSIONS } from '../iam/permissions';
import { ExitReason, MAX_DOCUMENT_LINES, MAX_NOTES_LENGTH } from '../inventory/inventory';

/*
 * Offline sync of a linked register (SP5, ADR 0009). The unit is the operation: one
 * business command whose id is also the id of the document it creates, so the ledger's
 * idempotency (ADR 0006) covers every retry.
 */

/** The server accepts this version and, for one published release of the app, the previous one. */
export const SYNC_SCHEMA_VERSION = 1;
export const MAX_SYNC_OPERATIONS = 100;
/** Request body limit of `POST /sync/push`; the engine splits batches below it. */
export const MAX_SYNC_BODY_BYTES = 256 * 1024;
/** Of `POST /sync/onboarding`: it cannot be split, because it is one transaction. */
export const MAX_ONBOARDING_BODY_BYTES = 768 * 1024;
export const MAX_SYNC_LEASES = 10;
export const MAX_ONBOARDING_PRODUCTS = 1000;

/** `@monaco/domain` owns the payment methods; a test in apps/api checks both lists are equal. */
const PAYMENT_METHODS = ['cash', 'transfer'] as const;

/** numeric(5,2) between 0 and 100. */
const DiscountPercent = z
  .number()
  .min(0)
  .max(100)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'At most 2 decimals');

export const SaleLineInput = z
  .strictObject({
    productId: Uuid,
    quantity: Quantity,
    unitPrice: Money.meta({ description: 'Applied unit price, discount already included' }),
    discountPercent: DiscountPercent.meta({ description: 'Only records the discount given; it is not applied again' }),
    paymentMethod: z.enum(PAYMENT_METHODS),
    isCostSale: z.boolean(),
  })
  .meta({ id: 'SaleLineInput' });
export type SaleLineInput = z.infer<typeof SaleLineInput>;

/** A product may appear in several lines: part of it paid in cash and part by transfer. */
export const SaleLines = z.array(SaleLineInput).min(1).max(MAX_DOCUMENT_LINES);

const notes = z.string().trim().max(MAX_NOTES_LENGTH).optional();
const occurredAt = IsoDateTime.meta({ description: 'Business instant reported by the register; the server clamps future ones' });

/** The register records one product per movement, so a synced inventory document has one line. */
const EntryContent = z.strictObject({ kind: z.literal('entry'), occurredAt, notes, productId: Uuid, quantity: Quantity, unitCost: Money });
const ExitContent = z.strictObject({ kind: z.literal('exit'), occurredAt, notes, reason: ExitReason, productId: Uuid, quantity: Quantity });
const AdjustmentContent = z.strictObject({ kind: z.literal('adjustment'), occurredAt, notes, productId: Uuid, quantityDelta: SignedQuantity });
export const SyncMovement = z.discriminatedUnion('kind', [EntryContent, ExitContent, AdjustmentContent]).meta({ id: 'SyncMovement' });
export type SyncMovement = z.infer<typeof SyncMovement>;

const envelope = {
  id: Uuid.meta({ description: 'Id of the document it creates (the reversal, for sale.void and inventory.reverse) and idempotency key' }),
  schemaVersion: z.literal(SYNC_SCHEMA_VERSION),
  dependsOn: Uuid.nullable().meta({ description: 'Previous operation on the same ticket or movement' }),
  authorUserId: Uuid.meta({ description: 'Who did it on the register' }),
  adopted: z.boolean().meta({ description: "The session's user takes over someone else's operation, with their own permissions" }),
  locationId: Uuid,
  leaseId: Uuid.nullable().meta({ description: '`jti` of the permission lease in force when it was done' }),
};

export const SyncOperation = z
  .discriminatedUnion('type', [
    z.strictObject({ ...envelope, type: z.literal('sale.record'), payload: z.strictObject({ occurredAt, lines: SaleLines }) }),
    z.strictObject({ ...envelope, type: z.literal('sale.void'), payload: z.strictObject({ saleId: Uuid }) }),
    z.strictObject({
      ...envelope,
      type: z.literal('sale.correct'),
      payload: z.strictObject({ saleId: Uuid, reversalId: Uuid, occurredAt, lines: SaleLines }),
    }),
    z.strictObject({ ...envelope, type: z.literal('inventory.record'), payload: SyncMovement }),
    z.strictObject({ ...envelope, type: z.literal('inventory.reverse'), payload: z.strictObject({ documentId: Uuid }) }),
    z.strictObject({
      ...envelope,
      type: z.literal('inventory.correct'),
      payload: z.strictObject({ documentId: Uuid, reversalId: Uuid, movement: SyncMovement }),
    }),
  ])
  .meta({ id: 'SyncOperation' });
export type SyncOperation = z.infer<typeof SyncOperation>;
export type SyncOperationType = SyncOperation['type'];

export const SyncPushRequest = z
  .strictObject({
    leases: z.array(z.string().min(1).max(8192)).max(MAX_SYNC_LEASES).meta({ description: 'Signed leases the operations refer to by `leaseId`' }),
    ops: z.array(SyncOperation).min(1).max(MAX_SYNC_OPERATIONS),
  })
  .meta({ id: 'SyncPushRequest' });
export type SyncPushRequest = z.infer<typeof SyncPushRequest>;

export const SALE_SYNC_FLAGS = ['stock_shortfall', 'clock_adjusted', 'authorized_by_lease', 'adopted'] as const;
export const SaleSyncFlag = z.enum(SALE_SYNC_FLAGS).meta({ id: 'SaleSyncFlag' });
export type SaleSyncFlag = z.infer<typeof SaleSyncFlag>;

/** Permanent rejections: the register never retries them on its own. */
export const SYNC_REJECTION_CODES = [
  'FORBIDDEN',
  'NOT_FOUND',
  'ARCHIVED',
  'INSUFFICIENT_STOCK',
  'ALREADY_REVERSED',
  'IDEMPOTENCY_CONFLICT',
  'CURRENCY_MISMATCH',
  'LEASE_INVALID',
  'DEPENDENCY_REJECTED',
  'VALIDATION_FAILED',
] as const;
export const SyncRejectionCode = z.enum(SYNC_REJECTION_CODES).meta({ id: 'SyncRejectionCode' });
export type SyncRejectionCode = z.infer<typeof SyncRejectionCode>;

export const SyncOperationResult = z
  .object({
    id: Uuid,
    status: z
      .enum(['applied', 'duplicate', 'rejected', 'not_processed'])
      .meta({ description: 'duplicate: already applied with the same content. not_processed: retry it later, in order' }),
    appliedAt: IsoDateTime.nullable().meta({ description: 'Server time of the write; compare it with `asOf` of the pull' }),
    code: SyncRejectionCode.nullable(),
    flags: z.array(SaleSyncFlag),
  })
  .meta({ id: 'SyncOperationResult' });
export type SyncOperationResult = z.infer<typeof SyncOperationResult>;

export const SyncPushResponse = z
  .object({ results: z.array(SyncOperationResult).meta({ description: 'One per operation, in the same order' }) })
  .meta({ id: 'SyncPushResponse' });
export type SyncPushResponse = z.infer<typeof SyncPushResponse>;

export const SyncPullQuery = z
  .object({
    locationId: Uuid,
    pending: z
      .union([z.string().regex(/^\d{1,9}$/).transform(Number), z.number()])
      .pipe(z.int().min(0))
      .optional()
      .meta({ description: 'Operations the register still has to push; shown in the devices page' }),
  })
  .meta({ id: 'SyncPullQuery' });
export type SyncPullQuery = z.infer<typeof SyncPullQuery>;

const COSTS_NOTE = 'Null without catalog:write or inventory:write in the location, or when unset';

export const SyncProduct = z
  .object({
    id: Uuid,
    name: z.string(),
    unitOfMeasure: z.string(),
    category: z.string().nullable(),
    currency: z.enum(CURRENCIES),
    lowStockThreshold: z.number().nullable(),
    expirationDate: z.string().nullable(),
    archivedAt: IsoDateTime.nullable(),
    cashPrice: Money.nullable().meta({ description: 'Effective price in the location' }),
    transferPrice: Money.nullable(),
    costPrice: Money.nullable().meta({ description: COSTS_NOTE }),
    averageCost: AverageCost.nullable().meta({ description: COSTS_NOTE }),
    stock: z.number().meta({ description: 'Negative when synced sales oversold it' }),
  })
  .meta({ id: 'SyncProduct' });
export type SyncProduct = z.infer<typeof SyncProduct>;

/** Claims of the lease, for the register to read; only the server checks the signature. */
export const PermissionLease = z
  .object({
    id: Uuid,
    token: z.string().meta({ description: 'JWT `perm-lease+jwt`: never a bearer token' }),
    expiresAt: IsoDateTime,
    permissions: z.array(z.enum(PERMISSIONS)).meta({ description: 'Effective permissions in the location' }),
  })
  .meta({ id: 'PermissionLease' });
export type PermissionLease = z.infer<typeof PermissionLease>;

export const SyncPullResponse = z
  .object({
    asOf: IsoDateTime.meta({ description: 'Server time of the snapshot' }),
    tenant: z.object({ id: Uuid, name: z.string(), timeZone: z.string() }),
    location: z.object({ id: Uuid, name: z.string(), archivedAt: IsoDateTime.nullable() }),
    products: z.array(SyncProduct).meta({ description: 'The whole catalog, archived products included' }),
    reversedDocuments: z.array(Uuid).meta({ description: 'Documents of the location reversed in the last 30 days' }),
    permissionLease: PermissionLease,
  })
  .meta({ id: 'SyncPullResponse' });
export type SyncPullResponse = z.infer<typeof SyncPullResponse>;

const minorUnits = z.int().nonnegative();

export const OnboardingProduct = z
  .strictObject({
    id: Uuid.meta({ description: 'Local id: the register keeps it' }),
    name: z.string().trim().min(1).max(200),
    unitOfMeasure: z.string().trim().min(1).max(32),
    category: z.string().trim().min(1).max(64).nullable(),
    costPrice: minorUnits.nullable(),
    cashPrice: minorUnits.nullable(),
    transferPrice: minorUnits.nullable(),
    lowStockThreshold: z.number().nonnegative().max(99_999_999_999.999).nullable(),
    expirationDate: z.iso.date().nullable(),
    archived: z.boolean(),
    openingStock: z.union([z.literal(0), Quantity]),
    openingUnitCost: minorUnits.meta({ description: 'Unit cost of the opening entry' }),
  })
  .meta({ id: 'OnboardingProduct' });
export type OnboardingProduct = z.infer<typeof OnboardingProduct>;

export const OnboardingRequest = z
  .strictObject({
    locationId: Uuid,
    currency: z.enum(CURRENCIES).meta({ description: 'Currency of every amount: the register has only one' }),
    products: z
      .array(OnboardingProduct)
      .min(1)
      .max(MAX_ONBOARDING_PRODUCTS)
      .refine((items) => new Set(items.map((p) => p.id)).size === items.length, 'A product may appear only once'),
  })
  .meta({ id: 'OnboardingRequest' });
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

export const OnboardingResponse = z
  .object({ products: z.int(), openingEntries: z.int(), created: z.boolean().meta({ description: 'False for an idempotent retry' }) })
  .meta({ id: 'OnboardingResponse' });
export type OnboardingResponse = z.infer<typeof OnboardingResponse>;
