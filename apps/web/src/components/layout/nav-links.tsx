'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { NavItem } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { NAV_ICONS } from './nav-icons';

/** An entry is active on its own path and below it (`/inventario/entrada` keeps "Inventario" active). */
export function isActive(href: string, pathname: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** Navigation entries grouped by area. Collapsed, the labels stay for screen readers and as a tooltip. */
export function NavLinks({ items, collapsed = false, onNavigate }: { items: readonly NavItem[]; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const groups = [...new Set(items.map((item) => item.group))];
  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <div key={group}>
          <p className={cn('px-3 pb-1 text-[11px] font-semibold tracking-wider whitespace-nowrap text-muted-foreground uppercase transition-opacity duration-200 motion-reduce:transition-none', collapsed && 'opacity-0')}>{group}</p>
          <ul className="space-y-0.5">
            {items
              .filter((item) => item.group === group)
              .map((item) => {
                const Icon = NAV_ICONS[item.href];
                const active = isActive(item.href, pathname);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      onClick={onNavigate}
                      className="group relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
                    >
                      <span aria-hidden className="absolute inset-y-2 left-0 hidden w-0.5 rounded-full bg-foreground group-aria-[current=page]:block" />
                      {Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null}
                      <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </div>
  );
}
