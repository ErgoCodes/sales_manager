import { addQuantities } from './inventory';

interface ZonedParts {
  date: string;
  /** Wall-clock time of the zone, read as if it were UTC. */
  wallClockMs: number;
}

function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? '';
  const date = `${read('year')}-${read('month')}-${read('day')}`;
  return { date, wallClockMs: Date.parse(`${date}T${read('hour')}:${read('minute')}:${read('second')}Z`) };
}

/** The local day (`yyyy-MM-dd`) of an instant in a time zone. */
export function businessDateIn(instant: Date, timeZone: string): string {
  return zonedParts(instant, timeZone).date;
}

/**
 * The instant of something the register recorded with only a business date. Today is
 * `now`; any other day is noon in the tenant's zone, far from the clock changes (Cuba
 * changes at midnight).
 */
export function occurredAtFromBusinessDate(date: string, timeZone: string, now: Date): Date {
  if (date === businessDateIn(now, timeZone)) return now;
  const noonAsUtc = Date.parse(`${date}T12:00:00Z`);
  if (Number.isNaN(noonAsUtc)) throw new RangeError(`Invalid business date: ${date}`);
  const offset = zonedParts(new Date(noonAsUtc), timeZone).wallClockMs - noonAsUtc;
  return new Date(noonAsUtc - offset);
}

export const SYNC_OPERATION_STATUSES = ['pending', 'in_flight', 'applied', 'rejected', 'superseded', 'discarded'] as const;
export type SyncOperationStatus = (typeof SYNC_OPERATION_STATUSES)[number];

export interface StockDelta {
  productId: string;
  delta: number;
}

export interface ProjectedOperation {
  status: SyncOperationStatus;
  /** Server time of the write; null until it is applied. */
  appliedAt: string | null;
  /** What the operation changes on top of the version the server had before it. */
  stockDeltas: readonly StockDelta[];
}

/**
 * Stock to show in a linked register: the server's snapshot plus every local operation the
 * snapshot does not include yet. Rejected ones still count (the goods did leave the shelf)
 * until someone resolves them. Both times are the server's, so the device clock never matters.
 */
export function projectStock(
  serverStock: ReadonlyMap<string, number>,
  asOf: string,
  operations: readonly ProjectedOperation[],
): Map<string, number> {
  const snapshotAt = Date.parse(asOf);
  const stock = new Map(serverStock);
  for (const { status, appliedAt, stockDeltas } of operations) {
    const waiting = status === 'pending' || status === 'in_flight' || status === 'rejected';
    const newerThanSnapshot = status === 'applied' && appliedAt !== null && Date.parse(appliedAt) > snapshotAt;
    if (!waiting && !newerThanSnapshot) continue;
    for (const { productId, delta } of stockDeltas) stock.set(productId, addQuantities(stock.get(productId) ?? 0, delta));
  }
  return stock;
}
