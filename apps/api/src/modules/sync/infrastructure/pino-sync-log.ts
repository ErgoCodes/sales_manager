import type { PinoLogger } from 'nestjs-pino';

import type { SyncLog } from '../domain/sync-ports';

export class PinoSyncLog implements SyncLog {
  constructor(private readonly logger: Pick<PinoLogger, 'info' | 'error'>) {}

  transientFailure({ error, ...context }: Parameters<SyncLog['transientFailure']>[0]): void {
    this.logger.error({ event: 'sync_transient_failure', err: error, ...context }, 'A synced operation will be retried');
  }

  batch(context: Parameters<SyncLog['batch']>[0]): void {
    this.logger.info({ event: 'sync_push', ...context }, 'Sync batch processed');
  }
}
