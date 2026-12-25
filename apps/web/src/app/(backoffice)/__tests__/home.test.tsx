import { fireEvent, screen } from '@testing-library/dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { act, renderWithReact } from '../../../../vitest.render';

const getMe = vi.fn();
vi.mock('@/lib/api/me', () => ({ getMe: () => getMe() }));
vi.mock('@/lib/api/health', () => ({ fetchHealth: vi.fn() }));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('@/components/health-status', () => ({ HealthStatus: () => null }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import NotFound from '../../not-found';
import BackofficeError from '../error';
import HomePage from '../page';

describe('home page', () => {
  it('greets the user with the shortcuts their permissions allow', async () => {
    getMe.mockResolvedValue({ ok: true, data: { user: { displayName: 'Ana' }, permissions: [{ permission: 'sales:create', scope: { type: 'tenant' } }] } });
    // The status streams inside <Suspense>: only the shell matters here.
    const { renderToReadableStream } = await import('react-dom/server.edge');
    const out = await new Response(await renderToReadableStream(await HomePage())).text();
    for (const text of ['Hola, Ana', 'Estado del sistema', 'href="/puntos-de-venta"']) expect(out).toContain(text);
    expect(out).not.toContain('href="/usuarios"');
  });
});

describe('error and not-found pages', () => {
  it('offers a retry and shows the digest, never the message', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const retry = vi.fn();
    const { unmount } = renderWithReact(<BackofficeError error={Object.assign(new Error('secret detail'), { digest: 'abc123' })} retry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('abc123');
    expect(screen.getByRole('alert')).not.toHaveTextContent('secret detail');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })));
    expect(retry).toHaveBeenCalledOnce();
    unmount();
    consoleError.mockRestore();
  });

  it('links back home from an unknown address', () => {
    expect(renderToStaticMarkup(<NotFound />)).toMatch(/<a[^>]*href="\/"[^>]*>Volver al inicio<\/a>/);
  });
});
