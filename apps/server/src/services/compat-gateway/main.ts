import { pathToFileURL } from 'node:url';
import { loadGatewayConfig } from './config.js';
import { createGatewayServer } from './server.js';
import { createOwnerAggregation } from './http-aggregation.js';

/** A separate gateway process, never the root application or a JSON-store fallback. */
export async function startGatewayProcess(env: NodeJS.ProcessEnv = process.env) {
  const config = loadGatewayConfig(env);
  const courseAggregation = createOwnerAggregation(config.origins.course);
  const server = createGatewayServer({ ...config, aggregations: { metadata: courseAggregation, editor: courseAggregation } });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => { server.off('error', reject); resolve(); });
  });
  return server;
}

async function main() {
  const server = await startGatewayProcess();
  const address = server.address();
  process.stdout.write(JSON.stringify({ event: 'gateway-listening', address }) + '\n');
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => { clearTimeout(force); process.exitCode = 0; });
    const force = setTimeout(() => server.closeAllConnections(), 5_000);
    force.unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Never print addresses containing credentials or exception input from env.
    process.stderr.write('Gateway startup failed: check explicit gateway configuration and listen address.\n');
    process.exitCode = 1;
  });
}
