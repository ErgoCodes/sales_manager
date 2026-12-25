import { ChevronRight, ChevronsLeft } from 'lucide-react';
import Link from 'next/link';

const PILL =
  'inline-flex h-8 items-center gap-1 rounded-full px-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50';

/**
 * Cursor pagination links. GET only: they read, never mutate. The look is mc2ui's "Pill Pagination"; it has no
 * page numbers because a cursor does not know how many pages there are (and counting them would cost a full scan).
 */
export function Pager({ basePath, cursor, nextCursor, extraQuery }: { basePath: string; cursor: string | undefined; nextCursor: string | null; extraQuery?: Record<string, string> }) {
  if (!cursor && !nextCursor) return null; // everything fits in one page
  const query = (target?: string) => {
    const params = new URLSearchParams(extraQuery);
    if (target) params.set('cursor', target);
    const s = params.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  return (
    <nav aria-label="Paginación" className="inline-flex items-center gap-1 rounded-full border bg-card p-1 shadow-xs">
      {cursor ? (
        <Link href={query()} className={PILL}>
          <ChevronsLeft aria-hidden className="size-4" />
          Primera página
        </Link>
      ) : null}
      {nextCursor ? (
        <Link href={query(nextCursor)} className={PILL}>
          Siguiente
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </nav>
  );
}
