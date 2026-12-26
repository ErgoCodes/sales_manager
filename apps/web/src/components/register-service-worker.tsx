'use client';

import { useEffect } from 'react';

/** Registers `public/sw.js` in production only: in development it would get in the way of hot reload. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    // Installing is optional: without the worker the app works the same, only the offline page is missing.
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => undefined);
  }, []);
  return null;
}
