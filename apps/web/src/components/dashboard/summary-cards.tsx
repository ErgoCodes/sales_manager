import { ArrowDownToLine, Banknote, ReceiptText, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import type { SummaryTotals } from '@/lib/api/types';
import { formatAmount, formatMargin } from '@/lib/reports/format';
import { cn } from '@/lib/utils';

// Three tiles over two: amounts with seven digits need the width.
const THIRD = 'sm:col-span-3 lg:col-span-2';
const HALF = 'sm:col-span-3';
const LAST = 'sm:col-span-6 lg:col-span-3';

function Tile({ label, value, icon: Icon, details = [], className }: { label: string; value: string; icon: LucideIcon; details?: readonly string[]; className: string }) {
  return (
    <div className={cn('flex flex-col gap-1 bg-card p-5', className)}>
      <dt className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        {label}
        <Icon aria-hidden className="size-4" />
      </dt>
      <dd className="text-2xl font-semibold tracking-tight tabular-nums">{value}</dd>
      {details.map((detail) => (
        <dd key={detail} className="text-xs text-muted-foreground tabular-nums">
          {detail}
        </dd>
      ))}
    </div>
  );
}

/**
 * KPIs of one currency (spec SP4, "Tarjetas"). A null value is a dash, never a zero. The grid is mc2ui's
 * "Count-Up Stats" without the counting: an owner reads these figures many times a day, so they are there at once.
 */
export function SummaryCards({ totals }: { totals: SummaryTotals }) {
  const money = (amount: number | null) => formatAmount(amount, totals.currency);
  return (
    <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-6">
      <Tile className={THIRD} label="Ventas totales" icon={Banknote} value={money(totals.totalSales)} details={[`Efectivo ${money(totals.cashSales)}`, `Transferencia ${money(totals.transferSales)}`]} />
      <Tile className={THIRD} label="Utilidad bruta" icon={TrendingUp} value={money(totals.profit)} details={[`Margen ${formatMargin(totals.margin)}`]} />
      <Tile className={THIRD} label="Tickets" icon={ReceiptText} value={String(totals.tickets)} details={[`Ticket promedio ${money(totals.averageTicket)}`]} />
      <Tile
        className={HALF}
        label="Pérdidas"
        icon={TrendingDown}
        value={money(totals.shrinkageLoss === null || totals.ownerWithdrawals === null ? null : totals.shrinkageLoss + totals.ownerWithdrawals)}
        details={[`Merma ${money(totals.shrinkageLoss)}`, `Retiros ${money(totals.ownerWithdrawals)}`]}
      />
      <Tile className={LAST} label="Entradas valoradas" icon={ArrowDownToLine} value={money(totals.valuedEntries)} />
    </dl>
  );
}
