import type { PgExecutor } from '../../data/postgres/index.js';

export interface DeviceUnitOfWork { transaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T> }
export type DeviceAction = 'legacy-presence' | 'bind' | 'pair-bind' | 'reassign' | 'unbind' | 'heartbeat' | 'list-screens' | 'list-devices' | 'lookup' | 'delivery-read' | 'diagnostics' | 'clear-cache' | 'install-package' | 'import';
export type DeviceCommandSource = 'coach-web' | 'admin-web';
export interface DeviceScope {
  deviceId?: string; accountNamespace?: string; previousAccountNamespace?: string;
  targetAccountNamespace?: string; screenNumber?: number; targetScreenNumber?: number; venueId?: string;
}
export interface DevicePermissionPort {
  /** Must validate the actor and both source/target venue scope. Only literal true grants access. */
  authorize(actor: unknown, action: DeviceAction, scope: Readonly<DeviceScope>): Promise<boolean>;
}
export interface DeviceVenue { id: string; name: string; accountNamespace: string; enabled: boolean }
export interface DeviceVenuePort {
  byNamespace(namespace: string): Promise<DeviceVenue | null>;
  byId(id: string): Promise<DeviceVenue | null>;
}
export interface DeviceSession { id: string; version: number; state: string; [key: string]: unknown }
export interface DeviceSessionPort { current(namespace: string): Promise<DeviceSession | null> }
export interface DevicePackage {
  id: number; platform: string; version: string; label: string; filename: string;
  checksum: string; sizeBytes: number; downloadPath: string; [key: string]: unknown;
}
export interface DevicePackagePort { byId(id: number): Promise<DevicePackage | null> }
export interface DevicePorts {
  permissions: DevicePermissionPort; venues: DeviceVenuePort; sessions: DeviceSessionPort; packages: DevicePackagePort;
}
export class DeviceRegistryError extends Error {
  constructor(public readonly code: string, public readonly status: number) { super(code); }
}
export type DevicePayload = Record<string, unknown> & { deviceId?: unknown; screenNumber?: unknown; pairToken?: unknown };
