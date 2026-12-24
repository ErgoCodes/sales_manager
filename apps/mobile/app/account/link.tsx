import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import { AccountGate } from '@/components/account/account-gate';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Text } from '@/components/ui/text';
import { useAppColors } from '@/hooks/use-app-colors';
import { loadActiveLocations, type Location } from '@/lib/api/locations';
import { safeWrite } from '@/lib/safe-write';
import { session } from '@/lib/session';
import { LINK_ERRORS, type LinkPlan, syncRuntime } from '@/lib/sync';

const CURRENCIES = ['CUP', 'USD', 'MLC'] as const;

function planText(plan: LinkPlan): string {
  if (plan.type === 'upload') {
    return `Se subirán ${plan.products} productos con su stock actual. Las ventas anteriores quedan solo en este teléfono.`;
  }
  const joined = `La caja usará el catálogo del negocio (${plan.products} productos).`;
  return plan.archived === 0 ? joined : `${joined} ${plan.archived} productos de este teléfono que no están en él se archivarán; sus ventas no se borran.`;
}

function LinkForm() {
  const c = useAppColors();
  const [locations, setLocations] = useState<Location[] | null | 'loading'>('loading');
  const [location, setLocation] = useState<Location | null>(null);
  const [currency, setCurrency] = useState<string>('CUP');
  const [plan, setPlan] = useState<LinkPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void loadActiveLocations(session.api).then((loaded) => {
      if (active) setLocations(loaded);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  async function choose(next: Location) {
    setLocation(next);
    setPlan(null);
    setError(null);
    setBusy(true);
    const preview = await syncRuntime.previewLink(next.id);
    setBusy(false);
    if (!preview.ok) return setError(LINK_ERRORS[preview.reason]);
    setCurrency(preview.currency);
    setPlan(preview.plan);
  }

  async function confirm() {
    if (!location || !plan) return;
    setBusy(true);
    setError(null);
    const result = await safeWrite(() => syncRuntime.link(location.id, currency, plan), 'No se pudo vincular la caja');
    setBusy(false);
    if (!result.ok) return;
    if (result.value.ok) router.replace('/account/sync');
    else {
      setError(LINK_ERRORS[result.value.reason]);
      if (result.value.reason === 'notEmpty') setPlan(null);
    }
  }

  if (locations === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background }}>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Card style={{ gap: 6 }}>
        <Text variant="heading">Una caja vinculada sincroniza sola</Text>
        <Text variant="caption">
          Sigues vendiendo sin conexión y las ventas llegan a la web cuando vuelve la red. Los productos y los precios se administran en la web.
        </Text>
      </Card>

      {locations === null ? (
        <Card style={{ gap: 12 }}>
          <Text variant="caption">{LINK_ERRORS.offline}</Text>
          <Button
            label="Reintentar"
            variant="soft"
            onPress={() => {
              setLocations('loading');
              setAttempt((n) => n + 1);
            }}
          />
        </Card>
      ) : (
        <Card style={{ gap: 12 }}>
          <Text variant="label">Punto de venta</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {locations.map((item) => (
              <Chip key={item.id} label={item.name} active={item.id === location?.id} onPress={() => void choose(item)} />
            ))}
          </View>
        </Card>
      )}

      {plan ? (
        <Card style={{ gap: 12 }}>
          <Text variant="label">Moneda de esta caja</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {CURRENCIES.map((code) => (
              <Chip key={code} label={code} active={code === currency} onPress={() => setCurrency(code)} />
            ))}
          </View>
          <Text variant="caption">{planText(plan)} La moneda no se puede cambiar después. Haz un respaldo antes de continuar.</Text>
          <Button label="Vincular esta caja" onPress={() => void confirm()} loading={busy} />
        </Card>
      ) : busy ? (
        <ActivityIndicator />
      ) : null}

      {error ? (
        <View style={{ backgroundColor: c.dangerSoft, borderRadius: 12, padding: 12 }} accessibilityRole="alert">
          <Text variant="label" style={{ color: c.danger }}>
            {error}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

export default function LinkScreen() {
  return (
    <AccountGate route="/account/link">
      <LinkForm />
    </AccountGate>
  );
}
