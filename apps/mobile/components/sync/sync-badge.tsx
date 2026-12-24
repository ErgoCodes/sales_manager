import { router } from 'expo-router';
import { Pressable } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { syncBadge } from '@/lib/sync';
import { useSyncStatus } from '@/lib/sync/react';

/** State of the sync in the header of every tab. Nothing in a register that is not linked. */
export function SyncBadge() {
  const status = useSyncStatus();
  const badge = syncBadge(status);
  if (!badge) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Sincronización: ${badge.label}`}
      hitSlop={10}
      onPress={() => router.push('/account/sync')}
      style={{ minHeight: 38, justifyContent: 'center' }}
    >
      <Badge label={syncBadge(status, undefined, true)?.label ?? badge.label} tone={badge.tone} size="md" dot />
    </Pressable>
  );
}
