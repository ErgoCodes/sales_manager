import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Boxes, ChartColumn, History, House, Package, ScrollText, ShieldCheck, SlidersHorizontal, Smartphone, Store, Users, type LucideIcon } from 'lucide-react';

export const NAV_ICONS: Record<string, LucideIcon> = {
  '/': House,
  '/tablero': ChartColumn,
  '/puntos-de-venta': Store,
  '/catalogo': Package,
  '/inventario': Boxes,
  '/usuarios': Users,
  '/roles': ShieldCheck,
  '/dispositivos': Smartphone,
  '/auditoria': ScrollText,
  '/inventario/movimientos': History,
  '/inventario/entradas/nueva': ArrowDownToLine,
  '/inventario/salidas/nueva': ArrowUpFromLine,
  '/inventario/ajustes/nuevo': SlidersHorizontal,
  '/inventario/transferencias/nueva': ArrowLeftRight,
};
