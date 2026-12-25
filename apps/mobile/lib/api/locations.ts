import type { Client } from 'openapi-fetch';

import type { components, paths } from '@/lib/api/schema';

type Me = components['schemas']['MeResponse_Output'];
type Grant = Me['permissions'][number];
export type Location = components['schemas']['Location_Output'];

const PAGE_SIZE = 100;

/** UI hint from `GET /me`; the API stays the authority and re-checks every request. */
export function grants(permissions: readonly Grant[], permission: Grant['permission'], locationId: string): boolean {
  return permissions.some(
    (g) => g.permission === permission && (g.scope.type === 'tenant' || g.scope.locationIds.includes(locationId)),
  );
}

/** Every active location the user can see; null when the server cannot be reached. */
export async function loadActiveLocations(api: Client<paths>): Promise<Location[] | null> {
  const all: Location[] = [];
  let cursor: string | undefined;
  try {
    do {
      const { data } = await api.GET('/locations', { params: { query: { limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) } } });
      if (!data) return null;
      all.push(...data.items);
      cursor = data.nextCursor ?? undefined;
    } while (cursor);
  } catch {
    return null;
  }
  return all.filter(({ archivedAt }) => archivedAt === null);
}
