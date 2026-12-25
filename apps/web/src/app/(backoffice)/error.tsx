'use client';

import { CloudOff } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

/** Unexpected failure of one page: the navigation stays, and the digest matches the server log without leaking the cause. */
export default function BackofficeError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && 'digest' in error ? String(error.digest) : null;
  return (
    <div role="alert">
      <EmptyState
        icon={CloudOff}
        title="No se pudo mostrar esta página"
        description={digest ? `Inténtalo de nuevo. Si sigue fallando, comunica este código: ${digest}.` : 'Inténtalo de nuevo en unos segundos.'}
        action={
          <Button type="button" onClick={() => retry()}>
            Reintentar
          </Button>
        }
      />
    </div>
  );
}
