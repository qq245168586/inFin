import type { OwnerContext } from '../service-runtime/context.js';
import type { OwnerHttpHandler } from '../service-runtime/host.js';
import { readInternalJson } from '../service-runtime/host.js';
import { DATABASE_OWNERS } from '../service-runtime/config.js';
import { requireInternalCredential } from '../service-runtime/internal.js';

/** Install on each database owner: one local SQL read, never a cross-database connection. */
export function createOpsDatabaseStatusHandler(ctx: OwnerContext): OwnerHttpHandler {
  if (!ctx.uow || !DATABASE_OWNERS.includes(ctx.config.name as typeof DATABASE_OWNERS[number])) throw new Error('Database status requires its database owner');
  const pathname = `/internal/${ctx.config.name}/ops/database-status`;
  return async (req, res, url) => {
    if (url.pathname !== pathname) return false;
    const reply = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!requireInternalCredential(req, ctx.config.internalToken)) { reply(403, { message: 'Internal authentication required.' }); return true; }
    if (req.method !== 'POST') { res.setHeader('allow', 'POST'); reply(405, { message: 'Method not allowed.' }); return true; }
    const input = await readInternalJson(req);
    if (Object.keys(input).length) throw new SyntaxError('Database status accepts no selectors');
    const databaseSizeBytes = await ctx.uow!.transaction(async tx => {
      const result = await tx.query<{ bytes: string }>('SELECT pg_database_size(current_database())::text AS bytes');
      const size = Number(result.rows[0]?.bytes);
      if (result.rows.length !== 1 || !Number.isSafeInteger(size) || size <= 0) throw new Error('Invalid PostgreSQL size');
      return size;
    });
    reply(200, { data: { owner: ctx.config.name, backend: 'postgresql', databaseSizeBytes } });
    return true;
  };
}
