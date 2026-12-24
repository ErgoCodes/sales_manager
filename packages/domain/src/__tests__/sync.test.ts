import { describe, expect, it } from 'vitest';

import { businessDateIn, occurredAtFromBusinessDate, projectStock, type ProjectedOperation } from '../sync';

const HAVANA = 'America/Havana';

describe('occurredAtFromBusinessDate', () => {
  const now = new Date('2026-07-02T03:30:00Z'); // still July 1st in Havana (UTC-4)

  it('uses the current instant for today in the tenant zone', () => {
    expect(businessDateIn(now, HAVANA)).toBe('2026-07-01');
    expect(occurredAtFromBusinessDate('2026-07-01', HAVANA, now)).toBe(now);
  });

  it.each([
    ['2026-07-02', '2026-07-02T16:00:00.000Z'],
    ['2026-01-15', '2026-01-15T17:00:00.000Z'],
    // Both days Cuba changes its clocks, at midnight.
    ['2026-03-08', '2026-03-08T16:00:00.000Z'],
    ['2026-11-01', '2026-11-01T17:00:00.000Z'],
  ])('uses noon in the tenant zone for %s', (date, expected) => {
    const instant = occurredAtFromBusinessDate(date, HAVANA, now);
    expect(instant.toISOString()).toBe(expected);
    expect(businessDateIn(instant, HAVANA)).toBe(date);
  });

  it('keeps the day in zones far from UTC', () => {
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
      expect(businessDateIn(occurredAtFromBusinessDate('2026-05-05', zone, now), zone)).toBe('2026-05-05');
    }
  });

  it('rejects a date it cannot read', () => {
    expect(() => occurredAtFromBusinessDate('ayer', HAVANA, now)).toThrow(RangeError);
  });
});

describe('projectStock', () => {
  const asOf = '2026-07-01T12:00:00.000Z';
  const operation = (over: Partial<ProjectedOperation>): ProjectedOperation => ({
    status: 'pending',
    appliedAt: null,
    stockDeltas: [{ productId: 'coffee', delta: -1 }],
    ...over,
  });

  it.each([
    ['pending', null, 9],
    ['in_flight', null, 9],
    ['rejected', null, 9],
    ['superseded', null, 10],
    ['discarded', null, 10],
    ['applied', '2026-07-01T12:00:00.001Z', 9],
    ['applied', '2026-07-01T12:00:00.000Z', 10],
    ['applied', '2026-07-01T11:59:59.000Z', 10],
  ] as const)('%s applied at %s leaves %d', (status, appliedAt, expected) => {
    const stock = projectStock(new Map([['coffee', 10]]), asOf, [operation({ status, appliedAt })]);
    expect(stock.get('coffee')).toBe(expected);
  });

  it('adds without float drift, reaches products the server has no stock of and keeps the input intact', () => {
    const server = new Map([['rice', 0.3]]);
    const stock = projectStock(server, asOf, [
      operation({ stockDeltas: [{ productId: 'rice', delta: -0.1 }, { productId: 'beans', delta: -2 }] }),
      operation({ stockDeltas: [{ productId: 'rice', delta: -0.2 }] }),
    ]);
    expect(stock.get('rice')).toBe(0);
    expect(stock.get('beans')).toBe(-2);
    expect(server.get('rice')).toBe(0.3);
  });
});
