import type { PermissionGrant } from '@monaco/contracts';
import type { CommandItem } from './command-search';
import { canAny, canReadCatalog, canReadInventory } from './permissions';

export interface NavItem {
  href: string;
  label: string;
  /** Heading it is listed under. */
  group: NavGroup;
}

export type NavGroup = 'General' | 'Operación' | 'Administración';

/** Sidebar entries the signed-in user can see. Derived from `GET /me`; the API still authorizes every call. */
export function navItemsFor(grants: readonly PermissionGrant[]): NavItem[] {
  const items: NavItem[] = [{ href: '/', label: 'Inicio', group: 'General' }];
  // `reports:view_own` alone (cashier) only feeds mobile's "Hoy": the dashboard needs `reports:view`.
  if (canAny(grants, 'reports:view')) items.push({ href: '/tablero', label: 'Tablero', group: 'General' });
  items.push({ href: '/puntos-de-venta', label: 'Puntos de venta', group: 'Operación' });
  if (canReadCatalog(grants)) items.push({ href: '/catalogo', label: 'Catálogo', group: 'Operación' });
  if (canReadInventory(grants)) items.push({ href: '/inventario', label: 'Inventario', group: 'Operación' });
  if (canAny(grants, 'users:manage')) items.push({ href: '/usuarios', label: 'Usuarios', group: 'Administración' });
  if (canAny(grants, 'roles:manage')) items.push({ href: '/roles', label: 'Roles', group: 'Administración' });
  items.push({ href: '/dispositivos', label: 'Dispositivos', group: 'Administración' });
  if (canAny(grants, 'audit:view')) items.push({ href: '/auditoria', label: 'Auditoría', group: 'Administración' });
  return items;
}

/** What the command palette offers: every section, plus the inventory actions the user can start. */
export function commandsFor(grants: readonly PermissionGrant[]): CommandItem[] {
  const commands: CommandItem[] = navItemsFor(grants).map(({ href, label }) => ({ href, label, group: 'Ir a' }));
  const action = (href: string, label: string) => commands.push({ href, label, group: 'Acciones' });
  if (canAny(grants, 'inventory:write')) {
    action('/inventario/entradas/nueva', 'Registrar entrada');
    action('/inventario/salidas/nueva', 'Registrar salida');
    action('/inventario/ajustes/nuevo', 'Registrar ajuste');
  }
  if (canAny(grants, 'inventory:transfer')) action('/inventario/transferencias/nueva', 'Registrar transferencia');
  if (canReadInventory(grants)) action('/inventario/movimientos', 'Ver movimientos de inventario');
  return commands;
}
