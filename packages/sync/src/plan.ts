import type { SyncOperation } from '@monaco/contracts';
import { addQuantities, movementDelta, type StockDelta } from '@monaco/domain';

import { type AggregateContent, type AggregateKind, type DraftOperation, isUnsent, type StoredOperation, wasSent } from './operations';

/** Voiding a sale waits this long, so the "undo" of the snackbar sends nothing. */
export const VOID_DELAY_MS = 10_000;

export interface PlanContext {
  readonly aggregateId: string;
  readonly kind: AggregateKind;
  readonly authorUserId: string;
  readonly locationId: string;
  readonly leaseId: string | null;
  readonly now: Date;
  readonly newId: () => string;
}

/** What to write in the log so the server ends up with the wanted content. */
export type OperationPlan =
  | { readonly type: 'none' }
  /** The change goes back to what the server has (or will have): forget the unsent operation. */
  | { readonly type: 'supersede'; readonly ids: readonly string[] }
  | { readonly type: 'append'; readonly draft: DraftOperation; readonly supersede: readonly string[] }
  /** Same row and same place in the queue, other content. */
  | { readonly type: 'rewrite'; readonly id: string; readonly draft: DraftOperation };

/** The register changed a document that was recorded before it was linked: the server never heard of it. */
export class UnknownToServer extends Error {
  constructor() {
    super('The document was recorded before the register was linked');
    this.name = 'UnknownToServer';
  }
}

/**
 * One decision per edit, however many edits there are: compare what the server has or is
 * about to have (`base`) with what the register wants now (`next`, null to undo it).
 * Only operations that never left the register are rewritten; anything sent, answered or
 * not, is corrected with a new document. So at most one unsent operation per aggregate.
 */
export function planAggregate(history: readonly StoredOperation[], next: AggregateContent | null, context: PlanContext): OperationPlan {
  const base = baseOf(history);
  const unsent = history.find(isUnsent);
  // A new attempt replaces the rejected one: the user has just resolved it.
  const rejected = history.filter(({ status }) => status === 'rejected').map(({ op }) => op.id);
  const content = base?.result ?? null;

  if (sameContent(content, next)) {
    const ids = [...(unsent ? [unsent.op.id] : []), ...rejected];
    return ids.length > 0 ? { type: 'supersede', ids } : { type: 'none' };
  }

  // The first document takes the id of the ticket; the ones that replace it, a new id.
  const id = unsent?.op.id ?? (history.length === 0 ? context.aggregateId : context.newId());
  const draft = draftFor(id, base && content ? { id: base.op.id, content } : null, next, context, unsent);
  return unsent ? { type: 'rewrite', id, draft } : { type: 'append', draft, supersede: rejected };
}

/** The last operation the server has, or may have. */
export function baseOf(history: readonly StoredOperation[]): StoredOperation | null {
  return [...history].sort((a, b) => b.seq - a.seq).find(wasSent) ?? null;
}

function draftFor(
  id: string,
  base: { readonly id: string; readonly content: AggregateContent } | null,
  next: AggregateContent | null,
  context: PlanContext,
  unsent: StoredOperation | undefined,
): DraftOperation {
  const envelope = {
    id,
    schemaVersion: 1 as const,
    dependsOn: base?.id ?? null,
    authorUserId: context.authorUserId,
    adopted: false,
    locationId: context.locationId,
    leaseId: context.leaseId,
  };
  const reversalId = unsent && 'reversalId' in unsent.op.payload ? unsent.op.payload.reversalId : context.newId();
  const voids = next === null && context.kind === 'sale';
  return {
    op: { ...envelope, ...command(base?.id ?? null, next, context.kind, reversalId) } as SyncOperation,
    aggregateId: context.aggregateId,
    result: next,
    notBefore: voids ? new Date(context.now.getTime() + VOID_DELAY_MS).toISOString() : null,
    stockDeltas: difference(stockEffect(next), stockEffect(base?.content ?? null)),
  };
}

function command(baseId: string | null, next: AggregateContent | null, kind: AggregateKind, reversalId: string): Pick<SyncOperation, 'type' | 'payload'> {
  if (baseId === null) {
    /* v8 ignore next -- nothing on both sides is `sameContent` */
    if (next === null) throw new Error('Nothing to record');
    return next.kind === 'sale' ? { type: 'sale.record', payload: next.sale } : { type: 'inventory.record', payload: next.movement };
  }
  if (next === null) {
    return kind === 'sale' ? { type: 'sale.void', payload: { saleId: baseId } } : { type: 'inventory.reverse', payload: { documentId: baseId } };
  }
  return next.kind === 'sale'
    ? { type: 'sale.correct', payload: { saleId: baseId, reversalId, ...next.sale } }
    : { type: 'inventory.correct', payload: { documentId: baseId, reversalId, movement: next.movement } };
}

/** What a content does to the stock, by product. The sign is the domain's. */
export function stockEffect(content: AggregateContent | null): Map<string, number> {
  const effect = new Map<string, number>();
  const add = (productId: string, delta: number) => effect.set(productId, addQuantities(effect.get(productId) ?? 0, delta));
  if (content?.kind === 'sale') for (const line of content.sale.lines) add(line.productId, movementDelta('sale', line.quantity));
  if (content?.kind === 'movement') {
    const { movement } = content;
    if (movement.kind === 'entry') add(movement.productId, movementDelta('entry', movement.quantity));
    if (movement.kind === 'exit') add(movement.productId, movementDelta(movement.reason, movement.quantity));
    if (movement.kind === 'adjustment') add(movement.productId, movementDelta('adjustment', movement.quantityDelta));
  }
  return effect;
}

function difference(next: ReadonlyMap<string, number>, base: ReadonlyMap<string, number>): StockDelta[] {
  return [...new Set([...base.keys(), ...next.keys()])]
    .map((productId) => ({ productId, delta: addQuantities(next.get(productId) ?? 0, -(base.get(productId) ?? 0)) }))
    .filter(({ delta }) => delta !== 0);
}

function sameContent(a: AggregateContent | null, b: AggregateContent | null): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sortKeys(v)]));
}
