import { resolve } from 'node:path';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const apiRoot = resolve(__dirname, '../..');
const SCRIPT = '/tmp/bootstrap-roles.sql';
const OWNER_PASSWORD = 'owner-password-for-this-test';
const APP_PASSWORD = 'app-password-for-this-test-only';

// A managed Postgres: roles are cluster-wide, so this needs a container of its own. The
// administrator is not a superuser, which is what separates this script from init.sql.
let container: StartedPostgreSqlContainer;

const urlAs = (user: string, password: string) => {
  const url = new URL(container.getConnectionUri());
  url.username = user;
  url.password = password;
  url.pathname = '/demo';
  return url.toString();
};

const bootstrap = (env: Record<string, string> = { MONACO_OWNER_PASSWORD: OWNER_PASSWORD, MONACO_APP_PASSWORD: APP_PASSWORD }, admin = 'provider_admin') =>
  container.exec(['psql', '-h', '127.0.0.1', '-U', admin, '-d', 'demo', '-f', SCRIPT], { env: { PGPASSWORD: 'admin', ...env } });

async function query<T extends object>(connectionString: string, text: string): Promise<T[]> {
  const pool = new Pool({ connectionString, max: 1 });
  try {
    return (await pool.query<T>(text)).rows;
  } finally {
    await pool.end();
  }
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(process.env.POSTGRES_IMAGE ?? 'postgres:17-alpine')
    .withUsername('postgres')
    .withPassword('postgres')
    .withCopyFilesToContainer([{ source: resolve(apiRoot, '../../infra/deploy/bootstrap-roles.sql'), target: SCRIPT }])
    .start();
  const admin = new Pool({ connectionString: container.getConnectionUri(), max: 1 });
  try {
    await admin.query(`create role provider_admin login password 'admin' createrole createdb bypassrls`);
    await admin.query(`create role weak_admin login password 'admin' createrole createdb`);
    await admin.query('create database demo owner provider_admin');
  } finally {
    await admin.end();
  }
});
afterAll(async () => {
  await container?.stop();
});

describe('infra/deploy/bootstrap-roles.sql, run by an administrator that is not a superuser', () => {
  it('refuses missing, short or repeated passwords', async () => {
    expect((await bootstrap({})).output).toContain('MONACO_OWNER_PASSWORD is not set');
    const weak = await bootstrap({ MONACO_OWNER_PASSWORD: OWNER_PASSWORD, MONACO_APP_PASSWORD: OWNER_PASSWORD });
    expect(weak.exitCode).not.toBe(0);
    expect(weak.output).toContain('two different passwords');
  });

  it('changes nothing when the administrator cannot create a BYPASSRLS role', async () => {
    const result = await bootstrap(undefined, 'weak_admin');
    expect(result.exitCode).not.toBe(0);
    expect(await query(container.getConnectionUri(), `select rolname from pg_roles where rolname like 'monaco%'`)).toEqual([]);
  });

  it('creates the roles of ADR 0003, twice, and leaves the administrator outside monaco_owner', async () => {
    for (let run = 0; run < 2; run++) {
      const result = await bootstrap();
      expect(result).toMatchObject({ exitCode: 0 });
    }
    const roles = await query(
      container.getConnectionUri(),
      `select rolname, rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname like 'monaco%' order by rolname`,
    );
    expect(roles).toEqual([
      { rolname: 'monaco_app', rolsuper: false, rolbypassrls: false, rolcanlogin: true },
      { rolname: 'monaco_auth', rolsuper: false, rolbypassrls: true, rolcanlogin: false },
      { rolname: 'monaco_owner', rolsuper: false, rolbypassrls: false, rolcanlogin: true },
    ]);
    const [admin] = await query<{ acts: boolean }>(container.getConnectionUri(), `select pg_has_role('provider_admin', 'monaco_owner', 'SET') as acts`);
    expect(admin?.acts).toBe(false);
  });

  it('is enough for every migration, and the app role is limited to data access', async () => {
    const pool = new Pool({ connectionString: urlAs('monaco_owner', OWNER_PASSWORD), max: 1 });
    try {
      await migrate(drizzle({ client: pool }), { migrationsFolder: resolve(apiRoot, 'drizzle') });
    } finally {
      await pool.end();
    }
    const app = urlAs('monaco_app', APP_PASSWORD);
    expect(await query(app, 'show statement_timeout')).toEqual([{ statement_timeout: '5s' }]);
    expect(await query(app, 'select id from tenants')).toEqual([]); // RLS: no tenant context, no rows
    await expect(query(app, 'create table nope (id int)')).rejects.toThrow(/permission denied/i);
    await expect(query(app, 'set role monaco_auth')).rejects.toThrow(/permission denied/i);
    expect(
      await query(app, `select distinct pg_get_userbyid(proowner) as owner from pg_proc where prosecdef and pronamespace = 'public'::regnamespace`),
    ).toEqual([{ owner: 'monaco_auth' }]);
  });
});
