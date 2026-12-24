import { fireEvent, screen, waitFor, within } from '@testing-library/dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionGrant } from '@monaco/contracts';
import { commandsFor, navItemsFor } from '@/lib/navigation';
import { act, renderWithReact } from '../../../../vitest.render';

const push = vi.fn();
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/catalogo', useRouter: () => ({ push }) }));

import { CommandPalette } from '../command-palette';
import { MobileNav, Sidebar } from '../sidebar';

const grants = (...permissions: string[]) => permissions.map((permission) => ({ permission, scope: { type: 'tenant' } }) as PermissionGrant);
const OWNER = grants('catalog:view', 'inventory:write', 'inventory:transfer', 'users:manage', 'audit:view');

let view: ReturnType<typeof renderWithReact> | undefined;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn(); // not in jsdom
  push.mockReset();
  window.localStorage.clear();
});
afterEach(() => view?.unmount());

describe('commandsFor', () => {
  it('offers only what the user can open', () => {
    const cashier = commandsFor(grants('sales:create')).map((c) => c.href);
    expect(cashier).toEqual(['/', '/puntos-de-venta', '/dispositivos']);
    const owner = commandsFor(OWNER).map((c) => c.href);
    expect(owner).toEqual(expect.arrayContaining(['/inventario/entradas/nueva', '/inventario/transferencias/nueva', '/auditoria']));
    expect(commandsFor(grants('inventory:view')).map((c) => c.href)).not.toContain('/inventario/entradas/nueva');
  });
});

describe('Sidebar', () => {
  it('collapses to a rail that keeps the names, and remembers it', () => {
    view = renderWithReact(<Sidebar items={navItemsFor(OWNER)} />);
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Contraer el menú' })));
    expect(screen.getByRole('button', { name: 'Expandir el menú' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: 'Catálogo' })).toHaveAttribute('title', 'Catálogo');
    expect(window.localStorage.getItem('sales-manager.sidebar')).toBe('collapsed');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Expandir el menú' })));
    expect(screen.getByRole('link', { name: 'Catálogo' })).not.toHaveAttribute('title');
  });

  it('sends no style attribute from the server (strict CSP)', () => {
    expect(renderToStaticMarkup(<Sidebar items={navItemsFor(OWNER)} />)).not.toMatch(/\sstyle=/);
  });
});

describe('MobileNav', () => {
  it('opens a drawer with the sections and closes it when one is chosen', async () => {
    view = renderWithReact(<MobileNav items={navItemsFor(OWNER)} />);
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Abrir el menú' })));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByRole('link', { name: 'Catálogo' })).toHaveAttribute('aria-current', 'page');
    act(() => void fireEvent.click(within(drawer).getByRole('link', { name: 'Usuarios' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('CommandPalette', () => {
  const open = async () => {
    view = renderWithReact(<CommandPalette items={commandsFor(OWNER)} />);
    act(() => void fireEvent.keyDown(window, { key: 'k', ctrlKey: true }));
    return screen.findByRole('combobox');
  };

  it('opens with Ctrl+K, filters ignoring accents and opens the choice with Enter', async () => {
    const input = await open();
    act(() => void fireEvent.change(input, { target: { value: 'auditoria' } }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Auditoría']);
    act(() => void fireEvent.keyDown(input, { key: 'Enter' }));
    expect(push).toHaveBeenCalledWith('/auditoria');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('moves with the arrows and wraps around', async () => {
    const input = await open();
    act(() => void fireEvent.keyDown(input, { key: 'ArrowUp' }));
    const options = screen.getAllByRole('option');
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', options.at(-1)!.id);
    act(() => void fireEvent.keyDown(input, { key: 'ArrowDown' }));
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('says when nothing matches, and Enter does nothing', async () => {
    const input = await open();
    act(() => void fireEvent.change(input, { target: { value: 'zzz' } }));
    expect(screen.getByRole('status')).toHaveTextContent('Sin resultados');
    act(() => void fireEvent.keyDown(input, { key: 'Enter' }));
    expect(push).not.toHaveBeenCalled();
  });
});
