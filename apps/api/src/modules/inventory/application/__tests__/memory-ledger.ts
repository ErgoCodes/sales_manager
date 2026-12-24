import type { LedgerLine } from '@monaco/domain';
import { vi } from 'vitest';

import { LOC_1, LOC_2 } from '../../../iam/application/__tests__/admin-fakes';
import {
  type InventoryLedger,
  type InventoryScope,
  type InventoryUnitOfWork,
  type LocationState,
  type PairKey,
  pairKey,
  type ProductState,
  type StoredDocument,
  type StoredMovement,
} from '../../domain/inventory-ports';
import { activeProduct, CREATED_AT, fakeReader, PRODUCT_A, PRODUCT_B } from './inventory-fakes';

/**
 * A ledger that really keeps its documents, for flows that write several of them (synced
 * sales, corrections): stock is the sum of the movements and a failed `run` rolls back.
 */
export function memoryInventory() {
  let documents = new Map<string, StoredDocument>();
  let averageCosts = new Map<string, number>();
  const locations: LocationState[] = [LOC_1, LOC_2].map((id) => ({ id, archivedAt: null }));
  const products: ProductState[] = [activeProduct(PRODUCT_A), activeProduct(PRODUCT_B)];
  const movements = () => [...documents.values()].flatMap((document) => document.movements.map((movement) => ({ document, movement })));
  const stockOf = (pair: PairKey) =>
    movements().reduce((sum, { movement }) => (pairKey(movement) === pairKey(pair) ? sum + movement.quantityDelta : sum), 0);
  const reversalOf = (id: string) => [...documents.values()].find((document) => document.reversesDocumentId === id)?.id ?? null;

  const ledger: InventoryLedger = {
    insertDocumentHeader: async (header) => {
      if (documents.has(header.id) || (header.reversesDocumentId !== null && reversalOf(header.reversesDocumentId) !== null)) return false;
      documents.set(header.id, { ...header, locationName: 'L', targetLocationName: null, createdAt: CREATED_AT, movements: [] } as unknown as StoredDocument);
      return true;
    },
    findDocument: async (id) => documents.get(id) ?? null,
    findReversalOf: async (id) => reversalOf(id),
    pairLedger: async (pair): Promise<LedgerLine[]> =>
      movements()
        .filter(({ movement }) => pairKey(movement) === pairKey(pair))
        .map(({ document, movement }) => ({
          documentId: document.id,
          kind: movement.kind,
          quantityDelta: movement.quantityDelta,
          unitCost: movement.unitCost,
          reversesDocumentId: document.reversesDocumentId,
        })),
    lockLocations: async (ids) => locations.filter(({ id }) => ids.includes(id)),
    lockProducts: async (ids) => products.filter(({ id }) => ids.includes(id)),
    ensureLocationProducts: async () => {},
    lockLocationProducts: async (pairs) => pairs.map((pair) => ({ ...pair, averageCost: averageCosts.get(pairKey(pair)) ?? 0 })),
    sumStock: async (pairs) => new Map(pairs.map((pair) => [pairKey(pair), stockOf(pair)])),
    insertMovements: async (documentId, lines) => {
      const document = documents.get(documentId)!;
      const stored = lines.map((line, index) => ({
        reversesMovementId: null,
        ...line,
        id: `${documentId}-${index}`,
        documentId,
        currency: products.find(({ id }) => id === line.productId)!.currency,
        createdAt: CREATED_AT,
      })) as StoredMovement[];
      documents.set(documentId, { ...document, movements: stored });
    },
    setAverageCost: async (pair, averageCost) => {
      averageCosts.set(pairKey(pair), averageCost);
    },
  };
  const audit = { record: vi.fn(async (_event: { type: string; metadata?: unknown }) => {}) };
  const scope: InventoryScope = { ledger, reader: fakeReader(), audit };

  /** One transaction: a throw restores what was there. */
  async function transaction<T>(work: () => Promise<T>): Promise<T> {
    const before = [new Map(documents), new Map(averageCosts)] as const;
    try {
      return await work();
    } catch (error) {
      [documents, averageCosts] = before;
      throw error;
    }
  }
  const uow: InventoryUnitOfWork = { run: (_tenantId, work) => transaction(() => work(scope)) };

  return {
    uow,
    scope,
    transaction,
    audit,
    auditTypes: () => audit.record.mock.calls.map(([event]) => event.type),
    stock: (productId: string, locationId = LOC_1) => stockOf({ productId, locationId }),
    averageCost: (productId: string, locationId = LOC_1) => averageCosts.get(pairKey({ productId, locationId })) ?? 0,
    documentIds: () => [...documents.keys()],
  };
}
