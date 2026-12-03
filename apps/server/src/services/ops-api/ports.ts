import type { TvDiagnosticFiles, TvDiagnosticQuery } from '../tv-diagnostic-files.js';

export type OpsRecord = Record<string, any>;
export interface OpsFilter { namespace: string; deviceId: string; topic: string; type: string; date: string; limit?: string }
export interface OpsEventPort {
  read(filter: OpsFilter): Promise<OpsRecord[]>;
  subscribe(listener: (event: OpsRecord) => void): () => void;
  readiness(): Promise<void>;
  close(): Promise<void>;
}
export interface OpsDiagnosticPort {
  query(query: TvDiagnosticQuery): ReturnType<TvDiagnosticFiles['query']>;
}
export interface OpsReadPorts {
  readScreens(namespace: string): Promise<{ generatedAt: string; screens: OpsRecord[] }>;
  readTvPackages(): Promise<OpsRecord[]>;
  readServerStatus(): Promise<{ dbSafety: OpsRecord; mediaStorage: string; tvControl: OpsRecord }>;
}
