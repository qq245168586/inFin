import type { IncomingHttpHeaders } from 'node:http';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type AggregationEndpoint = 'metadata' | 'editor';
export interface AggregationRequest {
  endpoint: AggregationEndpoint;
  /** Original target including query flags; no filtering/default data fabrication. */
  target: string;
  /** Sanitized client credentials/hints, NOT a verified identity. */
  headers: Readonly<IncomingHttpHeaders>;
  signal: AbortSignal;
}
export interface AggregationResponse {
  status: number;
  headers?: IncomingHttpHeaders;
  body: JsonValue;
}
/** Owner adapters must authenticate, authorize and compose the legacy DTO. */
export interface GatewayAggregationPort {
  execute(request: AggregationRequest): Promise<AggregationResponse>;
}
export type GatewayAggregationPorts = Partial<Record<AggregationEndpoint, GatewayAggregationPort>>;

export class AggregationDependencyError extends Error {
  constructor() { super('Aggregation dependency unavailable.'); }
}

/** Bounded even if an adapter ignores cancellation; no partial/empty fallback. */
export async function executeAggregation(
  port: GatewayAggregationPort,
  input: Omit<AggregationRequest, 'signal'>,
  timeoutMs: number,
  clientSignal: AbortSignal,
): Promise<AggregationResponse> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => { controller.abort(); reject(new AggregationDependencyError()); };
    timer = setTimeout(abort, timeoutMs);
    clientSignal.addEventListener('abort', abort, { once: true });
    if (clientSignal.aborted) abort();
  });
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => {
        if (controller.signal.aborted) throw new AggregationDependencyError();
        return port.execute({ ...input, signal: controller.signal });
      }), stopped,
    ]);
    if (!result || !Number.isInteger(result.status) || result.status < 200 || result.status > 599 ||
        result.status >= 500 || result.body === undefined) throw new AggregationDependencyError();
    return result;
  } catch {
    throw new AggregationDependencyError();
  } finally {
    clearTimeout(timer!);
    clientSignal.removeEventListener('abort', abort!);
    controller.abort();
  }
}
