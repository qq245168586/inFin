import type { IncomingHttpHeaders } from 'node:http';
import type { PublicActor } from '../service-runtime/identity.js';
import type { DiagnosticIdentity } from '../tv-diagnostic-schema.js';

export interface ThumbnailAction {
  id: number; updateTime?: string;
  media: { filename?: string; url: string; checksum?: string; sizeBytes?: number } | null;
}
/** Course owner must enforce actor/package visibility before returning a record. */
export interface AssetCoursePort {
  getActionForThumbnail(input: { actionId: number; actor: PublicActor; coursePackageId?: number }): Promise<ThumbnailAction | null>;
}
/** Validate a current device binding and credential. null means deny; throw means unavailable. */
export interface AssetDevicePort {
  authenticateDiagnosticUpload(headers: IncomingHttpHeaders): Promise<DiagnosticIdentity | null>;
}
export interface ActionThumbnailPort {
  /** Return a regular filename under explicit root; caller opens and streams its checked descriptor. */
  getOrCreate(action: ThumbnailAction): Promise<{ root: string; filename: string } | null>;
}
