import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const DOMAINS = ['platform', 'course', 'coach', 'device', 'asset'];
export const OWNERS = [...DOMAINS, 'tv-api', 'ops'];
export const FRESH_SCHEMAS = {
  platform: ['platform-auth/schema.sql'],
  course: ['course-catalog/001-course-packages.sql', 'course-catalog/002-course-package-references.sql',
    'course-content/001-course-content.sql', 'course-schedules/001-course-schedules.sql'],
  coach: ['outbox/001-outbox.sql', 'coach-control/001-coach-control.sql'],
  device: ['outbox/001-outbox.sql', 'device-registry/schema.sql'],
  asset: ['asset-registry/schema.sql'],
};
// Historical upgrade paths, NOT an extra suffix to the fresh-install list.
export const UPGRADES = {
  platform: ['platform-auth/migrations/002-platform-accounts.sql', 'platform-auth/migrations/003-platform-lifecycle.sql',
    'platform-auth/migrations/004-legacy-unbound-client.sql'],
  coach: ['coach-control/002-publisher-intent-revision.sql', 'coach-control/003-package-reservations.sql',
    'coach-control/004-platform-lifecycle.sql'],
  device: ['device-registry/migrations/002_operation_id.sql', 'device-registry/migrations/003_dispatch.sql',
    'device-registry/migrations/004_venue_lifecycle.sql'],
};
export const digest = data => createHash('sha256').update(data).digest('hex');
export async function collectSchemas(repo) {
  const files = {};
  for (const file of new Set([...Object.values(FRESH_SCHEMAS).flat(), ...Object.values(UPGRADES).flat()])) {
    files[file] = digest(await readFile(path.join(repo, 'apps/server/src/services', file)));
  }
  const manifest = { fresh: FRESH_SCHEMAS, upgrades: UPGRADES, files };
  return { ...manifest, sha256: digest(JSON.stringify(manifest)) };
}
