import { expect, test } from '@playwright/test';
import { demo, login } from './support/session';

// Flow: the back-office can be installed, and without a connection it says so instead of showing the browser's
// error. Everything the browser needs to install it must be reachable without a session.
test('the install files are served without a session', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest', { maxRedirects: 0 })).json();
  expect(manifest).toMatchObject({ name: 'Sales Manager', display: 'standalone', start_url: '/' });

  const icons = manifest.icons.map((icon: { src: string }) => icon.src);
  for (const path of [...icons, '/icon.svg', '/apple-icon.png', '/sw.js', '/offline.html', '/offline.css']) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(200);
  }
});

test('shows the offline page without a connection and stores no private page', async ({ page, context }) => {
  await login(page, demo.manager);
  await expect(page).toHaveURL(/\/tablero$/);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  // Goes through the worker, which must leave the session cookies alone.
  await page.goto('/inventario');
  await expect(page).toHaveURL(/\/inventario/);

  const stored = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const key of await caches.keys()) {
      for (const request of await (await caches.open(key)).keys()) urls.push(new URL(request.url).pathname);
    }
    return urls.sort();
  });
  expect(stored).toEqual(['/icons/icon-192.png', '/offline.css', '/offline.html']);

  await context.setOffline(true);
  await page.goto('/tablero');
  await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible();

  await context.setOffline(false);
  await page.getByRole('link', { name: 'Reintentar' }).click();
  await expect(page).toHaveURL(/\/tablero$/);
  await expect(page.getByRole('heading', { name: 'Sin conexión' })).toHaveCount(0);
});
