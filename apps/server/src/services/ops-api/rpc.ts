import type { OwnerContext } from '../service-runtime/context.js';
import { ServiceDependencyError } from '../service-runtime/internal.js';
import type { OpsReadPorts, OpsRecord } from './ports.js';
import { DATABASE_OWNERS } from '../service-runtime/config.js';
import type { PostgresBackupPort } from './backup-inventory.js';

/** Fixed trusted owner contracts. Missing routes fail closed; no synthetic statistics. */
export const OPS_RPC = Object.freeze({ screens: '/internal/device/screens', packages: '/internal/asset/ops/packages',
  databaseStatus: '/internal/platform/ops/database-status' });
function record(value: unknown): value is OpsRecord { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
export function createOpsReadPorts(ctx: OwnerContext, tvControl: OpsRecord, backups: PostgresBackupPort): OpsReadPorts {
  const device = ctx.rpc('device'), asset = ctx.rpc('asset');
  const databases = DATABASE_OWNERS.map(owner => ({ owner, client: ctx.rpc(owner) }));
  const packageSnapshot = async () => {
    const result = await asset.call<unknown>(OPS_RPC.packages, { platform: 'tv', limit: 8 });
    if (!record(result) || !Array.isArray(result.items) || !result.items.every(record) || !['local', 'oss'].includes(result.mediaStorage)) throw new ServiceDependencyError();
    return result as { items: OpsRecord[]; mediaStorage: string };
  };
  return {
    async readScreens(namespace) {
      const result = await device.call<unknown>(OPS_RPC.screens, { accountNamespace: namespace });
      if (!record(result) || typeof result.generatedAt !== 'string' || !Array.isArray(result.screens) || !result.screens.every(record)) throw new ServiceDependencyError();
      return { generatedAt: result.generatedAt, screens: result.screens as OpsRecord[] };
    },
    async readTvPackages() { return (await packageSnapshot()).items; },
    async readServerStatus() {
      const sizes: Record<string, number> = {};
      for (const { owner, client } of databases) {
        const value = await client.call<unknown>(`/internal/${owner}/ops/database-status`, {});
        if (!record(value) || value.owner !== owner || value.backend !== 'postgresql' || !Number.isSafeInteger(value.databaseSizeBytes) || value.databaseSizeBytes <= 0) throw new ServiceDependencyError();
        sizes[owner] = value.databaseSizeBytes;
      }
      const dbSizeBytes = Object.values(sizes).reduce((sum, size) => sum + size, 0);
      if (!Number.isSafeInteger(dbSizeBytes)) throw new ServiceDependencyError();
      return { dbSafety: { ...await backups.read(), backend: 'postgresql', dbSizeBytes, databaseBytesByOwner: sizes },
        mediaStorage: (await packageSnapshot()).mediaStorage, tvControl };
    },
  };
}
