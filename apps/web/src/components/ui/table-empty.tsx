import { Inbox, type LucideIcon } from 'lucide-react';
import { EmptyState } from './empty-state';
import { TableCell, TableRow } from './table';

/** The empty state of a list, inside its table so the column headers stay in place. */
export function TableEmpty({ colSpan, title, icon = Inbox }: { colSpan: number; title: string; icon?: LucideIcon }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan}>
        <EmptyState compact icon={icon} title={title} />
      </TableCell>
    </TableRow>
  );
}
