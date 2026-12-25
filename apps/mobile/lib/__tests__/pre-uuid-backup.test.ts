import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import journal from '../../drizzle/meta/_journal.json';
import { type BackupFile, keepPreUuidBackup, type SqliteConnection } from '../pre-uuid-backup';

const drizzleDir = join(__dirname, '../../drizzle');
const DAY = 24 * 60 * 60 * 1000;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sm-backup-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function connection(db: Database.Database): SqliteConnection {
  return {
    getFirstSync: <T,>(source: string) => (db.prepare(source).get() as T | undefined) ?? null,
    execSync: (source) => void db.exec(source),
  };
}

function backupFile(name = "copia d'antes.sqlite"): BackupFile {
  const path = join(dir, name);
  return {
    path,
    get exists() {
      return existsSync(path);
    },
    get modifiedAt() {
      return existsSync(path) ? statSync(path).mtimeMs : null;
    },
    delete: () => rmSync(path),
  };
}

function database(upTo: string) {
  const db = new Database(join(dir, 'db.sqlite'));
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)');
  const files = readdirSync(drizzleDir).filter((f) => f.endsWith('.sql')).sort();
  for (const entry of journal.entries) {
    if (entry.tag > upTo) break;
    db.exec(readFileSync(join(drizzleDir, files[entry.idx]), 'utf8'));
    db.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run('', entry.when);
  }
  return db;
}

describe('copia previa a la migración de ids', () => {
  it('copia la base con sus datos, aunque sigan en el WAL', () => {
    const db = database('0003_flat_cardiac');
    db.exec(`INSERT INTO productos (nombre, unidad_medida) VALUES ('Café', 'ud')`);
    const file = backupFile();

    keepPreUuidBackup(connection(db), file);

    const copy = new Database(file.path, { readonly: true });
    expect(copy.prepare('SELECT id, nombre FROM productos').all()).toEqual([{ id: 1, nombre: 'Café' }]);
  });

  it('reemplaza una copia que quedó de un intento anterior', () => {
    const db = database('0003_flat_cardiac');
    const file = backupFile();
    keepPreUuidBackup(connection(db), file);
    db.exec(`INSERT INTO productos (nombre, unidad_medida) VALUES ('Café', 'ud')`);

    keepPreUuidBackup(connection(db), file);

    const copy = new Database(file.path, { readonly: true });
    expect(copy.prepare('SELECT count(*) FROM productos').pluck().get()).toBe(1);
  });

  it('no copia nada en una instalación nueva ni si ya se migró', () => {
    const fresh = backupFile('fresh.sqlite');
    keepPreUuidBackup(connection(new Database(':memory:')), fresh);
    expect(fresh.exists).toBe(false);

    const migrated = backupFile('migrated.sqlite');
    keepPreUuidBackup(connection(database('0004_uuid_ids')), migrated);
    expect(migrated.exists).toBe(false);
  });

  it('falla si no puede copiar, para que nadie migre sin copia', () => {
    const file = { ...backupFile(), path: join(dir, 'no', 'existe.sqlite'), exists: false };
    expect(() => keepPreUuidBackup(connection(database('0003_flat_cardiac')), file)).toThrow();
  });

  it('conserva la copia 30 días después de migrar y luego la borra', () => {
    const before = database('0003_flat_cardiac');
    const file = backupFile();
    keepPreUuidBackup(connection(before), file);
    before.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run('', journal.entries[4].when);
    const now = Date.now();

    utimesSync(file.path, new Date(now - 29 * DAY), new Date(now - 29 * DAY));
    keepPreUuidBackup(connection(before), file, now);
    expect(file.exists).toBe(true);

    utimesSync(file.path, new Date(now - 31 * DAY), new Date(now - 31 * DAY));
    keepPreUuidBackup(connection(before), file, now);
    expect(file.exists).toBe(false);
  });
});
