import type { Metadata } from 'next';
import { AuthShell } from '@/components/layout/auth-shell';
import { ChangePasswordForm } from './change-password-form';

export const metadata: Metadata = { title: 'Cambiar contraseña' };

export default function ChangePasswordPage() {
  return (
    <AuthShell title="Cambiar contraseña" subtitle="Debes elegir una contraseña nueva antes de continuar.">
      <ChangePasswordForm />
    </AuthShell>
  );
}
