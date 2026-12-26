import { Boxes, ChartColumn, ShieldCheck, type LucideIcon } from 'lucide-react';
import { BrandMark } from './brand-mark';

const HIGHLIGHTS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: ChartColumn, title: 'Tablero', text: 'Ventas, utilidad y mermas por punto y por moneda.' },
  { icon: Boxes, title: 'Inventario', text: 'Cada entrada, salida y transferencia queda registrada.' },
  { icon: ShieldCheck, title: 'Permisos', text: 'Cada persona ve solo los puntos de venta que le tocan.' },
];

function Logo({ className }: { className: string }) {
  return (
    <span aria-hidden className={`flex items-center justify-center rounded-xl ${className}`}>
      <BrandMark className="size-6" />
    </span>
  );
}

/**
 * Two-column page for the screens without navigation. Adapted from mc2ui "Split Panel Sign In": the photo and
 * the quote are replaced by what the product does, so the page loads nothing from other origins (CSP `img-src`).
 */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <aside aria-label="Sales Manager" className="relative hidden overflow-hidden bg-sidebar text-white lg:block">
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_20%_10%,rgba(255,255,255,0.16),transparent_45%),radial-gradient(circle_at_90%_90%,rgba(255,255,255,0.1),transparent_40%)]" />
        <div aria-hidden className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:48px_48px]" />
        <div className="relative flex h-full flex-col justify-between gap-10 p-10 xl:p-14">
          <p className="flex items-center gap-3 text-lg font-semibold">
            <Logo className="size-9 bg-white/15" />
            Sales Manager
          </p>
          <div className="max-w-md space-y-8">
            <p className="text-3xl leading-tight font-semibold tracking-tight text-balance">Todos los puntos de venta, en un solo lugar.</p>
            <ul className="space-y-5">
              {HIGHLIGHTS.map(({ icon: Icon, title: name, text }) => (
                <li key={name} className="flex gap-3">
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-white/70" />
                  <span>
                    <span className="block text-sm font-semibold">{name}</span>
                    <span className="block text-sm text-white/70">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-sm text-white/60">Back-office</p>
        </div>
      </aside>
      <div className="flex items-center justify-center px-5 py-12 sm:px-8">
        <div className="w-full max-w-sm space-y-8">
          <div className="space-y-5">
            <Logo className="size-10 bg-primary text-primary-foreground lg:hidden" />
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
              <p className="text-sm text-muted-foreground">{subtitle}</p>
            </div>
          </div>
          {children}
        </div>
      </div>
    </main>
  );
}
