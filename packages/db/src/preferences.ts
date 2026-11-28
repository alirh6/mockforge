import type { PrismaClient, UserPreferences } from '@prisma/client';

/**
 * MockForge is a single-user, self-hosted application: preferences live in a
 * well-known singleton row so services and seeds can address it
 * deterministically without a full auth domain (which is out of scope).
 */
export const PREFERENCES_SINGLETON_ID = 'prefs_singleton';

export async function ensureDefaultPreferences(client: PrismaClient): Promise<UserPreferences> {
  return client.userPreferences.upsert({
    where: { id: PREFERENCES_SINGLETON_ID },
    update: {},
    create: { id: PREFERENCES_SINGLETON_ID },
  });
}
