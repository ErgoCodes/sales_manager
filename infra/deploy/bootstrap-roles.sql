-- Roles and privileges of a managed Postgres 17 (ADR 0003, ADR 0008): the deployed
-- counterpart of infra/postgres/init.sql. Needs no superuser, but the administrator must
-- own the database and hold CREATEROLE, CREATEDB and BYPASSRLS as its own attributes:
-- only a role with BYPASSRLS can create monaco_auth. If it cannot, this fails and changes
-- nothing (one transaction): the provider does not fit the design.
--
-- Run it once, by hand, from a trusted machine. The passwords come from the environment, so
-- they never show up in the process list or in this repository:
--
--   read -rs MONACO_OWNER_PASSWORD && export MONACO_OWNER_PASSWORD
--   read -rs MONACO_APP_PASSWORD && export MONACO_APP_PASSWORD
--   psql "$ADMIN_DATABASE_URL" -f infra/deploy/bootstrap-roles.sql
--
-- Running it again is safe, and is also how the two passwords are rotated.
-- Covered by apps/api/test/integration/bootstrap-roles.test.ts.
\set ON_ERROR_STOP on
\getenv owner_password MONACO_OWNER_PASSWORD
\getenv app_password MONACO_APP_PASSWORD
\if :{?owner_password}
\else
DO $$ BEGIN RAISE EXCEPTION 'MONACO_OWNER_PASSWORD is not set'; END $$;
\endif
\if :{?app_password}
\else
DO $$ BEGIN RAISE EXCEPTION 'MONACO_APP_PASSWORD is not set'; END $$;
\endif

BEGIN;
SELECT length(:'owner_password') < 24 OR length(:'app_password') < 24 OR :'owner_password' = :'app_password' AS weak \gset
\if :weak
DO $$ BEGIN RAISE EXCEPTION 'Use two different passwords of at least 24 characters'; END $$;
\endif

SELECT 'CREATE ROLE monaco_owner LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'monaco_owner') \gexec
SELECT 'CREATE ROLE monaco_app LOGIN NOINHERIT' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'monaco_app') \gexec
SELECT 'CREATE ROLE monaco_auth NOLOGIN BYPASSRLS NOINHERIT' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'monaco_auth') \gexec
ALTER ROLE monaco_owner PASSWORD :'owner_password';
ALTER ROLE monaco_app PASSWORD :'app_password';
-- One expensive query must not hold the database (spec SP4, "Protección contra abuso").
ALTER ROLE monaco_app SET statement_timeout = '5s';

-- SET without INHERIT, as in init.sql: migrations create the pre-login functions as monaco_auth.
GRANT monaco_auth TO monaco_owner WITH INHERIT FALSE, SET TRUE;

-- The administrator acts for monaco_owner only inside this transaction.
GRANT monaco_owner TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
SELECT format('GRANT CREATE ON DATABASE %I TO monaco_owner', current_database()) \gexec
ALTER SCHEMA public OWNER TO monaco_owner;
SELECT format('ALTER DATABASE %I OWNER TO monaco_owner', current_database()) \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database()) \gexec
-- The administrator no longer owns the database: without its own CONNECT it could not run this again.
SELECT format('GRANT CONNECT ON DATABASE %I TO monaco_app, CURRENT_USER', current_database()) \gexec
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO monaco_app;
ALTER DEFAULT PRIVILEGES FOR ROLE monaco_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO monaco_app;
ALTER DEFAULT PRIVILEGES FOR ROLE monaco_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO monaco_app;
REVOKE monaco_owner FROM CURRENT_USER;

-- A provider that hands out extra attributes would silently break tenant isolation.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_roles
    WHERE (rolname IN ('monaco_owner', 'monaco_app') AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
       OR (rolname = 'monaco_auth' AND (rolsuper OR rolcanlogin OR NOT rolbypassrls OR rolcreaterole OR rolcreatedb))
  ) THEN
    RAISE EXCEPTION 'monaco_* roles have attributes that break ADR 0003';
  END IF;
  IF EXISTS (SELECT FROM pg_auth_members WHERE member = 'monaco_app'::regrole) THEN
    RAISE EXCEPTION 'monaco_app must not be a member of any role (ADR 0003)';
  END IF;
END
$$;
COMMIT;
