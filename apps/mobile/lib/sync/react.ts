import { addNetworkStateListener } from 'expo-network';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { finishRestore } from '@/lib/backup';
import { isSessionSupported, session } from '@/lib/session';

import { syncRuntime, type SyncStatus } from './index';

const TICK_MS = 60_000;

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncRuntime.subscribe, syncRuntime.getStatus);
}

/** Mounted once, after the migrations. Expo web has no session, so it has nothing to sync. */
export function useSyncLifecycle(): void {
  useEffect(() => {
    if (!isSessionSupported) return;
    finishRestore();
    syncRuntime.start();
    const tick = setInterval(() => void syncRuntime.tick(), TICK_MS);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void syncRuntime.sync(true);
    });
    const network = addNetworkStateListener(({ isInternetReachable }) => {
      if (!isInternetReachable) return;
      // The session may have started without a network: it signs in first, and that syncs.
      if (session.getState().status === 'unreachable') void session.restore();
      else void syncRuntime.sync(true);
    });
    return () => {
      clearInterval(tick);
      appState.remove();
      network.remove();
      syncRuntime.stop();
    };
  }, []);
}
