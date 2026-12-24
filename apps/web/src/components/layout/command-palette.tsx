'use client';

import { ArrowRight, CornerDownLeft, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { searchCommands, type CommandItem } from '@/lib/command-search';
import { cn } from '@/lib/utils';
import { NAV_ICONS } from './nav-icons';

const KBD = 'rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium';

function Highlight({ text, hits }: { text: string; hits: readonly number[] }) {
  if (hits.length === 0) return text;
  const marked = new Set(hits);
  return Array.from(text, (ch, i) =>
    marked.has(i) ? (
      <mark key={i} className="bg-transparent font-semibold text-foreground">
        {ch}
      </mark>
    ) : (
      ch
    ),
  );
}

/**
 * Ctrl/⌘ + K: jump to any section or action the user can open. Adapted from mc2ui "Quick Jump Command Palette"
 * on top of the app's Radix dialog (focus trap, scroll lock and CSP nonce included), so it needs no motion library.
 * `items` is already filtered by permission on the server.
 */
export function CommandPalette({ items }: { items: readonly CommandItem[] }) {
  const router = useRouter();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const groups = searchCommands(items, query);
  const flat = groups.flatMap((group) => group.rows);

  const change = (next: boolean) => {
    setQuery('');
    setActive(0);
    setOpen(next);
  };

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setQuery('');
      setActive(0);
      setOpen((shown) => !shown);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (item: CommandItem | undefined) => {
    if (!item) return;
    change(false);
    router.push(item.href);
  };

  const move = (to: number) => {
    if (flat.length === 0) return;
    const next = (to + flat.length) % flat.length;
    setActive(next);
    list.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const actions: Record<string, () => void> = {
      ArrowDown: () => move(active + 1),
      ArrowUp: () => move(active - 1),
      Enter: () => choose(flat[active]?.item),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => change(true)}
        aria-haspopup="dialog"
        className="inline-flex size-9 items-center justify-center gap-2 rounded-lg border bg-background text-sm text-muted-foreground shadow-xs outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 md:w-64 md:justify-start md:px-3"
      >
        <Search aria-hidden className="size-4 shrink-0" />
        <span className="sr-only md:not-sr-only md:flex-1 md:text-left">Buscar o ir a…</span>
        <kbd aria-hidden className={cn(KBD, 'hidden md:block')}>
          Ctrl K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent showCloseButton={false} className="top-[12vh] translate-y-0 gap-0 p-0 sm:max-w-xl">
          <DialogTitle className="sr-only">Ir a</DialogTitle>
          <DialogDescription className="sr-only">Escribe para filtrar, usa las flechas para moverte y Enter para abrir.</DialogDescription>
          <div className="flex items-center gap-3 border-b px-4">
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Buscar una sección o una acción…"
              role="combobox"
              aria-label="Buscar una sección o una acción"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={flat[active] ? `${listId}-${active}` : undefined}
              className="h-14 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <kbd aria-hidden className={KBD}>
              Esc
            </kbd>
          </div>
          <div ref={list} id={listId} role="listbox" aria-label="Resultados" className="max-h-[min(22rem,50vh)] overflow-y-auto overscroll-contain p-2">
            {groups.map((group) => (
              <div key={group.name} role="group" aria-label={group.name}>
                <p aria-hidden className="px-2 pt-2 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  {group.name}
                </p>
                {group.rows.map(({ item, hits, index }) => {
                  const Icon = NAV_ICONS[item.href] ?? ArrowRight;
                  const selected = index === active;
                  return (
                    <div
                      key={item.href}
                      id={`${listId}-${index}`}
                      data-index={index}
                      role="option"
                      aria-selected={selected}
                      onMouseMove={() => setActive(index)}
                      onClick={() => choose(item)}
                      className={cn('flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm text-muted-foreground select-none', selected && 'bg-accent text-foreground')}
                    >
                      <span aria-hidden className="flex size-7 items-center justify-center rounded-md border bg-background">
                        <Icon className="size-3.5" />
                      </span>
                      <span className="flex-1 truncate">
                        <Highlight text={item.label} hits={hits} />
                      </span>
                      {selected ? <CornerDownLeft aria-hidden className="size-3.5" /> : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p role="status" className={flat.length === 0 ? 'px-3 pt-4 pb-10 text-center text-sm text-muted-foreground' : 'sr-only'}>
            {flat.length === 0 ? `Sin resultados para “${query}”.` : `${flat.length} resultados`}
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
