import { Tabs, router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HapticTab } from '@/components/haptic-tab';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { SyncBadge } from '@/components/sync/sync-badge';
import { useAppColors } from '@/hooks/use-app-colors';
import { useSyncStatus } from '@/lib/sync/react';
import { CONFIG_KEYS, getConfig } from '@/db/config';

interface HeaderIconButtonProps {
  name: Parameters<typeof IconSymbol>[0]['name'];
  onPress: () => void;
  accessibilityLabel: string;
}

function HeaderIconButton({ name, onPress, accessibilityLabel }: HeaderIconButtonProps) {
  const c = useAppColors();
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={10}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      className="w-[38px] h-[38px] rounded-xl items-center justify-center bg-surface-muted active:bg-border"
    >
      <IconSymbol name={name} size={20} color={c.tint} />
    </Pressable>
  );
}

export default function TabLayout() {
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  const { linked } = useSyncStatus();
  const [businessName, setBusinessName] = useState<string | null>(null);

  useEffect(() => {
    getConfig(CONFIG_KEYS.businessName).then(setBusinessName);
  }, []);

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: c.tint,
        tabBarInactiveTintColor: c.tabIconDefault,
        headerShown: false,
        tabBarButton: HapticTab,
        headerStyle: { backgroundColor: c.surface },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '700', fontSize: 18, color: c.text },
        headerTitleAlign: 'left',
        headerRight: () => (
          <View className="mr-4">
            <SyncBadge />
          </View>
        ),
        tabBarStyle: {
          borderTopColor: c.border,
          backgroundColor: c.surface,
          paddingTop: 6,
          height: 64 + insets.bottom,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Inicio',
          headerShown: true,
          headerTitle: businessName || 'Inicio',
          // A long business name is cut before it reaches the sync badge.
          headerTitleContainerStyle: { maxWidth: linked ? '45%' : '75%' },
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="house.fill" color={color} />,
          headerRight: () => (
            <View className="flex-row items-center gap-2 mr-4">
              <SyncBadge />
              <HeaderIconButton
                name="gearshape.fill"
                onPress={() => router.push('/configuration')}
                accessibilityLabel="Configuración"
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="inventory"
        options={{
          title: 'Inventario',
          headerShown: true,
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="shippingbox.fill" color={color} />,
          headerRight: () => (
            <View className="flex-row items-center gap-2 mr-4">
              <SyncBadge />
              <HeaderIconButton
                name="square.grid.2x2"
                onPress={() => router.push('/catalog')}
                accessibilityLabel="Catálogo"
              />
              <HeaderIconButton
                name="clock.arrow.circlepath"
                onPress={() => router.push('/inventory/history')}
                accessibilityLabel="Historial de entradas"
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="sales"
        options={{
          title: 'Ventas',
          headerShown: true,
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="cart.fill" color={color} />,
          headerRight: () => (
            <View className="flex-row items-center gap-2 mr-4">
              <SyncBadge />
              <HeaderIconButton
                name="clock.arrow.circlepath"
                onPress={() => router.push('/sales/history')}
                accessibilityLabel="Historial de ventas"
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="expenses"
        options={{
          title: 'Gastos',
          headerShown: true,
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="dollarsign.circle.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: 'Reportes',
          headerShown: true,
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="chart.bar.fill" color={color} />,
        }}
      />
    </Tabs>
  );
}
