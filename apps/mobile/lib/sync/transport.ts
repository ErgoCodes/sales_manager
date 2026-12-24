import type { SyncPullResponse, SyncPushResponse } from '@monaco/contracts';
import type { PullOutcome, PushOutcome, SyncTransport, TransportFailure } from '@monaco/sync';

import type { Session } from '@/lib/session/session';

/** A request that hangs would hold the whole queue. */
export const SYNC_TIMEOUT_MS = 30_000;

/** The engine's transport over the session: bearer, single refresh and retry are the session's. */
export function createSyncTransport(session: Session, timeoutMs = SYNC_TIMEOUT_MS): SyncTransport {
  async function attempt<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | TransportFailure> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await work(controller.signal);
    } catch {
      // No network, a timeout or an answer that is not JSON: nothing is known about the request.
      return { type: 'retry', retryAfterMs: null };
    } finally {
      clearTimeout(timer);
    }
  }

  function failure(response: Response, refusedBy: readonly number[]): TransportFailure {
    const { status } = response;
    // Offline, the session answers 401 by itself when it cannot refresh: that is not a sign-out.
    if (status === 401 && session.getState().status === 'signedOut') return { type: 'unauthenticated' };
    if (refusedBy.includes(status)) return { type: 'refused' };
    return { type: 'retry', retryAfterMs: retryAfter(response) };
  }

  return {
    push: (request) =>
      attempt<PushOutcome>(async (signal) => {
        const { data, response } = await session.api.POST('/sync/push', { body: request, signal });
        return data ? { type: 'ok', response: data as SyncPushResponse } : failure(response, [400, 413, 422]);
      }),

    pull: ({ locationId, pending, etag }) =>
      attempt<PullOutcome>(async (signal) => {
        const { data, response } = await session.api.GET('/sync/pull', {
          params: { query: { locationId, pending: String(pending) } },
          headers: etag ? { 'If-None-Match': etag } : {},
          cache: 'no-store',
          signal,
        });
        if (response.status === 304) return { type: 'unchanged' };
        // 403 and 404: the user has no access to the location any more.
        return data ? { type: 'ok', snapshot: data as SyncPullResponse, etag: response.headers.get('ETag') } : failure(response, [400, 403, 404]);
      }),
  };
}

function retryAfter(response: Response): number | null {
  const seconds = Number(response.headers.get('Retry-After') ?? '');
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}
