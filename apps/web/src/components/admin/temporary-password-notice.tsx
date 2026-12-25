import { InlineAlert } from '@/components/ui/inline-alert';

const formatter = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

/** One-time display of a temporary password. Never stored client-side nor logged. */
export function TemporaryPasswordNotice({ email, password, expiresAt }: { email?: string; password: string; expiresAt: string }) {
  return (
    <InlineAlert variant="warning" title={`Contraseña temporal${email ? ` para ${email}` : ''}`}>
      <p>
        <code data-testid="temporary-password" className="select-all rounded border bg-background px-2 py-1 font-mono text-base">
          {password}
        </code>
      </p>
      <p>Se muestra una sola vez: cópiala ahora y entrégala por un canal seguro. Vence el {formatter.format(new Date(expiresAt))} (UTC).</p>
      <p>La persona deberá cambiarla al iniciar sesión.</p>
    </InlineAlert>
  );
}
