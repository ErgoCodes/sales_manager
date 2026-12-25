import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

const VARIANTS: Record<AlertVariant, { icon: LucideIcon; box: string; tint: string; bar: string }> = {
  info: { icon: Info, box: 'border-chart-1/30 bg-chart-1/5', tint: 'text-chart-1', bar: 'bg-chart-1' },
  success: { icon: CircleCheck, box: 'border-success/30 bg-success/5', tint: 'text-success', bar: 'bg-success' },
  warning: { icon: TriangleAlert, box: 'border-warning/40 bg-warning/5', tint: 'text-warning', bar: 'bg-warning' },
  error: { icon: CircleAlert, box: 'border-destructive/30 bg-destructive/5', tint: 'text-destructive', bar: 'bg-destructive' },
};

/**
 * Notice inside the page flow. Adapted from mc2ui "Inline Alert" as a server component: these notices come
 * from the server's answer, so there is nothing to dismiss. Errors interrupt (`alert`); the rest do not (`status`).
 */
export function InlineAlert({ variant = 'info', title, children, className }: { variant?: AlertVariant; title?: string; children?: React.ReactNode; className?: string }) {
  const v = VARIANTS[variant];
  return (
    <div className={cn('relative flex w-full gap-3 overflow-hidden rounded-2xl border p-3.5 pl-5 text-sm', v.box, className)}>
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-1', v.bar)} />
      <v.icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', v.tint)} />
      <div role={variant === 'error' ? 'alert' : 'status'} className="min-w-0 flex-1 space-y-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}
