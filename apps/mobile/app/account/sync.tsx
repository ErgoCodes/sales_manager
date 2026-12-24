import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import type { StoredOperation } from '@monaco/sync';

import { AccountGate } from '@/components/account/account-gate';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { listProducts } from '@/db/products';
import { useAppColors } from '@/hooks/use-app-colors';
import { safeWrite } from '@/lib/safe-write';
import { attentionReason, describeOperation, syncBadge, syncRuntime, type SyncStatus } from '@/lib/sync';
import { useSyncStatus } from '@/lib/sync/react';

type Linked = Extract<SyncStatus, { linked: true }>;

const dateTime = (iso: string) => format(parseISO(iso), "d 'de' MMMM, HH:mm", { locale: es });

function PendingDecision({ operation, productName }: { operation: StoredOperation; productName: (id: string) => string }) {
  const c = useAppColors();
  const { op } = operation;
  const { title, detail } = describeOperation(operation, productName);
  const foreign = operation.status !== 'rejected';

  function confirmDiscard() {
    Alert.alert('Descartar cambio', 'El teléfono vuelve a mostrar lo que tiene el servidor. Si nunca se registró allí, la operación queda anulada.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: () => void safeWrite(() => syncRuntime.discard(op.id), 'No se pudo descartar') },
    ]);
  }

  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text variant="heading" style={{ flexShrink: 1 }}>
          {title}
        </Text>
        <Badge label={foreign ? 'De otra persona' : 'Rechazada'} tone={foreign ? 'warning' : 'danger'} />
      </View>
      <Text variant="body">{detail}</Text>
      <Text variant="caption" style={{ color: foreign ? c.warningDark : c.danger }}>
        {attentionReason(operation)}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {foreign ? (
          <Button size="sm" label="Enviar a mi nombre" onPress={() => void syncRuntime.adopt(op.id)} />
        ) : (
          <>
            <Button size="sm" variant="soft" label="Reintentar" onPress={() => void syncRuntime.retry(op.id)} />
            <Button size="sm" variant="ghost" label="Descartar" onPress={confirmDiscard} />
          </>
        )}
      </View>
    </Card>
  );
}

function SyncDetails({ status }: { status: Linked }) {
  const c = useAppColors();
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const badge = syncBadge(status);
  const operations = syncRuntime.attention();
  const leaseExpired = status.leaseExpiresAt !== null && Date.parse(status.leaseExpiresAt) < Date.parse(new Date().toISOString());

  useEffect(() => {
    void listProducts({ includeArchived: true }).then((rows) => setNames(new Map(rows.map(({ id, name }) => [id, name]))));
  }, []);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Card style={{ gap: 10 }}>
        <Text variant="overline">{status.tenantName}</Text>
        <Text variant="heading">{status.locationName}</Text>
        {badge ? <Badge label={badge.label} tone={badge.tone} size="md" dot /> : null}
        <Text variant="caption">Última sincronización: {dateTime(status.lastSyncAt)}</Text>
        {status.leaseExpiresAt ? (
          <Text variant="caption" style={leaseExpired ? { color: c.danger } : undefined}>
            {leaseExpired
              ? 'El permiso para vender sin conexión venció. Conéctate para que el servidor acepte las próximas ventas.'
              : `Puedes vender sin conexión hasta el ${dateTime(status.leaseExpiresAt)}.`}
          </Text>
        ) : null}
        <Button label="Sincronizar ahora" loading={status.syncing} onPress={() => void syncRuntime.sync(true)} />
      </Card>

      {status.otherTenant ? (
        <Card variant="outline">
          <Text variant="caption">Iniciaste sesión en otro negocio. Esta caja solo sincroniza con {status.tenantName}.</Text>
        </Card>
      ) : null}

      {operations.length > 0 ? <Text variant="heading">Por revisar</Text> : null}
      {operations.map((operation) => (
        <PendingDecision key={operation.op.id} operation={operation} productName={(id) => names.get(id) ?? 'Producto'} />
      ))}

      <Card variant="flat">
        <Text variant="caption">
          El stock, los precios y los costos son los del servidor. La ganancia de la web usa el costo promedio del punto de venta, así que puede diferir de la de este teléfono.
        </Text>
      </Card>
    </ScrollView>
  );
}

export default function SyncScreen() {
  const status = useSyncStatus();
  return <AccountGate route="/account/sync">{status.linked ? <SyncDetails status={status} /> : null}</AccountGate>;
}
