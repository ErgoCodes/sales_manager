import { cn } from '@/lib/utils';

export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info';

const TONES: Record<StatusTone, { dot: string; chip: string }> = {
  success: { dot: 'bg-success', chip: 'bg-success/10 ring-success/30' },
  warning: { dot: 'bg-warning', chip: 'bg-warning/10 ring-warning/30' },
  danger: { dot: 'bg-destructive', chip: 'bg-destructive/10 ring-destructive/30' },
  neutral: { dot: 'bg-muted-foreground', chip: 'bg-muted ring-border' },
  info: { dot: 'bg-chart-1', chip: 'bg-chart-1/10 ring-chart-1/30' },
};

/**
 * State of a record. Adapted from mc2ui "Status Badge": the app's tokens instead of fixed palette colours,
 * and no pulse (a list shows up to 50 of them). The text always carries the meaning, never the colour alone.
 */
export function StatusBadge({ tone, children, className }: { tone: StatusTone; children: React.ReactNode; className?: string }) {
  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      className={cn('inline-flex h-6 w-fit items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-foreground ring-1 ring-inset', TONES[tone].chip, className)}
    >
      <span aria-hidden className={cn('size-2 rounded-full', TONES[tone].dot)} />
      {children}
    </span>
  );
}
