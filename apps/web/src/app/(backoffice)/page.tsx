import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { HealthStatus } from '@/components/health-status';
import { NAV_ICONS } from '@/components/layout/nav-icons';
import { fetchHealth } from '@/lib/api/health';
import { getMe } from '@/lib/api/me';
import { commandsFor } from '@/lib/navigation';

export const metadata: Metadata = { title: 'Inicio' };

// The status must be live, so it is NOT wrapped in `use cache`: the fetch runs at request time inside
// <Suspense>, and a slow or stopped API never delays the shortcuts.
async function Health() {
  await connection();
  return <HealthStatus result={await fetchHealth()} />;
}

export default async function HomePage() {
  const me = await getMe();
  const shortcuts = me.ok ? commandsFor(me.data.permissions).filter((command) => command.href !== '/') : [];
  return (
    <div className="space-y-10">
      <section className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{me.ok ? `Hola, ${me.data.user.displayName}` : 'Inicio'}</h1>
          <p className="text-sm text-muted-foreground">
            ¿Qué quieres hacer?<span className="hidden md:inline"> También puedes pulsar Ctrl + K desde cualquier pantalla.</span>
          </p>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shortcuts.map((shortcut) => {
            const Icon = NAV_ICONS[shortcut.href] ?? ArrowRight;
            return (
              <li key={shortcut.href}>
                <Link
                  href={shortcut.href}
                  className="group flex items-center gap-3 rounded-2xl border bg-card p-4 text-sm font-medium shadow-xs outline-none transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <span aria-hidden className="flex size-9 items-center justify-center rounded-xl border bg-background">
                    <Icon className="size-4" />
                  </span>
                  <span className="flex-1">{shortcut.label}</span>
                  <ArrowRight aria-hidden className="size-4 text-muted-foreground transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Estado del sistema</h2>
        <Suspense
          fallback={
            <p role="status" className="text-sm text-muted-foreground">
              Consultando la API…
            </p>
          }
        >
          <Health />
        </Suspense>
      </section>
    </div>
  );
}
