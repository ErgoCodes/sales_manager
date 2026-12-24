'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import type { FormState } from '../login/actions';
import { changePasswordAction } from './actions';

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(changePasswordAction, {});
  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="currentPassword">Contraseña actual</Label>
        <PasswordInput id="currentPassword" name="currentPassword" autoComplete="current-password" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="newPassword">Nueva contraseña</Label>
        <PasswordInput id="newPassword" name="newPassword" autoComplete="new-password" minLength={12} required aria-describedby="newPassword-hint" />
        <p id="newPassword-hint" className="text-xs text-muted-foreground">
          Mínimo 12 caracteres.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirmPassword">Confirma la nueva contraseña</Label>
        <PasswordInput id="confirmPassword" name="confirmPassword" autoComplete="new-password" required />
      </div>
      {state.error ? (
        <InlineAlert variant="error">
          {state.error}
        </InlineAlert>
      ) : null}
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Guardando…' : 'Cambiar contraseña'}
      </Button>
    </form>
  );
}
