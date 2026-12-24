import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { Client } from 'pg';
import { apiFetch, demo, login, runId, runtime } from './support/session';

// One Owner session for the whole file: the login limit is 5 attempts per (IP, email) in 5 minutes, and other
// specs sign the Owner in too.
let owner: BrowserContext;
let page: Page;
const problems: string[] = [];

const PAGES = [
  '/',
  '/tablero',
  '/puntos-de-venta',
  '/catalogo',
  '/inventario',
  '/inventario/movimientos',
  '/inventario/entradas/nueva',
  '/inventario/transferencias/nueva',
  '/usuarios',
  '/roles',
  '/dispositivos',
  '/auditoria',
];

test.beforeAll(async ({ browser }) => {
  owner = await browser.newContext({ baseURL: runtime.webOrigin });
  page = await owner.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${page.url()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
  await login(page, demo.owner);
  await expect(page).toHaveURL(/\/tablero$/);
});

test.afterAll(async () => {
  await owner.close();
});

test('no page breaks the strict CSP or throws in the browser, dialogs included', async () => {
  test.setTimeout(60_000);
  for (const path of PAGES) {
    await page.goto(path, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  await page.goto('/usuarios');
  await page.getByRole('link', { name: 'Asignaciones' }).first().click();
  await page.waitForURL(/\/usuarios\/.+/);
  // A full load: the server HTML of the page is what the policy checks.
  await page.reload({ waitUntil: 'networkidle' });

  await page.goto('/roles');
  await page.getByRole('button', { name: 'Nuevo rol' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  expect(problems).toEqual([]);
});

test('Ctrl+K jumps to a section by name, without accents', async () => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Buscar o ir a…' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Buscar una sección o una acción' }).fill('auditoria');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/auditoria$/);
});

test('the owner changes the period and the location of the dashboard', async () => {
  await page.goto('/tablero');
  const filters = page.getByRole('group', { name: 'Filtros del tablero' });
  await expect(filters.getByRole('combobox').locator('option', { hasText: 'Todos mis puntos' })).toHaveCount(1);

  await filters.getByRole('link', { name: '30 días' }).click();
  await expect(page).toHaveURL(/periodo=30d/);
  await filters.getByRole('combobox').selectOption({ index: 1 });
  await filters.getByRole('button', { name: 'Aplicar' }).first().click();
  await expect(page).toHaveURL(/punto=.+/);
  await expect(page).toHaveURL(/periodo=30d/); // changing the location keeps the period
  await expect(page.getByText('Ventas totales').first()).toBeVisible();
});

test('the manager only gets their own location, and the cashier gets no dashboard', async ({ browser }) => {
  const manager = await browser.newContext({ baseURL: runtime.webOrigin });
  const managerPage = await manager.newPage();
  await login(managerPage, demo.manager);
  await expect(managerPage).toHaveURL(/\/tablero$/);
  const all = (await (await apiFetch(owner, 'GET', '/locations')).json()) as { items: { id: string; code: string }[] };
  const foreign = all.items.find((l) => l.code === 'P2')!.id;
  // The API is the authority: another location's figures answer 403, whatever the page shows.
  expect((await apiFetch(manager, 'GET', `/reports/summary?from=2026-01-01&to=2026-01-02&locationId=${foreign}`)).status).toBe(403);
  await manager.close();

  const cashier = await browser.newContext({ baseURL: runtime.webOrigin });
  const cashierPage = await cashier.newPage();
  await login(cashierPage, demo.cashier);
  await expect(cashierPage).not.toHaveURL(/\/login$/);
  await expect(cashierPage.getByRole('link', { name: 'Tablero' })).toHaveCount(0);
  await cashierPage.goto('/tablero');
  await expect(cashierPage.getByText('No tienes acceso a esta sección.')).toBeVisible();
  await cashier.close();
});

test('a read-only (demo) tenant refuses changes with a clear notice', async () => {
  const url = new URL(process.env.E2E_PG_ADMIN_URL ?? 'postgres://postgres:postgres@127.0.0.1:55432/postgres');
  url.pathname = new URL(runtime.databaseUrl).pathname;
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    await db.query('UPDATE tenants SET read_only = true');
    await page.goto('/catalogo');
    await page.getByRole('button', { name: 'Nuevo producto' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Nombre').fill(`Solo lectura ${runId}`);
    await dialog.getByRole('button', { name: 'Crear' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Demo de solo lectura');
  } finally {
    await db.query('UPDATE tenants SET read_only = false');
    await db.end();
  }
  await page.goto(`/catalogo?q=${encodeURIComponent(`Solo lectura ${runId}`)}`);
  await expect(page.getByRole('row').filter({ hasText: `Solo lectura ${runId}` })).toHaveCount(0);
});
