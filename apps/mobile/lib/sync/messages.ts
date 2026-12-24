import type { SyncRejectionCode } from '@monaco/contracts';
import { formatCurrency, fromMinorUnits } from '@monaco/domain';
import type { StoredOperation } from '@monaco/sync';

import type { BadgeTone } from '@/components/ui/badge';

import type { LinkFailure, SyncStatus } from './runtime';

/** Short state for the badge of the header; null when there is nothing to show. */
/** `compact` is for the header, which shares its width with the title. */
export function syncBadge(status: SyncStatus, now = new Date(), compact = false): { label: string; tone: BadgeTone } | null {
  if (!status.linked) return null;
  const { pending, attention } = status;
  const waiting = pending > 0 ? ` · ${compact ? pending : count(pending, 'pendiente')}` : '';
  if (attention > 0) return { label: `${attention} por revisar`, tone: 'danger' };
  if (status.otherTenant) return { label: 'Otro negocio', tone: 'danger' };
  if (status.forbidden) return { label: `Sin acceso${waiting}`, tone: 'danger' };
  if (status.signedOut) return { label: `Sin sesión${waiting}`, tone: 'warning' };
  if (status.syncing) return { label: 'Sincronizando…', tone: 'info' };
  if (status.offline) return { label: `Sin conexión${waiting}`, tone: 'warning' };
  if (pending > 0) return { label: count(pending, 'pendiente'), tone: 'info' };
  return { label: compact ? 'Al día' : `Sincronizado · ${ago(status.lastSyncAt, now)}`, tone: 'success' };
}

export function ago(instant: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(instant)) / 60_000));
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${count(Math.floor(hours / 24), 'día')}`;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

const REJECTIONS: Record<SyncRejectionCode, string> = {
  FORBIDDEN: 'No tienes permiso para esta operación en el punto de venta.',
  NOT_FOUND: 'Un producto o la operación original ya no existe en el servidor.',
  ARCHIVED: 'El producto o el punto de venta está archivado.',
  INSUFFICIENT_STOCK: 'No hay stock suficiente en el servidor.',
  ALREADY_REVERSED: 'La operación ya se anuló en la web.',
  IDEMPOTENCY_CONFLICT: 'El servidor ya tiene esta operación con otros datos.',
  CURRENCY_MISMATCH: 'La moneda del producto cambió.',
  LEASE_INVALID: 'La venta se hizo con un permiso vencido o que ya no es válido.',
  DEPENDENCY_REJECTED: 'Depende de otra operación que se rechazó.',
  VALIDATION_FAILED: 'El servidor no acepta los datos de la operación.',
};

/** Why it needs a decision. Without a code, it belongs to someone who is not signed in. */
export function attentionReason({ status, code }: StoredOperation): string {
  if (status !== 'rejected') return 'La registró otra persona en esta caja.';
  return REJECTIONS[code ?? 'VALIDATION_FAILED'];
}

const TITLES: Record<StoredOperation['op']['type'], string> = {
  'sale.record': 'Venta',
  'sale.void': 'Anulación de venta',
  'sale.correct': 'Corrección de venta',
  'inventory.record': 'Movimiento de inventario',
  'inventory.reverse': 'Anulación de movimiento',
  'inventory.correct': 'Corrección de movimiento',
};

export function describeOperation({ op, result }: StoredOperation, productName: (id: string) => string): { title: string; detail: string } {
  const title = TITLES[op.type];
  if (result?.kind === 'sale') {
    const total = result.sale.lines.reduce((sum, { quantity, unitPrice }) => sum + quantity * fromMinorUnits(unitPrice.amount), 0);
    const items = result.sale.lines.map(({ productId, quantity }) => `${quantity} × ${productName(productId)}`);
    return { title, detail: `${items.join(', ')} · ${formatCurrency(total)}` };
  }
  if (result?.kind === 'movement') {
    const { movement } = result;
    const quantity = movement.kind === 'adjustment' ? movement.quantityDelta : movement.kind === 'exit' ? -movement.quantity : movement.quantity;
    return { title, detail: `${quantity > 0 ? '+' : ''}${quantity} × ${productName(movement.productId)}` };
  }
  return { title, detail: 'Deja la operación sin efecto.' };
}

export const LINK_ERRORS: Record<LinkFailure, string> = {
  offline: 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  forbidden: 'Tu usuario no tiene permiso para vincular una caja a este punto de venta.',
  notEmpty: 'El negocio ya tiene productos. Vuelve a elegir el punto de venta para unirte a su catálogo.',
};
