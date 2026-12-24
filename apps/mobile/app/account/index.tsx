import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView } from 'react-native';

import { AccountGate } from '@/components/account/account-gate';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useAppColors } from '@/hooks/use-app-colors';
import { canViewDashboard } from '@/lib/reports/dashboard';
import { session } from '@/lib/session';
import { useSession } from '@/lib/session/react';
import { useSyncStatus } from '@/lib/sync/react';

function AccountDetails() {
  const c = useAppColors();
  const state = useSession();
  const sync = useSyncStatus();
  const [signingOut, setSigningOut] = useState(false);
  if (state.status !== 'signedIn') return null;
  const { user, tenant } = state.me;

  async function handleLogout() {
    setSigningOut(true);
    try {
      await session.logout();
    } finally {
      setSigningOut(false);
    }
  }

  /** The queue stays in the phone: nothing is lost, but someone has to send it. */
  function confirmLogout() {
    const waiting = sync.linked ? sync.pending + sync.attention : 0;
    if (waiting === 0) return void handleLogout();
    Alert.alert(
      'Hay operaciones sin sincronizar',
      `Quedan ${waiting} en este teléfono. Se enviarán cuando vuelvas a iniciar sesión.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Cerrar sesión', style: 'destructive', onPress: () => void handleLogout() },
      ],
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Card style={{ gap: 6 }}>
        <Text variant="overline">Usuario</Text>
        <Text variant="heading">{user.displayName}</Text>
        <Text variant="caption">{user.email}</Text>
      </Card>
      <Card style={{ gap: 6 }}>
        <Text variant="overline">Negocio</Text>
        <Text variant="heading">{tenant.name}</Text>
      </Card>
      {canViewDashboard(state.me) ? (
        <Button label="Tablero" icon="chart.bar.fill" onPress={() => router.push('/account/dashboard')} />
      ) : null}
      <Button label="Hoy" icon="chart.bar.fill" variant={canViewDashboard(state.me) ? 'soft' : undefined} onPress={() => router.push('/account/today')} />
      {sync.linked ? (
        <Button label="Sincronización" icon="arrow.left.arrow.right.circle.fill" variant="soft" onPress={() => router.push('/account/sync')} />
      ) : (
        <Button label="Vincular esta caja" icon="arrow.left.arrow.right.circle.fill" variant="soft" onPress={() => router.push('/account/link')} />
      )}
      <Button label="Cerrar sesión" variant="destructive" onPress={confirmLogout} loading={signingOut} />
    </ScrollView>
  );
}

export default function AccountScreen() {
  return (
    <AccountGate route="/account">
      <AccountDetails />
    </AccountGate>
  );
}
