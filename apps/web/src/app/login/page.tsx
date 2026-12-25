import type { Metadata } from 'next';
import { AuthShell } from '@/components/layout/auth-shell';
import { demoAccounts } from '@/lib/demo';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Iniciar sesión' };

// Rendered per request (the root layout awaits connection()), so DEMO_MODE is read at runtime, not at build.
export default function LoginPage() {
  return (
    <AuthShell title="Iniciar sesión" subtitle="Back-office de Sales Manager">
      <LoginForm demoAccounts={demoAccounts()} />
    </AuthShell>
  );
}
