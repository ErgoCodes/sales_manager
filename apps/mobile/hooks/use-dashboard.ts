import { useEffect, useRef, useState } from 'react';

import {
  dashboardLocations,
  loadDashboard,
  loadTopProducts,
  type Currency,
  type DashboardData,
  type DashboardFilters,
  type DashboardLocation,
  type TopOrder,
} from '@/lib/reports/dashboard';
import { session, type Me } from '@/lib/session';

export type DashboardLocationsState = { status: 'loading' } | { status: 'ready'; locations: DashboardLocation[] } | { status: 'offline' };

/** A range waits for both dates before asking the server. */
const isComplete = (filters: DashboardFilters) => filters.period !== 'rango' || Boolean(filters.from && filters.to);

/**
 * State of the owner's dashboard. Server data lives only in this screen's memory (never persisted).
 * A new ranking order reloads the ranking alone, and the currency is chosen on the phone: neither asks
 * the server for the other cards again (every `/reports/*` endpoint is throttled at 30/min).
 */
export function useDashboard(me: Me) {
  const [locations, setLocations] = useState<DashboardLocationsState>({ status: 'loading' });
  const [filters, setFilters] = useState<DashboardFilters>({ period: 'hoy', order: 'revenue' });
  const [currency, setCurrency] = useState<Currency | undefined>(undefined);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [topLoading, setTopLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reload, setReload] = useState(0);
  // Only the latest request may write its answer (a slow old one must not overwrite a newer view).
  const latest = useRef(0);

  useEffect(() => {
    let active = true;
    void dashboardLocations(session.api, me).then((result) => {
      if (active) setLocations(result.ok ? { status: 'ready', locations: result.locations } : { status: 'offline' });
    });
    return () => {
      active = false;
    };
  }, [me, reload]);

  const canLoad = locations.status === 'ready' && locations.locations.length > 0 && isComplete(filters);

  useEffect(() => {
    if (!canLoad) {
      setRefreshing(false);
      return;
    }
    const request = ++latest.current;
    setLoading(true);
    void loadDashboard(session.api, filters)
      .then((next) => {
        if (request === latest.current) setData(next);
      })
      .finally(() => {
        if (request === latest.current) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    // The order is left out on purpose: `setOrder` reloads the ranking alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoad, filters.period, filters.from, filters.to, filters.locationId, reload]);

  function patch(next: Partial<DashboardFilters>) {
    setFilters((current) => ({ ...current, ...next }));
  }

  return {
    locations,
    filters,
    data,
    loading,
    topLoading,
    refreshing,
    currency,
    setCurrency,
    setLocation: (locationId: string | undefined) => patch({ locationId }),
    setPeriod: (period: DashboardFilters['period']) => patch({ period }),
    setRange: (range: { from?: string; to?: string }) => patch({ period: 'rango', ...range }),
    setOrder: (order: TopOrder) => {
      const next = { ...filters, order };
      setFilters(next);
      if (!data || loading) return;
      const request = ++latest.current;
      setTopLoading(true);
      void loadTopProducts(session.api, next, data.range)
        .then((top) => {
          if (request === latest.current) setData((current) => (current ? { ...current, top } : current));
        })
        .finally(() => {
          if (request === latest.current) setTopLoading(false);
        });
    },
    refresh: () => {
      setRefreshing(true);
      setReload((n) => n + 1);
    },
  };
}
