import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui/text';
import { useAppColors } from '@/hooks/use-app-colors';
import type { Bar, DayBar } from '@/lib/reports/dashboard';

// Plain Views sized by a ratio: no chart library and no animation (functional data read many times a day).

const COLUMNS_HEIGHT = 140;

/**
 * Daily sales as columns, the dark part of each column being the profit. Tapping a column shows its
 * day; the last day is shown at first. Each column carries its values for screen readers.
 */
export function DailyColumns({ days }: { days: DayBar[] }) {
  const c = useAppColors();
  const [selected, setSelected] = useState<string | null>(null);
  const day = days.find((d) => d.date === selected) ?? days.at(-1);
  const first = days[0];
  const last = days.at(-1);

  return (
    <View style={{ gap: 8 }}>
      <View style={{ height: COLUMNS_HEIGHT, flexDirection: 'row', alignItems: 'flex-end', gap: days.length > 14 ? 2 : 6 }}>
        {days.map((d) => {
          const active = d.date === day?.date;
          return (
            <Pressable
              key={d.date}
              onPress={() => setSelected(d.date)}
              accessibilityRole="button"
              accessibilityLabel={`${d.label}: ventas ${d.sales}, utilidad ${d.profit}`}
              accessibilityState={{ selected: active }}
              style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}
            >
              <View
                style={{
                  height: `${Math.max(d.salesRatio * 100, d.salesRatio > 0 ? 2 : 0)}%`,
                  backgroundColor: active ? c.tint : c.tealSoft,
                  borderTopLeftRadius: 4,
                  borderTopRightRadius: 4,
                  justifyContent: 'flex-end',
                  overflow: 'hidden',
                }}
              >
                <View style={{ height: d.salesRatio > 0 ? `${(d.profitRatio / d.salesRatio) * 100}%` : 0, backgroundColor: c.cash, opacity: active ? 1 : 0.6 }} />
              </View>
            </Pressable>
          );
        })}
      </View>
      {first && last ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text variant="caption">{first.label}</Text>
          {last !== first ? <Text variant="caption">{last.label}</Text> : null}
        </View>
      ) : null}
      {day ? (
        <View style={{ backgroundColor: c.surfaceMuted, borderRadius: 12, padding: 12, gap: 2 }}>
          <Text variant="label">{day.label}</Text>
          <Text variant="body" tabular>{`Ventas ${day.sales}`}</Text>
          <Text variant="body" tabular>{`Utilidad ${day.profit}`}</Text>
        </View>
      ) : null}
      <Text variant="caption">Columnas: ventas · parte oscura: utilidad. Toca un día para ver sus valores.</Text>
    </View>
  );
}

/** One row per item: name and value, the bar below proportional to the largest one, then the detail. */
export function HorizontalBars({ bars, ranked = false }: { bars: Bar[]; ranked?: boolean }) {
  const c = useAppColors();
  return (
    <View style={{ gap: 12 }}>
      {bars.map((bar, i) => (
        <View key={bar.key} style={{ gap: 4 }} accessible accessibilityLabel={`${ranked ? `${i + 1}. ` : ''}${bar.label}: ${bar.value}. ${bar.detail}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <Text variant="body" numberOfLines={1} style={{ flexShrink: 1 }}>
              {ranked ? `${i + 1}. ${bar.label}` : bar.label}
            </Text>
            <Text variant="body" tabular>
              {bar.value}
            </Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.surfaceMuted, overflow: 'hidden' }}>
            <View style={{ width: `${bar.ratio * 100}%`, height: '100%', backgroundColor: c.tint }} />
          </View>
          <Text variant="caption">{bar.detail}</Text>
        </View>
      ))}
    </View>
  );
}
