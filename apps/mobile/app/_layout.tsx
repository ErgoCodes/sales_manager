import '@/lib/crypto-polyfill';
import '../global.css';

import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { Button, Text, View } from 'react-native';
import 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Palette } from '@/constants/theme';
import { initDb } from '@/db/client';
import { exportBackup, protectBeforeMigration } from '@/lib/backup';
import { useSessionLifecycle } from '@/lib/session/react';
import { useSyncLifecycle } from '@/lib/sync/react';
import migrations from '../drizzle/migrations';

const db = initDb();

/** La copia previa a la migración, o el motivo por el que no se puede migrar. */
const backupError = (() => {
  try {
    protectBeforeMigration();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
})();

export const unstable_settings = {
  anchor: '(tabs)',
};

function StartupMessage({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}>
        {children}
      </View>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  if (backupError !== null) {
    return (
      <StartupMessage>
        <Text style={{ textAlign: 'center', color: Palette.light.danger }}>
          No pudimos guardar una copia de tus datos, así que no los actualizamos. Libera espacio en el
          teléfono y vuelve a abrir la aplicación. ({backupError})
        </Text>
        <Button title="Exportar respaldo" onPress={() => void exportBackup().catch(() => undefined)} />
      </StartupMessage>
    );
  }
  return <MigratedApp />;
}

function MigratedApp() {
  const { success, error } = useMigrations(db, migrations);
  useSessionLifecycle();

  if (error) {
    return (
      <StartupMessage>
        <Text style={{ textAlign: 'center', color: Palette.light.danger }}>
          Error al preparar la base de datos: {error.message}
        </Text>
      </StartupMessage>
    );
  }

  if (!success) {
    return (
      <StartupMessage>
        <Text style={{ textAlign: 'center' }}>Preparando la base de datos…</Text>
      </StartupMessage>
    );
  }

  return <ReadyApp />;
}

/** Everything here may read the database: it is migrated. */
function ReadyApp() {
  useSyncLifecycle();
  return (
    <SafeAreaProvider>
      <ThemeProvider value={DefaultTheme}>
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="configuration"
            options={{ presentation: 'modal', title: 'Configuración' }}
          />
          <Stack.Screen name="account" options={{ presentation: 'modal', headerShown: false }} />
        </Stack>
        <StatusBar style="auto" />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
