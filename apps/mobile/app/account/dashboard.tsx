import type { ReactNode } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';

import { AccountGate } from '@/components/account/account-gate';
import { DailyColumns, HorizontalBars } from '@/components/dashboard/charts';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { DatePicker } from '@/components/ui/date-picker';
import { Text } from '@/components/ui/text';
import { useAppColors } from '@/hooks/use-app-colors';
import { useDashboard } from '@/hooks/use-dashboard';
import {
  currenciesOf,
  dashboardHeader,
  healthView,
  locationBars,
  ORDER_LABELS,
  ORDERS,
  PERIOD_LABELS,
  PERIODS,
  seriesBars,
  summaryTiles,
  topBars,
  type CardResult,
} from '@/lib/reports/dashboard';
import type { Me } from '@/lib/session';
import { useSession } from '@/lib/session/react';

function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {children}
    </ScrollView>
  );
}

function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card style={{ gap: 12 }}>
      <Text variant="overline">{title}</Text>
      {actions}
      {children}
    </Card>
  );
}

function Empty({ message = 'Sin datos en este período.' }: { message?: string }) {
  return <Text variant="caption">{message}</Text>;
}

/** The card's body when its request succeeded, else its error message. */
function Loaded<T>({ result, children }: { result: CardResult<T>; children: (data: T) => ReactNode }) {
  const c = useAppColors();
  if (!result.ok) {
    return (
      <Text variant="caption" style={{ color: c.dangerDark }}>
        {result.message}
      </Text>
    );
  }
  return <>{children(result.data)}</>;
}

function Dashboard({ me }: { me: Me }) {
  const c = useAppColors();
  const board = useDashboard(me);
  const { locations, filters, data } = board;

  if (locations.status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background }}>
        <ActivityIndicator />
      </View>
    );
  }

  const available = locations.status === 'ready' ? locations.locations : [];
  const currencies = data ? currenciesOf(data) : [];
  const currency = board.currency && currencies.includes(board.currency) ? board.currency : currencies[0];
  const names = new Map(available.map((l) => [l.id, l.name]));

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.background }}
      contentContainerStyle={{ padding: 16, gap: 16 }}
      refreshControl={<RefreshControl refreshing={board.refreshing} onRefresh={board.refresh} />}
    >
      {locations.status === 'offline' ? (
        <Card style={{ gap: 12 }}>
          <Text variant="caption">No se pudo conectar con el servidor.</Text>
          <Button label="Reintentar" variant="soft" onPress={board.refresh} />
        </Card>
      ) : available.length === 0 ? (
        <Card>
          <Text variant="caption">No tienes permiso para ver el tablero en ningún punto de venta.</Text>
        </Card>
      ) : (
        <>
          {available.length > 1 ? (
            <ChipRow>
              <Chip label="Todos mis puntos" active={!filters.locationId} onPress={() => board.setLocation(undefined)} />
              {available.map((l) => (
                <Chip key={l.id} label={l.name} active={filters.locationId === l.id} onPress={() => board.setLocation(l.id)} />
              ))}
            </ChipRow>
          ) : (
            <Text variant="heading">{available[0].name}</Text>
          )}

          <ChipRow>
            {PERIODS.map((period) => (
              <Chip key={period} label={PERIOD_LABELS[period]} active={filters.period === period} onPress={() => board.setPeriod(period)} />
            ))}
          </ChipRow>

          {filters.period === 'rango' ? (
            <View style={{ gap: 8 }}>
              <DatePicker label="Desde" value={filters.from} maxDate={filters.to} onChange={(from) => board.setRange({ from: from || undefined })} />
              <DatePicker label="Hasta" value={filters.to} onChange={(to) => board.setRange({ to: to || undefined })} />
              {!filters.from || !filters.to ? <Text variant="caption">Elige las dos fechas para ver el tablero.</Text> : null}
            </View>
          ) : null}

          {currencies.length > 1 ? (
            <ChipRow>
              {currencies.map((code) => (
                <Chip key={code} label={code} active={code === currency} onPress={() => board.setCurrency(code)} />
              ))}
            </ChipRow>
          ) : null}

          {board.loading && !board.refreshing ? <ActivityIndicator /> : null}

          {data ? (
            <View style={{ gap: 16, opacity: board.loading ? 0.5 : 1 }}>
              <Section title="Resumen">
                <Loaded result={data.summary}>
                  {(summary) => {
                    const totals = summary.currencies.find((t) => t.currency === currency);
                    return (
                      <>
                        <Text variant="caption">{dashboardHeader(summary)}</Text>
                        {totals ? (
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {summaryTiles(totals).map((tile) => (
                              <View key={tile.label} style={{ flexGrow: 1, flexBasis: '45%', backgroundColor: c.surfaceMuted, borderRadius: 12, padding: 12, gap: 2 }}>
                                <Text variant="caption">{tile.label}</Text>
                                <Text variant="heading" tabular>
                                  {tile.value}
                                </Text>
                                {tile.detail ? <Text variant="caption">{tile.detail}</Text> : null}
                              </View>
                            ))}
                          </View>
                        ) : (
                          <Empty />
                        )}
                      </>
                    );
                  }}
                </Loaded>
              </Section>

              <Section title="Ventas diarias">
                <Loaded result={data.series}>
                  {(series) => {
                    const days = currency ? seriesBars(series, currency) : [];
                    return days.some((d) => d.salesRatio > 0) ? <DailyColumns days={days} /> : <Empty />;
                  }}
                </Loaded>
              </Section>

              <Section
                title="Productos más vendidos"
                actions={
                  <ChipRow>
                    {ORDERS.map((order) => (
                      <Chip key={order} label={ORDER_LABELS[order]} active={filters.order === order} onPress={() => board.setOrder(order)} />
                    ))}
                  </ChipRow>
                }
              >
                {board.topLoading ? (
                  <ActivityIndicator />
                ) : (
                  <Loaded result={data.top}>
                    {(top) => {
                      const bars = currency ? topBars(top, currency, filters.order) : [];
                      return bars.length > 0 ? <HorizontalBars bars={bars} ranked /> : <Empty />;
                    }}
                  </Loaded>
                )}
              </Section>

              {available.length > 1 ? (
                <Section title="Comparativa por punto">
                  {data.byLocation ? (
                    <Loaded result={data.byLocation}>
                      {(byLocation) => {
                        const bars = currency ? locationBars(byLocation, currency) : [];
                        return bars.some((b) => b.ratio > 0) ? <HorizontalBars bars={bars} /> : <Empty />;
                      }}
                    </Loaded>
                  ) : (
                    <Empty message="Elige «Todos mis puntos» para comparar los puntos de venta." />
                  )}
                </Section>
              ) : null}

              <Section title="Salud del inventario">
                <Loaded result={data.health}>
                  {(health) => {
                    const view = healthView(health, names);
                    return (
                      <>
                        <View style={{ gap: 2 }}>
                          <Text variant="caption">Valor del inventario</Text>
                          {view.inventoryValue.length === 0 ? (
                            <Empty message="Sin stock valorado." />
                          ) : (
                            view.inventoryValue.map((value) => (
                              <Text key={value} variant="heading" tabular>
                                {value}
                              </Text>
                            ))
                          )}
                        </View>
                        {view.lists.map((list) => (
                          <View key={list.title} style={{ gap: 6 }}>
                            <Text variant="label">{`${list.title} · ${list.count}`}</Text>
                            {list.items.length === 0 ? <Empty message="Sin productos." /> : null}
                            {list.items.map((item) => (
                              <View key={item.key} style={{ gap: 2 }}>
                                <Text variant="body">{item.name}</Text>
                                <Text variant="caption">{item.detail}</Text>
                              </View>
                            ))}
                            {list.more ? <Text variant="caption">{`Se muestran los primeros ${list.items.length}.`}</Text> : null}
                          </View>
                        ))}
                      </>
                    );
                  }}
                </Loaded>
              </Section>
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

function DashboardContent() {
  const state = useSession();
  if (state.status !== 'signedIn') return null;
  return <Dashboard me={state.me} />;
}

export default function DashboardScreen() {
  return (
    <AccountGate route="/account/dashboard">
      <DashboardContent />
    </AccountGate>
  );
}
