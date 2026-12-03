import { pathToFileURL } from 'node:url';
import type { Server } from 'node:http';
import { createPgUnitOfWork } from '../../data/postgres/index.js';
import { loadOwnerProcessConfig, ownerRpc } from './config.js';
import type { OwnerApplication, OwnerContext } from './context.js';
import { RemoteIdentityPort } from './platform-client.js';
import { createOwnerServer } from './host.js';

async function application(ctx: OwnerContext): Promise<OwnerApplication> {
  switch (ctx.config.name) {
    case 'platform': return (await import('../platform-auth/owner.js')).createPlatformOwner(ctx);
    case 'course': return (await import('../course-catalog/owner.js')).createCourseOwner(ctx);
    case 'coach': return (await import('../coach-control/owner.js')).createCoachOwner(ctx);
    case 'device': return (await import('../device-registry/owner.js')).createDeviceOwner(ctx);
    case 'asset': return (await import('../asset-registry/owner.js')).createAssetOwner(ctx);
    case 'tv-api': return (await import('../tv-api/owner.js')).createTvApiOwner(ctx);
    case 'ops': return (await import('../ops-api/owner.js')).createOpsOwner(ctx);
  }
}

async function closeServer(server: Server) {
  if (!server.listening) return;
  await new Promise<void>(resolve => {
    const force = setTimeout(() => server.closeAllConnections(), 5_000); force.unref();
    server.close(() => { clearTimeout(force); resolve(); });
  });
}

/** Each invocation loads exactly one domain, with its own least-privilege SQL role. */
export async function startOwnerProcess(env: NodeJS.ProcessEnv = process.env) {
  const config = loadOwnerProcessConfig(env);
  const uow = config.pg ? createPgUnitOfWork(config.pg) : undefined;
  let app: OwnerApplication | undefined;
  let server: Server | undefined;
  try {
    const rpc = (owner: Parameters<typeof ownerRpc>[1]) => ownerRpc(config, owner);
    const identity = new RemoteIdentityPort(rpc('platform'));
    app = await application({ config, uow, rpc, identity });
    await app.readiness();
    server = createOwnerServer({ name: config.name, publicOrigin: config.publicOrigin, internalToken: config.internalToken,
      handlers: app.handlers, readiness: app.readiness,
      observe: event => process.stdout.write(JSON.stringify({ event: 'owner-request', ...event }) + '\n') });
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(config.port, config.host, () => { server!.off('error', reject); resolve(); });
    });
    let stopping: Promise<void> | undefined;
    const close = () => stopping ||= (async () => {
      try { await closeServer(server!); await app!.close?.(); }
      finally { await uow?.close(); }
    })();
    return { server, close, name: config.name };
  } catch (error) {
    try { if (server) await closeServer(server); await app?.close?.(); }
    finally { await uow?.close(); }
    throw error;
  }
}

async function main() {
  const running = await startOwnerProcess();
  process.stdout.write(JSON.stringify({ event: 'owner-listening', name: running.name, address: running.server.address() }) + '\n');
  const stop = () => { void running.close().then(() => { process.exitCode = 0; }, () => { process.exitCode = 1; }); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('Owner startup failed: verify explicit configuration, schema and dependencies.\n');
    process.exitCode = 1;
  });
}
