import { InlineAlert } from '@/components/ui/inline-alert';
import type { HealthResult } from '@/lib/api/health';
import { cn } from '@/lib/utils';

const MESSAGES = {
  unreachable: 'El servidor no responde. Verifica que la API esté en ejecución e inténtalo de nuevo.',
  'bad-response': 'La API respondió con un error inesperado.',
  misconfigured: 'La configuración de la aplicación es inválida. Contacta al administrador.',
} as const;

export function HealthStatus({ result }: { result: HealthResult }) {
  if (!result.ok) {
    return (
      <InlineAlert variant="error" title="No se pudo consultar la API">
        {MESSAGES[result.reason]}
      </InlineAlert>
    );
  }

  const { status, db, version } = result.health;
  const healthy = status === 'ok' && db === 'up';
  return (
    <div role="status" className="flex max-w-md items-start gap-3 rounded-2xl border bg-card p-4 shadow-xs">
      <span aria-hidden className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', healthy ? 'bg-success' : 'bg-warning')} />
      <div className="space-y-0.5">
        <p className="font-medium">
          API: {status} · DB: {db}
        </p>
        <p className="text-sm text-muted-foreground">Versión {version}</p>
      </div>
    </div>
  );
}
