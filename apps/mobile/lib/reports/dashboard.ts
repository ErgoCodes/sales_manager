import type { components } from '@/lib/api/schema';

import { clockTime, loadTodayLocations, localDay, money, quantity, type ReportsApi } from './today';

type Me = components['schemas']['MeResponse_Output'];
type Summary = components['schemas']['ReportSummary_Output'];
type Totals = Summary['currencies'][number];
type Health = components['schemas']['InventoryHealth_Output'];
type Series = components['schemas']['DailySeries_Output'];
type Top = components['schemas']['TopProducts_Output'];
type ByLocation = components['schemas']['SummaryByLocation_Output'];

export type Currency = Totals['currency'];
export type TopOrder = Top['by'];

/**
 * The owner's dashboard, the mobile counterpart of the web `/tablero` (same endpoints, periods and
 * cards). The period rules mirror `apps/web/src/lib/reports/filters.ts`: the presets stay within 30
 * days (ADR 0007) and end on the tenant's local day.
 */
export const PERIODS = ['hoy', '7d', '30d', 'rango'] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABELS: Record<Period, string> = { hoy: 'Hoy', '7d': '7 días', '30d': '30 días', rango: 'Rango' };
const PRESET_DAYS = { '7d': 7, '30d': 30 } as const;

export const ORDERS = ['revenue', 'quantity', 'profit'] as const satisfies readonly TopOrder[];
export const ORDER_LABELS: Record<TopOrder, string> = { revenue: 'Ventas', quantity: 'Cantidad', profit: 'Utilidad' };

/** Ranking size per currency (the API ranks and limits within each currency). */
export const TOP_LIMIT = 10;

export interface DashboardFilters {
  period: Period;
  /** Only with `period: 'rango'` (`YYYY-MM-DD`). */
  from?: string;
  to?: string;
  /** Absent: every location the user may report on. */
  locationId?: string;
  order: TopOrder;
}

export type Range = { from: string; to: string } | undefined;
export type CardResult<T> = { ok: true; data: T } | { ok: false; message: string };

export interface DashboardData {
  /** The dates sent to the API; kept so a new ranking order reuses them. */
  range: CardResult<Range>;
  summary: CardResult<Summary>;
  series: CardResult<Series>;
  top: CardResult<Top>;
  /** `null` with one location chosen: there is nothing to compare. */
  byLocation: CardResult<ByLocation> | null;
  health: CardResult<Health>;
}

export interface DashboardLocation {
  id: string;
  name: string;
}

/** UI hint: the dashboard needs `reports:view` somewhere (`reports:view_own` alone is "Hoy"). */
export function canViewDashboard(me: Me): boolean {
  return me.permissions.some((g) => g.permission === 'reports:view');
}

/** The locations the filter offers: those where `/me` grants `reports:view` (the API re-checks every call). */
export async function dashboardLocations(api: ReportsApi, me: Me): Promise<{ ok: true; locations: DashboardLocation[] } | { ok: false }> {
  const result = await loadTodayLocations(api, me);
  if (!result.ok) return result;
  return { ok: true, locations: result.locations.filter((l) => l.canViewLocation).map(({ id, name }) => ({ id, name })) };
}

/** Calendar arithmetic on a `YYYY-MM-DD` day (UTC midnight, so no DST shift). */
function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** The local calendar day of `instant` in `timeZone` (`YYYY-MM-DD`). */
function dayIn(timeZone: string, instant: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
}

/**
 * The `from`/`to` sent to the API. `hoy` sends none (the API resolves today in the tenant zone);
 * the presets end on `today`, both ends inclusive; a range goes as typed and the API validates it.
 */
export function resolveRange(filters: DashboardFilters, today?: string): Range {
  if (filters.period === 'rango') return filters.from && filters.to ? { from: filters.from, to: filters.to } : undefined;
  if (filters.period === 'hoy' || !today) return undefined;
  return { from: addDays(today, -(PRESET_DAYS[filters.period] - 1)), to: today };
}

const OFFLINE = 'Sin conexión con el servidor. Desliza hacia abajo para reintentar.';

/** Spanish messages for the report errors the dashboard can meet (same as the web's). */
export function reportErrorMessage(status: number | null): string {
  if (status === null) return OFFLINE;
  if (status === 400) return 'El período no es válido: la fecha inicial no puede ser posterior a la final y el rango admite hasta 366 días.';
  if (status === 403) return 'No tienes permiso para ver los reportes de este punto de venta.';
  if (status === 404) return 'El punto de venta no existe o ya no está disponible.';
  // `/reports/*` is throttled per IP (30/min per endpoint).
  if (status === 429) return 'Demasiadas consultas en poco tiempo. Espera un minuto y vuelve a cargar el tablero.';
  return 'El servidor no pudo cargar este reporte. Desliza hacia abajo para reintentar.';
}

async function report<T>(request: () => Promise<{ data?: T; response: Response }>): Promise<CardResult<T>> {
  try {
    const { data, response } = await request();
    return data ? { ok: true, data } : { ok: false, message: reportErrorMessage(response.status) };
  } catch {
    return { ok: false, message: reportErrorMessage(null) };
  }
}

type Query = { from?: string; to?: string; locationId?: string };

function queryOf(filters: DashboardFilters, range: Range): Query {
  return { ...range, ...(filters.locationId ? { locationId: filters.locationId } : {}) };
}

/** The ranking alone, for a new order: the other cards do not depend on it (one request instead of five). */
export function loadTopProducts(api: ReportsApi, filters: DashboardFilters, range: CardResult<Range>): Promise<CardResult<Top>> {
  if (!range.ok) return Promise.resolve(range);
  const query = { ...queryOf(filters, range.data), by: filters.order, limit: TOP_LIMIT };
  return report(() => api.GET('/reports/top-products', { params: { query } }));
}

/**
 * The (at most) five report calls of one view. The presets end on the tenant's today, read from the
 * inventory-health response (`timeZone`, `asOf`): `/me` carries no time zone and the phone's may differ.
 * Each card keeps its own result, so one failing endpoint never hides the others. Nothing polls.
 */
export async function loadDashboard(api: ReportsApi, filters: DashboardFilters): Promise<DashboardData> {
  const health = await report(() =>
    api.GET('/reports/inventory-health', { params: { query: filters.locationId ? { locationId: filters.locationId } : {} } }),
  );
  const range: CardResult<Range> =
    filters.period === '7d' || filters.period === '30d'
      ? health.ok
        ? { ok: true, data: resolveRange(filters, dayIn(health.data.timeZone, health.data.asOf)) }
        : health
      : { ok: true, data: resolveRange(filters) };

  const ranged = <T>(call: (query: Query) => Promise<{ data?: T; response: Response }>): Promise<CardResult<T>> =>
    range.ok ? report(() => call(queryOf(filters, range.data))) : Promise.resolve(range);

  const [summary, series, top, byLocation] = await Promise.all([
    ranged((query) => api.GET('/reports/summary', { params: { query } })),
    ranged((query) => api.GET('/reports/daily-series', { params: { query } })),
    loadTopProducts(api, filters, range),
    filters.locationId ? Promise.resolve(null) : ranged((query) => api.GET('/reports/by-location', { params: { query } })),
  ]);
  return { range, summary, series, top, byLocation, health };
}

// ---------------------------------------------------------------------------------------------
// View: labels in Spanish, amounts already formatted (`money` and `quantity` are the "Hoy" ones).

const PERCENT_DIGITS = { maximumFractionDigits: 1 };
const DASH = '—';

function maybeMoney(minor: number | null, currency: Currency): string {
  return minor === null ? DASH : money(minor, currency);
}

/** Margin (a ratio) as a percentage; null (no sales, or a role that cannot see it) is a dash. */
function margin(value: number | null): string {
  return value === null ? DASH : `${(value * 100).toLocaleString('es-CU', PERCENT_DIGITS)} %`;
}

/** The currencies with data: the summary's, else any other card's (first one is the default). */
export function currenciesOf(data: DashboardData): Currency[] {
  const found = new Set<Currency>();
  if (data.summary.ok) data.summary.data.currencies.forEach((t) => found.add(t.currency));
  if (found.size === 0) {
    if (data.series.ok) data.series.data.series.forEach((s) => found.add(s.currency));
    if (data.top.ok) data.top.data.items.forEach((i) => found.add(i.currency));
    if (data.byLocation?.ok) data.byLocation.data.locations.forEach((l) => l.currencies.forEach((t) => found.add(t.currency)));
  }
  return [...found];
}

export function dashboardHeader(summary: Summary): string {
  const period = summary.from === summary.to ? `Día ${localDay(summary.from)}` : `Del ${localDay(summary.from)} al ${localDay(summary.to)}`;
  return `${period} · actualizado ${clockTime(summary.asOf, summary.timeZone)}`;
}

export interface Tile {
  label: string;
  value: string;
  detail: string | null;
}

/** The KPIs of one currency, as on the web. A null value is a dash, never a zero. */
export function summaryTiles(totals: Totals): Tile[] {
  const m = (minor: number | null) => maybeMoney(minor, totals.currency);
  const losses = totals.shrinkageLoss === null || totals.ownerWithdrawals === null ? null : totals.shrinkageLoss + totals.ownerWithdrawals;
  return [
    { label: 'Ventas totales', value: m(totals.totalSales), detail: `Efectivo ${m(totals.cashSales)} · Transferencia ${m(totals.transferSales)}` },
    { label: 'Utilidad bruta', value: m(totals.profit), detail: `Margen ${margin(totals.margin)}` },
    { label: 'Tickets', value: String(totals.tickets), detail: `Ticket promedio ${m(totals.averageTicket)}` },
    { label: 'Pérdidas', value: m(losses), detail: `Merma ${m(totals.shrinkageLoss)} · Retiros ${m(totals.ownerWithdrawals)}` },
    { label: 'Entradas valoradas', value: m(totals.valuedEntries), detail: null },
  ];
}

export interface DayBar {
  date: string;
  /** `DD/MM`. */
  label: string;
  sales: string;
  profit: string;
  /** 0..1 of the best day's sales. */
  salesRatio: number;
  /** 0..1 on the same scale; a loss is 0 (the column shows sales, its dark part the profit). */
  profitRatio: number;
}

export function seriesBars(series: Series, currency: Currency): DayBar[] {
  const points = series.series.find((s) => s.currency === currency)?.points ?? [];
  const max = Math.max(1, ...points.map((p) => p.totalSales));
  return points.map((p) => ({
    date: p.date,
    label: localDay(p.date).slice(0, 5),
    sales: money(p.totalSales, currency),
    profit: money(p.profit, currency),
    salesRatio: Math.max(0, p.totalSales) / max,
    profitRatio: Math.max(0, Math.min(p.profit, p.totalSales)) / max,
  }));
}

export interface Bar {
  key: string;
  label: string;
  value: string;
  /** 0..1 of the largest bar. */
  ratio: number;
  detail: string;
}

function scaled<T>(rows: T[], magnitude: (row: T) => number, build: (row: T) => Omit<Bar, 'ratio'>): Bar[] {
  const max = Math.max(1, ...rows.map((r) => Math.max(0, magnitude(r))));
  return rows.map((r) => ({ ...build(r), ratio: Math.max(0, magnitude(r)) / max }));
}

/** The ranking of one currency (the API ranks within each currency) by the chosen measure. */
export function topBars(top: Top, currency: Currency, order: TopOrder): Bar[] {
  const items = top.items.filter((i) => i.currency === currency);
  const measure = (item: (typeof items)[number]) => (order === 'quantity' ? item.quantity : order === 'profit' ? item.profit : item.totalSales);
  return scaled(items, measure, (item) => ({
    key: item.productId,
    label: item.name,
    value: order === 'quantity' ? `${quantity(item.quantity)} ${item.unitOfMeasure}` : money(measure(item), currency),
    detail:
      order === 'quantity'
        ? `Ventas ${money(item.totalSales, currency)} · Utilidad ${money(item.profit, currency)}`
        : `${quantity(item.quantity)} ${item.unitOfMeasure} · ${order === 'profit' ? `Ventas ${money(item.totalSales, currency)}` : `Utilidad ${money(item.profit, currency)}`}`,
  }));
}

/** Sales per location in one currency; a location without sales in it shows zero. */
export function locationBars(byLocation: ByLocation, currency: Currency): Bar[] {
  const rows = byLocation.locations.map((l) => ({ location: l, totals: l.currencies.find((t) => t.currency === currency) }));
  return scaled(
    rows,
    (r) => r.totals?.totalSales ?? 0,
    ({ location, totals }) => ({
      key: location.locationId,
      label: location.locationName,
      value: money(totals?.totalSales ?? 0, currency),
      detail: totals ? `Utilidad ${maybeMoney(totals.profit, currency)} · Margen ${margin(totals.margin)} · ${totals.tickets} tickets` : 'Sin ventas',
    }),
  );
}

export interface HealthList {
  title: string;
  count: number;
  /** The API returns the first items only; true when there are more than listed. */
  more: boolean;
  items: { key: string; name: string; detail: string }[];
}

export interface HealthView {
  inventoryValue: string[];
  lists: HealthList[];
}

interface HealthItem {
  productId: string;
  locationId: string;
  name: string;
  unitOfMeasure: string;
  quantity: number;
}

/** Inventory health at the moment: low stock, stagnant, near expiration, and the value per currency. */
export function healthView(health: Health, locationNames: ReadonlyMap<string, string>): HealthView {
  const list = <T extends HealthItem>(title: string, source: { count: number; items: T[] }, detail: (item: T) => string): HealthList => ({
    title,
    count: source.count,
    more: source.count > source.items.length,
    items: source.items.map((item) => ({
      key: `${item.locationId}:${item.productId}`,
      name: item.name,
      detail: [`${quantity(item.quantity)} ${item.unitOfMeasure}`, detail(item), locationNames.get(item.locationId)].filter(Boolean).join(' · '),
    })),
  });
  return {
    inventoryValue: health.inventoryValue.map((v) => money(v.amount, v.currency)),
    lists: [
      list('Bajo stock', health.lowStock, (item) => `mínimo ${quantity(item.threshold)}`),
      list('Estancados', health.stagnant, (item) => (item.lastSaleDate ? `última venta ${localDay(item.lastSaleDate)}` : 'nunca vendido')),
      list('Por vencer', health.nearExpiration, (item) => `vence el ${localDay(item.expirationDate)}`),
    ],
  };
}
