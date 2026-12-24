import type { SyncPullResponse } from '@monaco/contracts';
import { isWaiting, type StoredOperation, SyncEngine, type SyncTransport } from '@monaco/sync';

import {
  discardOperation,
  getLink,
  localProductIds,
  markSynced,
  onboardingProducts,
  onLogChange,
  saveLink,
  sqliteSyncStore,
  switchUser,
  unresolvedOperations,
} from '@/db/sync';
import type { Session } from '@/lib/session/session';

/** After a write: long enough to put several in one request. */
export const DEBOUNCE_MS = 2_000;
/** The snapshot is refreshed this often with the app open. */
export const PULL_EVERY_MS = 5 * 60_000;

export type SyncStatus =
  | { readonly linked: false }
  | {
      readonly linked: true;
      readonly syncing: boolean;
      /** The last attempt did not reach the server. */
      readonly offline: boolean;
      /** The user has no access to the location any more. */
      readonly forbidden: boolean;
      readonly signedOut: boolean;
      /** The session belongs to another business: nothing is sent. */
      readonly otherTenant: boolean;
      readonly pending: number;
      /** Rejected operations and those of someone who is not signed in. */
      readonly attention: number;
      readonly lastSyncAt: string;
      readonly leaseExpiresAt: string | null;
      readonly tenantName: string;
      readonly locationName: string;
    };

export type LinkPlan =
  /** The business has no products: this register opens it with its catalog and stock. */
  | { readonly type: 'upload'; readonly products: number }
  /** The business has its own catalog: local products that are not in it are archived. */
  | { readonly type: 'join'; readonly products: number; readonly archived: number };

export type LinkFailure = 'offline' | 'forbidden' | 'notEmpty';
export type LinkPreview = ({ readonly ok: true; readonly plan: LinkPlan; readonly currency: string }) | { readonly ok: false; readonly reason: LinkFailure };
export type LinkResult = { readonly ok: true } | { readonly ok: false; readonly reason: LinkFailure };

/** Decides when a linked register syncs and tells the screens how it is going. */
export class SyncRuntime {
  private engine: SyncEngine | null = null;
  private status: SyncStatus = { linked: false };
  private readonly listeners = new Set<() => void>();
  private readonly stops: (() => void)[] = [];
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private redraw: ReturnType<typeof setTimeout> | null = null;
  private syncing = false;
  private offline = false;
  private forbidden = false;

  constructor(
    private readonly session: Session,
    private readonly transport: SyncTransport,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Once the database is migrated. */
  start(): void {
    this.stops.push(
      // It may run inside a transaction: both only schedule.
      onLogChange((change) => {
        this.scheduleRedraw();
        if (change === 'local') this.scheduleSync();
      }),
      this.session.subscribe(() => this.onSession()),
    );
    this.refresh();
    this.onSession();
  }

  stop(): void {
    for (const stop of this.stops.splice(0)) stop();
    if (this.debounce) clearTimeout(this.debounce);
    if (this.redraw) clearTimeout(this.redraw);
    this.debounce = this.redraw = null;
  }

  getStatus = (): SyncStatus => this.status;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** `force`: the user asked or the network is back, so the backoff does not apply. */
  async sync(force = false): Promise<void> {
    const engine = this.currentEngine();
    if (!engine || this.userId() === null) return this.refresh();
    this.syncing = true;
    this.refresh();
    try {
      const outcome = await engine.sync({ force });
      if (outcome !== 'waiting') this.offline = outcome === 'offline' && !this.forbidden;
      if (outcome === 'synced') markSynced(this.now());
    } finally {
      this.syncing = false;
      this.refresh();
    }
  }

  /** Every minute with the app open. */
  async tick(): Promise<void> {
    const link = getLink();
    if (!link || this.syncing) return;
    const stale = this.now().getTime() - Date.parse(link.lastSyncAt) >= PULL_EVERY_MS;
    if (stale || unresolvedOperations().some(isWaiting)) await this.sync();
  }

  /** What the user has to decide, oldest first. */
  attention(): StoredOperation[] {
    const operations = this.currentEngine()?.attention() ?? [];
    // With nobody signed in, whose they are says nothing: they only wait for the login.
    return this.userId() === null ? operations.filter(({ status }) => status === 'rejected') : operations;
  }

  retry(id: string): Promise<void> {
    this.currentEngine()?.retry(id);
    return this.sync(true);
  }

  adopt(id: string): Promise<void> {
    this.currentEngine()?.adopt(id);
    return this.sync(true);
  }

  discard(id: string): void {
    discardOperation(id);
  }

  /** What linking to that location would do. Changes nothing. */
  async previewLink(locationId: string): Promise<LinkPreview> {
    const pulled = await this.pull(locationId);
    if (!pulled.ok) return pulled;
    const { products } = pulled.snapshot;
    const local = localProductIds();
    const currency = mostCommon(products.map((product) => product.currency)) ?? 'CUP';
    if (products.length === 0 && local.length > 0) return { ok: true, currency, plan: { type: 'upload', products: local.length } };
    const known = new Set(products.map(({ id }) => id));
    return { ok: true, currency, plan: { type: 'join', products: products.length, archived: local.filter((id) => !known.has(id)).length } };
  }

  /**
   * Interrupted at any point it can be repeated: the upload is idempotent, and the register
   * is linked only at the end, with the snapshot already in its hands.
   */
  async link(locationId: string, currency: string, plan: LinkPlan): Promise<LinkResult> {
    const userId = this.userId();
    if (userId === null) return { ok: false, reason: 'offline' };
    if (plan.type === 'upload') {
      const failure = await this.upload(locationId, currency);
      if (failure) return { ok: false, reason: failure };
    }
    const pulled = await this.pull(locationId);
    if (!pulled.ok) return pulled;
    saveLink({ userId, currency, snapshot: pulled.snapshot, etag: pulled.etag, now: this.now() });
    this.offline = this.forbidden = false;
    this.refresh();
    return { ok: true };
  }

  private async upload(locationId: string, currency: string): Promise<LinkFailure | null> {
    const products = await onboardingProducts();
    try {
      const { data, response } = await this.session.api.POST('/sync/onboarding', { body: { locationId, currency: currency as 'CUP', products } });
      if (data) return null;
      return response.status === 409 ? 'notEmpty' : response.status === 403 ? 'forbidden' : 'offline';
    } catch {
      return 'offline';
    }
  }

  private async pull(locationId: string): Promise<{ ok: true; snapshot: SyncPullResponse; etag: string | null } | { ok: false; reason: LinkFailure }> {
    const outcome = await this.transport.pull({ locationId, pending: 0, etag: null });
    if (outcome.type === 'ok') return { ok: true, snapshot: outcome.snapshot, etag: outcome.etag };
    return { ok: false, reason: outcome.type === 'refused' ? 'forbidden' : 'offline' };
  }

  private currentEngine(): SyncEngine | null {
    const link = getLink();
    if (!link) return null;
    this.engine ??= new SyncEngine({
      store: sqliteSyncStore,
      transport: {
        push: (request) => this.transport.push(request),
        pull: async (query) => {
          const outcome = await this.transport.pull(query);
          this.forbidden = outcome.type === 'refused';
          return outcome;
        },
      },
      clock: { now: this.now },
      locationId: link.locationId,
      userId: () => this.userId(),
    });
    return this.engine;
  }

  /** Who may sync: signed in and, once linked, in the same business. */
  private userId(): string | null {
    const state = this.session.getState();
    if (state.status !== 'signedIn') return null;
    const link = getLink();
    return link && link.tenantId !== state.me.tenant.id ? null : state.me.user.id;
  }

  private onSession(): void {
    const userId = this.userId();
    if (userId !== null && getLink()) {
      switchUser(userId);
      void this.sync(true);
    } else this.refresh();
  }

  private scheduleSync(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.sync();
    }, DEBOUNCE_MS);
  }

  private scheduleRedraw(): void {
    this.redraw ??= setTimeout(() => {
      this.redraw = null;
      this.refresh();
    }, 0);
  }

  private refresh(): void {
    const next = this.read();
    if (JSON.stringify(next) === JSON.stringify(this.status)) return;
    this.status = next;
    for (const listener of this.listeners) listener();
  }

  private read(): SyncStatus {
    const link = getLink();
    if (!link) return { linked: false };
    const session = this.session.getState();
    const attention = this.attention();
    const held = new Set(attention.map(({ op }) => op.id));
    return {
      linked: true,
      syncing: this.syncing,
      offline: this.offline || session.status === 'unreachable',
      forbidden: this.forbidden,
      signedOut: session.status === 'signedOut',
      otherTenant: session.status === 'signedIn' && session.me.tenant.id !== link.tenantId,
      pending: unresolvedOperations().filter((stored) => isWaiting(stored) && !held.has(stored.op.id)).length,
      attention: attention.length,
      lastSyncAt: link.lastSyncAt,
      leaseExpiresAt: link.leaseExpiresAt,
      tenantName: link.tenantName,
      locationName: link.locationName,
    };
  }
}

function mostCommon(values: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
}
