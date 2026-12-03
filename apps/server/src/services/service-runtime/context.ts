import type { PgUnitOfWork } from '../../data/postgres/index.js';
import type { OwnerProcessConfig, ServiceName } from './config.js';
import type { IdentityPort } from './identity.js';
import type { InternalRpcClient } from './internal.js';
import type { OwnerHttpHandler } from './host.js';

/** Factories only receive their own database; other domains are reachable through RPC. */
export interface OwnerContext {
  config: OwnerProcessConfig;
  uow?: PgUnitOfWork;
  identity: IdentityPort;
  rpc(owner: ServiceName): InternalRpcClient;
}
export interface OwnerApplication {
  handlers: OwnerHttpHandler[];
  readiness(): Promise<void>;
  close?(): Promise<void>;
}
