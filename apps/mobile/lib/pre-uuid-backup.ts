import journal from '../drizzle/meta/_journal.json';

/** Copy of the database as it was before ids became UUIDv7 (ADR 0010). */
export const PRE_UUID_BACKUP_NAME = 'db.pre-uuid.sqlite';
export const PRE_UUID_BACKUP_DAYS = 30;

const UUID_MIGRATION_AT = journal.entries.find((entry) => entry.tag === '0004_uuid_ids')!.when;

/** The synchronous part of expo-sqlite's database that this needs. */
export interface SqliteConnection {
  getFirstSync<T>(source: string): T | null;
  execSync(source: string): void;
}

export interface BackupFile {
  /** Filesystem path without the `file://` scheme. */
  path: string;
  exists: boolean;
  /** Epoch in milliseconds. */
  modifiedAt: number | null;
  delete(): void;
}

function lastMigrationAt(db: SqliteConnection): number | null {
  const table = db.getFirstSync<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`,
  );
  if (!table) return null;
  const row = db.getFirstSync<{ last: number | null }>(
    'SELECT max(created_at) AS last FROM __drizzle_migrations',
  );
  return row?.last == null ? null : Number(row.last);
}

/**
 * Copies the database right before migration 0004 rewrites every id, and drops
 * that copy once it is 30 days old. Throws when the copy fails, so the caller
 * never migrates without it. `VACUUM INTO` reads a consistent snapshot, with
 * whatever is still in the WAL file.
 */
export function keepPreUuidBackup(db: SqliteConnection, file: BackupFile, now = Date.now()): void {
  const last = lastMigrationAt(db);
  if (last === null) return; // fresh install: nothing to protect

  if (last < UUID_MIGRATION_AT) {
    // Left over from an attempt that did not finish: the database is still the original.
    if (file.exists) file.delete();
    db.execSync(`VACUUM INTO '${file.path.replace(/'/g, "''")}'`);
    return;
  }

  const age = file.exists && file.modifiedAt !== null ? now - file.modifiedAt : 0;
  if (age > PRE_UUID_BACKUP_DAYS * 24 * 60 * 60 * 1000) file.delete();
}
