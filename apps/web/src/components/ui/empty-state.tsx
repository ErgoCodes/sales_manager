import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Nothing to show, and what to do about it. Adapted from mc2ui "Dashed Empty State"; the actions are the app's own buttons. */
export function EmptyState({ icon: Icon, title, description, action, compact = false, className }: { icon: LucideIcon; title: string; description?: React.ReactNode; action?: React.ReactNode; compact?: boolean; className?: string }) {
  return (
    <div className={cn('grid w-full justify-items-center gap-3 text-center', compact ? 'px-4 py-8' : 'rounded-3xl border-2 border-dashed px-6 py-14', className)}>
      <div className="relative" aria-hidden>
        <span className="absolute inset-0 -rotate-12 rounded-2xl border bg-muted" />
        <span className="absolute inset-0 rotate-12 rounded-2xl border bg-muted" />
        <span className={cn('relative grid place-items-center rounded-2xl border bg-card shadow-sm', compact ? 'size-11' : 'size-14')}>
          <Icon className={cn('text-muted-foreground', compact ? 'size-5' : 'size-6')} />
        </span>
      </div>
      <div className="max-w-sm">
        <p className={cn('mt-1 whitespace-normal', compact ? 'text-sm text-muted-foreground' : 'text-lg font-semibold')}>{title}</p>
        {description ? <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{description}</p> : null}
      </div>
      {action ? <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
