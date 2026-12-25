import type { Metadata } from 'next';
import Link from 'next/link';
import { ErrorNotice, NoAccess } from '@/components/admin/page-state';
import { Pager } from '@/components/admin/pager';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableEmpty } from '@/components/ui/table-empty';
import { callApi, requestInit } from '@/lib/api/admin';
import { getMe } from '@/lib/api/me';
import { formatAverageCost, formatQuantity } from '@/lib/inventory/format';
import { canAt, canReadInventory } from '@/lib/permissions';
import { SELECT_CLASS } from '../catalogo/form-field';
import { inventoryLocations, pickLocation, transferLocations } from './data';

export const metadata: Metadata = { title: 'Inventario' };

interface Search {
  locationId?: string;
  q?: string;
  low?: string;
  cursor?: string;
  registrado?: string;
}

/**
 * Stock of one location (selector: the locations the user reads). The average cost column appears
 * only when the API returns it (D10); write actions only with `inventory:write` there, and the transfer
 * action with `inventory:transfer` in at least two locations (D7).
 */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const me = await getMe();
  if (!me.ok) return <ErrorNotice message={me.message} />;
  const grants = me.data.permissions;
  if (!canReadInventory(grants)) return <NoAccess />;

  const locations = await inventoryLocations(grants);
  if (!locations.ok) return <ErrorNotice message={locations.message} />;
  const location = pickLocation(locations.data, search.locationId);
  if (!location) return <ErrorNotice message="No hay puntos de venta con inventario para mostrar." />;

  const q = search.q?.trim() || undefined;
  const lowOnly = search.low === '1';
  const stock = await callApi(
    (api) =>
      api.GET('/locations/{locationId}/stock', {
        params: { path: { locationId: location.id }, query: { q, lowStockOnly: lowOnly ? 'true' : undefined, cursor: search.cursor, limit: 50 } },
        ...requestInit(),
      }),
    { canRefresh: false },
  );

  const canWrite = canAt(grants, 'inventory:write', location.id);
  const canTransfer = transferLocations(locations.data, grants).length >= 2;
  // Start the transfer from this location when the user can send from it; otherwise the form picks the origin.
  const transferFrom = canAt(grants, 'inventory:transfer', location.id) ? `?locationId=${location.id}` : '';
  const archived = location.archivedAt !== null;
  const filters: Record<string, string> = { locationId: location.id };
  if (q) filters.q = q;
  if (lowOnly) filters.low = '1';
  const showCost = stock.ok && stock.data.items.some((item) => item.averageCost !== null);
  const at = `?locationId=${location.id}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Inventario</h1>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={`/inventario/movimientos${at}`}>Movimientos</Link>
          </Button>
          {canWrite ? (
            <>
              {archived ? null : (
                <Button asChild size="sm">
                  <Link href={`/inventario/entradas/nueva${at}`}>Registrar entrada</Link>
                </Button>
              )}
              <Button asChild size="sm" variant="outline">
                <Link href={`/inventario/salidas/nueva${at}`}>Registrar salida</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href={`/inventario/ajustes/nuevo${at}`}>Registrar ajuste</Link>
              </Button>
            </>
          ) : null}
          {canTransfer ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/inventario/transferencias/nueva${transferFrom}`}>Registrar transferencia</Link>
            </Button>
          ) : null}
        </div>
      </div>

      {search.registrado === '1' ? (
        <InlineAlert variant="success">
          Documento registrado.
        </InlineAlert>
      ) : null}

      <form method="get" action="/inventario" className="flex flex-wrap items-end gap-3" aria-label="Filtros del inventario">
        <div className="space-y-1">
          <label htmlFor="inventory-location" className="block text-sm font-medium">
            Punto de venta
          </label>
          <select id="inventory-location" name="locationId" defaultValue={location.id} className={`${SELECT_CLASS} w-52`}>
            {locations.data.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.archivedAt ? ' (archivado)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="inventory-q" className="block text-sm font-medium">
            Buscar
          </label>
          <Input id="inventory-q" name="q" defaultValue={q} placeholder="Nombre del producto" maxLength={200} className="w-56" />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <Checkbox name="low" value="1" defaultChecked={lowOnly} />
          Solo bajo stock
        </label>
        <Button type="submit" size="sm" variant="outline">
          Filtrar
        </Button>
      </form>

      {archived ? <p className="text-sm text-muted-foreground">Este punto de venta está archivado: admite salidas y ajustes para vaciar su stock, pero no entradas.</p> : null}

      {!stock.ok ? (
        <ErrorNotice message={stock.message} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Producto</TableHead>
                <TableHead>Categoría</TableHead>
                <TableHead>Cantidad</TableHead>
                <TableHead>Umbral</TableHead>
                {showCost ? <TableHead>Costo promedio</TableHead> : null}
                <TableHead>Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stock.data.items.map((item) => (
                <TableRow key={item.productId}>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>{item.category ?? '—'}</TableCell>
                  <TableCell>
                    {formatQuantity(item.quantity)} {item.unitOfMeasure}
                  </TableCell>
                  <TableCell>{formatQuantity(item.lowStockThreshold)}</TableCell>
                  {showCost ? <TableCell>{formatAverageCost(item.averageCost)}</TableCell> : null}
                  <TableCell className="space-x-1">
                    {/* Offline registers sold more than the location had: an entry or a count is missing (ADR 0009). */}
                    {item.quantity < 0 ? (
                      <Link href={`/inventario/movimientos${at}&productId=${item.productId}`} title="Se vendió sin conexión más de lo que había. Registra la entrada que falta o un ajuste." className="rounded-md underline-offset-4 hover:underline">
                        <StatusBadge tone="danger">Revisar</StatusBadge>
                      </Link>
                    ) : item.isLow ? (
                      <StatusBadge tone="danger">Bajo stock</StatusBadge>
                    ) : null}
                    {item.archivedAt ? <StatusBadge tone="neutral">Archivado</StatusBadge> : null}
                  </TableCell>
                </TableRow>
              ))}
              {stock.data.items.length === 0 ? (
                <TableEmpty colSpan={showCost ? 6 : 5} title="No hay productos para mostrar." />
              ) : null}
            </TableBody>
          </Table>
          <Pager basePath="/inventario" cursor={search.cursor} nextCursor={stock.data.nextCursor} extraQuery={filters} />
        </>
      )}
    </div>
  );
}
