'use client';

import { Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { NavItem } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { BrandMark } from './brand-mark';
import { NavLinks } from './nav-links';

const ICON_BUTTON =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50';

export function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 rounded-md font-semibold tracking-tight whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <BrandMark className="size-5" />
      </span>
      Sales Manager
    </Link>
  );
}

const STORAGE_KEY = 'sales-manager.sidebar';
const CHANGED = 'sales-manager.sidebar';

/** Only a look preference, never session data: `localStorage` is enough, and it is optional (private mode). */
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Without storage the choice cannot be kept.
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(notify: () => void) {
  window.addEventListener(CHANGED, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(CHANGED, notify);
    window.removeEventListener('storage', notify);
  };
}

/**
 * Desktop navigation (md and up) that collapses to an icon rail; `MobileNav` is the small-screen equivalent.
 * Adapted from mc2ui "Rail Collapse Sidebar" with a CSS width transition instead of motion.
 */
export function Sidebar({ items }: { items: readonly NavItem[] }) {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false);
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <aside
      aria-label="Navegación principal"
      className={cn('on-navy sticky top-0 hidden h-screen shrink-0 flex-col overflow-hidden border-r bg-sidebar transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex', collapsed ? 'w-16' : 'w-60')}
    >
      <div className={cn('flex h-14 shrink-0 items-center gap-2 border-b px-3.5', collapsed ? 'justify-center' : 'justify-between')}>
        {collapsed ? null : <Brand />}
        <button type="button" aria-label={collapsed ? 'Expandir el menú' : 'Contraer el menú'} aria-expanded={!collapsed} onClick={() => writeCollapsed(!collapsed)} className={ICON_BUTTON}>
          <Toggle aria-hidden className="size-4" />
        </button>
      </div>
      <nav className="flex-1 overflow-x-hidden overflow-y-auto p-3">
        <NavLinks items={items} collapsed={collapsed} />
      </nav>
    </aside>
  );
}

/** Off-canvas drawer on small screens. Radix's dialog gives it the focus trap, Escape and the scroll lock. */
export function MobileNav({ items }: { items: readonly NavItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger aria-label="Abrir el menú" className={cn(ICON_BUTTON, 'md:hidden')}>
        <Menu aria-hidden className="size-5" />
      </DialogTrigger>
      <DialogContent className="on-navy top-0 left-0 flex h-dvh max-h-dvh w-72 max-w-[85%] translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-l-0 bg-sidebar p-0 starting:translate-y-0 starting:-translate-x-full starting:opacity-100 sm:max-w-72 md:hidden">
        <DialogTitle className="flex h-14 shrink-0 items-center border-b px-4 text-base">Sales Manager</DialogTitle>
        <DialogDescription className="sr-only">Secciones del back-office</DialogDescription>
        <nav aria-label="Navegación principal" className="flex-1 overflow-y-auto p-3">
          <NavLinks items={items} onNavigate={() => setOpen(false)} />
        </nav>
      </DialogContent>
    </Dialog>
  );
}
