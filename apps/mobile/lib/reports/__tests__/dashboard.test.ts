import createClient from 'openapi-fetch';

import type { components, paths } from '@/lib/api/schema';
import { BASE_URL, createFakeApi, json, me as baseMe } from '@/lib/session/__tests__/fake-api';

import {
  canViewDashboard,
  currenciesOf,
  dashboardHeader,
  dashboardLocations,
  healthView,
  loadDashboard,
  loadTopProducts,
  locationBars,
  resolveRange,
  seriesBars,
  summaryTiles,
  topBars,
  type DashboardData,
  type DashboardFilters,
} from '../dashboard';
import { money, quantity } from '../today';

type Me = components['schemas']['MeResponse_Output'];
type Grant = Me['permissions'][number];
type Summary = components['schemas']['ReportSummary_Output'];
type Totals = Summary['currencies'][number];
type Health = components['schemas']['InventoryHealth_Output'];
type Series = components['schemas']['DailySeries_Output'];
type Top = components['schemas']['TopProducts_Output'];
type ByLocation = components['schemas']['SummaryByLocation_Output'];

const CENTRO = '0190a000-0000-7000-8000-0000000000c1';
const PLAYA = '0190a000-0000-7000-8000-0000000000c2';
const ARROZ = '0190a000-0000-7000-8000-0000000000d1';
const YOGUR = '0190a000-0000-7000-8000-0000000000d2';

const META = { from: '2026-11-16', to: '2026-11-22', timeZone: 'America/Havana', asOf: '2026-11-22T19:05:41.000Z' };

function totals(currency: Totals['currency'], overrides: Partial<Totals> = {}): Totals {
  return {
    currency,
    cashSales: 150_000,
    transferSales: 50_000,
    totalSales: 200_000,
    profit: 60_000,
    margin: 0.3,
    tickets: 12,
    averageTicket: 16_667,
    shrinkageLoss: 1_000,
    ownerWithdrawals: 2_000,
    valuedEntries: 90_000,
    ...overrides,
  };
}

function summary(currencies: Totals[] = [totals('CUP'), totals('USD')]): Summary {
  return { scope: 'location', locationIds: [CENTRO, PLAYA], ...META, currencies };
}

function health(): Health {
  return {
    locationIds: [CENTRO, PLAYA],
    // 01:30 UTC on the 23rd is still the 22nd in Havana (UTC-5): the presets must end on the 22nd.
    timeZone: 'America/Havana',
    asOf: '2026-11-23T01:30:00.000Z',
    lowStock: { count: 1, items: [{ productId: ARROZ, locationId: CENTRO, name: 'Arroz', unitOfMeasure: 'kg', quantity: 2.5, threshold: 5 }] },
    stagnant: {
      count: 2,
      items: [
        { productId: ARROZ, locationId: PLAYA, name: 'Arroz', unitOfMeasure: 'kg', quantity: 40, lastSaleDate: '2026-10-01' },
        { productId: YOGUR, locationId: PLAYA, name: 'Yogur', unitOfMeasure: 'u', quantity: 3, lastSaleDate: null },
      ],
    },
    nearExpiration: { count: 4, items: [{ productId: YOGUR, locationId: CENTRO, name: 'Yogur', unitOfMeasure: 'u', quantity: 4, expirationDate: '2026-11-25' }] },
    inventoryValue: [
      { currency: 'CUP', amount: 1_000_000 },
      { currency: 'USD', amount: 25_000 },
    ],
  };
}

function series(): Series {
  return {
    locationIds: [CENTRO],
    ...META,
    series: [
      {
        currency: 'CUP',
        points: [
          { date: '2026-11-21', totalSales: 100_000, profit: -5_000 },
          { date: '2026-11-22', totalSales: 200_000, profit: 50_000 },
        ],
      },
    ],
  };
}

function top(): Top {
  return {
    locationIds: [CENTRO],
    ...META,
    by: 'quantity',
    items: [
      { productId: ARROZ, name: 'Arroz', unitOfMeasure: 'kg', currency: 'CUP', quantity: 12.5, totalSales: 50_000, profit: -1_000 },
      { productId: YOGUR, name: 'Yogur', unitOfMeasure: 'u', currency: 'CUP', quantity: 25, totalSales: 30_000, profit: 9_000 },
      { productId: ARROZ, name: 'Arroz', unitOfMeasure: 'kg', currency: 'USD', quantity: 1, totalSales: 500, profit: 100 },
    ],
  };
}

function byLocation(): ByLocation {
  return {
    ...META,
    locations: [
      { locationId: CENTRO, locationName: 'Centro', currencies: [totals('CUP', { totalSales: 300_000 })] },
      { locationId: PLAYA, locationName: 'Playa', currencies: [totals('USD')] },
    ],
  };
}

function setup() {
  const fake = createFakeApi();
  const api = createClient<paths>({ baseUrl: BASE_URL, fetch: fake.fetch });
  const queryOf = (path: string) => {
    const request = fake.fetch.mock.calls.map(([r]) => r).find((r) => new URL(r.url).pathname === path);
    return request ? Object.fromEntries(new URL(request.url).searchParams) : undefined;
  };
  return { fake, api, queryOf };
}

function replyAll(fake: ReturnType<typeof createFakeApi>) {
  fake.on('GET /reports/inventory-health', json(200, health()));
  fake.on('GET /reports/summary', json(200, summary()));
  fake.on('GET /reports/daily-series', json(200, series()));
  fake.on('GET /reports/top-products', json(200, top()));
  fake.on('GET /reports/by-location', json(200, byLocation()));
}

const ALL_7D: DashboardFilters = { period: '7d', order: 'quantity' };

describe('canViewDashboard', () => {
  it('needs reports:view somewhere; reports:view_own alone (cashier) is only "Hoy"', () => {
    expect(canViewDashboard({ ...baseMe(), permissions: [{ permission: 'reports:view', scope: { type: 'locations', locationIds: [CENTRO] } }] })).toBe(true);
    expect(canViewDashboard({ ...baseMe(), permissions: [{ permission: 'reports:view_own', scope: { type: 'tenant' } }] })).toBe(false);
  });
});

describe('dashboardLocations', () => {
  it('offers only the active locations where /me grants reports:view (reports:view_own is "Hoy")', async () => {
    const { fake, api } = setup();
    fake.on(
      'GET /locations',
      json(200, {
        items: [
          { id: CENTRO, name: 'Centro', code: 'CEN', archivedAt: null, createdAt: '2026-11-01T12:00:00.000Z' },
          { id: PLAYA, name: 'Playa', code: 'PLA', archivedAt: null, createdAt: '2026-11-01T12:00:00.000Z' },
        ],
        nextCursor: null,
      }),
    );
    const grants: Grant[] = [
      { permission: 'reports:view', scope: { type: 'locations', locationIds: [CENTRO] } },
      { permission: 'reports:view_own', scope: { type: 'locations', locationIds: [PLAYA] } },
    ];

    await expect(dashboardLocations(api, { ...baseMe(), permissions: grants })).resolves.toEqual({
      ok: true,
      locations: [{ id: CENTRO, name: 'Centro' }],
    });
  });

  it('reports the server as unreachable', async () => {
    const { fake, api } = setup();
    fake.on('GET /locations', new TypeError('Network request failed'));
    const grants: Grant[] = [{ permission: 'reports:view', scope: { type: 'tenant' } }];

    await expect(dashboardLocations(api, { ...baseMe(), permissions: grants })).resolves.toEqual({ ok: false });
  });
});

describe('resolveRange', () => {
  it('sends no dates for "hoy" (the server decides the day) and the typed dates for a range', () => {
    expect(resolveRange({ period: 'hoy', order: 'revenue' }, '2026-11-22')).toBeUndefined();
    expect(resolveRange({ period: 'rango', from: '2026-11-01', to: '2026-11-10', order: 'revenue' })).toEqual({ from: '2026-11-01', to: '2026-11-10' });
  });

  it('ends the 7- and 30-day presets on the given day, both ends inclusive', () => {
    expect(resolveRange({ period: '7d', order: 'revenue' }, '2026-11-22')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(resolveRange({ period: '30d', order: 'revenue' }, '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
  });
});

describe('loadDashboard', () => {
  it('resolves the preset on the tenant day from inventory-health and loads every card for every location', async () => {
    const { fake, api, queryOf } = setup();
    replyAll(fake);

    const data = await loadDashboard(api, ALL_7D);

    const range = { from: '2026-11-16', to: '2026-11-22' };
    expect(queryOf('/reports/inventory-health')).toEqual({});
    expect(queryOf('/reports/summary')).toEqual(range);
    expect(queryOf('/reports/daily-series')).toEqual(range);
    expect(queryOf('/reports/by-location')).toEqual(range);
    expect(queryOf('/reports/top-products')).toEqual({ ...range, by: 'quantity', limit: '10' });
    expect(data.summary).toEqual({ ok: true, data: summary() });
    expect(data.series).toEqual({ ok: true, data: series() });
    expect(data.top).toEqual({ ok: true, data: top() });
    expect(data.byLocation).toEqual({ ok: true, data: byLocation() });
    expect(data.health).toEqual({ ok: true, data: health() });
    expect(data.range).toEqual({ ok: true, data: range });
  });

  it('filters by the chosen location and skips the comparison between locations', async () => {
    const { fake, api, queryOf } = setup();
    replyAll(fake);

    const data = await loadDashboard(api, { period: 'hoy', locationId: CENTRO, order: 'revenue' });

    expect(queryOf('/reports/summary')).toEqual({ locationId: CENTRO });
    expect(queryOf('/reports/inventory-health')).toEqual({ locationId: CENTRO });
    expect(queryOf('/reports/top-products')).toEqual({ locationId: CENTRO, by: 'revenue', limit: '10' });
    expect(fake.callsTo('GET /reports/by-location')).toHaveLength(0);
    expect(data.byLocation).toBeNull();
  });

  it('keeps each card independent: one failing card shows its own Spanish message', async () => {
    const { fake, api } = setup();
    replyAll(fake);
    fake.on('GET /reports/summary', json(429, { message: 'Too Many Requests' }));
    fake.on('GET /reports/daily-series', new TypeError('Network request failed'));
    fake.on('GET /reports/by-location', json(403, { message: 'Forbidden' }));

    const data = await loadDashboard(api, { period: 'hoy', order: 'revenue' });

    expect(data.summary).toEqual({ ok: false, message: 'Demasiadas consultas en poco tiempo. Espera un minuto y vuelve a cargar el tablero.' });
    expect(data.series).toEqual({ ok: false, message: 'Sin conexión con el servidor. Desliza hacia abajo para reintentar.' });
    expect(data.byLocation).toEqual({ ok: false, message: 'No tienes permiso para ver los reportes de este punto de venta.' });
    expect(data.top).toEqual({ ok: true, data: top() });
    expect(data.health.ok).toBe(true);
  });

  it('fails the dated cards when the tenant day cannot be read, and says why a range is invalid', async () => {
    const { fake, api } = setup();
    replyAll(fake);
    fake.on('GET /reports/inventory-health', new TypeError('Network request failed'));

    const data = await loadDashboard(api, ALL_7D);

    const offline = { ok: false, message: 'Sin conexión con el servidor. Desliza hacia abajo para reintentar.' };
    expect(data.summary).toEqual(offline);
    expect(data.top).toEqual(offline);
    expect(fake.callsTo('GET /reports/summary')).toHaveLength(0);

    fake.on('GET /reports/inventory-health', json(200, health()));
    fake.on('GET /reports/summary', json(400, { message: 'Bad Request' }));
    const invalid = await loadDashboard(api, { period: 'rango', from: '2026-11-10', to: '2026-11-01', order: 'revenue' });
    expect(invalid.summary).toEqual({
      ok: false,
      message: 'El período no es válido: la fecha inicial no puede ser posterior a la final y el rango admite hasta 366 días.',
    });
  });
});

describe('loadTopProducts', () => {
  it('reloads only the ranking, with the new order and the range already resolved', async () => {
    const { fake, api, queryOf } = setup();
    replyAll(fake);

    const result = await loadTopProducts(api, { period: '7d', order: 'profit' }, { ok: true, data: { from: '2026-11-16', to: '2026-11-22' } });

    expect(result).toEqual({ ok: true, data: top() });
    expect(fake.calls.map((c) => c.path)).toEqual(['/reports/top-products']);
    expect(queryOf('/reports/top-products')).toEqual({ from: '2026-11-16', to: '2026-11-22', by: 'profit', limit: '10' });
  });
});

describe('view', () => {
  const data: DashboardData = {
    range: { ok: true, data: undefined },
    summary: { ok: true, data: summary() },
    series: { ok: true, data: series() },
    top: { ok: true, data: top() },
    byLocation: { ok: true, data: byLocation() },
    health: { ok: true, data: health() },
  };

  it('offers the currencies of the summary, else of any other card', () => {
    expect(currenciesOf(data)).toEqual(['CUP', 'USD']);
    expect(currenciesOf({ ...data, summary: { ok: true, data: summary([]) } })).toEqual(['CUP', 'USD']);
  });

  it('describes the period and the update time in the tenant zone', () => {
    expect(dashboardHeader(summary())).toBe('Del 16/11/2026 al 22/11/2026 · actualizado 14:05');
    expect(dashboardHeader({ ...summary(), from: '2026-11-22', to: '2026-11-22' })).toBe('Día 22/11/2026 · actualizado 14:05');
  });

  it('builds the five KPI tiles of a currency, with a dash for what the role cannot see', () => {
    expect(summaryTiles(totals('CUP'))).toEqual([
      { label: 'Ventas totales', value: money(200_000, 'CUP'), detail: `Efectivo ${money(150_000, 'CUP')} · Transferencia ${money(50_000, 'CUP')}` },
      { label: 'Utilidad bruta', value: money(60_000, 'CUP'), detail: `Margen ${(30).toLocaleString('es-CU')} %` },
      { label: 'Tickets', value: '12', detail: `Ticket promedio ${money(16_667, 'CUP')}` },
      { label: 'Pérdidas', value: money(3_000, 'CUP'), detail: `Merma ${money(1_000, 'CUP')} · Retiros ${money(2_000, 'CUP')}` },
      { label: 'Entradas valoradas', value: money(90_000, 'CUP'), detail: null },
    ]);
    const hidden = summaryTiles(totals('CUP', { profit: null, margin: null, shrinkageLoss: null, ownerWithdrawals: null, valuedEntries: null }));
    expect(hidden[1]).toEqual({ label: 'Utilidad bruta', value: '—', detail: 'Margen —' });
    expect(hidden[3].value).toBe('—');
    expect(hidden[4].value).toBe('—');
  });

  it('scales the daily columns to the best day and never draws a negative profit', () => {
    expect(seriesBars(series(), 'CUP')).toEqual([
      { date: '2026-11-21', label: '21/11', sales: money(100_000, 'CUP'), profit: money(-5_000, 'CUP'), salesRatio: 0.5, profitRatio: 0 },
      { date: '2026-11-22', label: '22/11', sales: money(200_000, 'CUP'), profit: money(50_000, 'CUP'), salesRatio: 1, profitRatio: 0.25 },
    ]);
    expect(seriesBars(series(), 'USD')).toEqual([]);
  });

  it('ranks the products of one currency by the chosen measure', () => {
    expect(topBars(top(), 'CUP', 'quantity')).toEqual([
      { key: ARROZ, label: 'Arroz', value: `${quantity(12.5)} kg`, ratio: 0.5, detail: `Ventas ${money(50_000, 'CUP')} · Utilidad ${money(-1_000, 'CUP')}` },
      { key: YOGUR, label: 'Yogur', value: `${quantity(25)} u`, ratio: 1, detail: `Ventas ${money(30_000, 'CUP')} · Utilidad ${money(9_000, 'CUP')}` },
    ]);
    expect(topBars(top(), 'CUP', 'profit').map((b) => [b.value, b.ratio])).toEqual([
      [money(-1_000, 'CUP'), 0],
      [money(9_000, 'CUP'), 1],
    ]);
    expect(topBars(top(), 'USD', 'revenue')).toHaveLength(1);
  });

  it('compares the locations in one currency, a location without sales in it at zero', () => {
    expect(locationBars(byLocation(), 'CUP')).toEqual([
      { key: CENTRO, label: 'Centro', value: money(300_000, 'CUP'), ratio: 1, detail: `Utilidad ${money(60_000, 'CUP')} · Margen ${(30).toLocaleString('es-CU')} % · 12 tickets` },
      { key: PLAYA, label: 'Playa', value: money(0, 'CUP'), ratio: 0, detail: 'Sin ventas' },
    ]);
  });

  it('lists low stock, stagnant and near expiration with the location names and the inventory value', () => {
    const names = new Map([
      [CENTRO, 'Centro'],
      [PLAYA, 'Playa'],
    ]);
    expect(healthView(health(), names)).toEqual({
      inventoryValue: [money(1_000_000, 'CUP'), money(25_000, 'USD')],
      lists: [
        { title: 'Bajo stock', count: 1, more: false, items: [{ key: `${CENTRO}:${ARROZ}`, name: 'Arroz', detail: `${quantity(2.5)} kg · mínimo ${quantity(5)} · Centro` }] },
        {
          title: 'Estancados',
          count: 2,
          more: false,
          items: [
            { key: `${PLAYA}:${ARROZ}`, name: 'Arroz', detail: `${quantity(40)} kg · última venta 01/10/2026 · Playa` },
            { key: `${PLAYA}:${YOGUR}`, name: 'Yogur', detail: `${quantity(3)} u · nunca vendido · Playa` },
          ],
        },
        { title: 'Por vencer', count: 4, more: true, items: [{ key: `${CENTRO}:${YOGUR}`, name: 'Yogur', detail: `${quantity(4)} u · vence el 25/11/2026 · Centro` }] },
      ],
    });
  });
});
