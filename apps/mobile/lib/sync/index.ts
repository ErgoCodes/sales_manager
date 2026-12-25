import { session } from '@/lib/session';

import { SyncRuntime } from './runtime';
import { createSyncTransport } from './transport';

export * from './messages';
export type { LinkPlan, LinkPreview, SyncStatus } from './runtime';

/** The process-wide sync: one engine, one queue. */
export const syncRuntime = new SyncRuntime(session, createSyncTransport(session));
