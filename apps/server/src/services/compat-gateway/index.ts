export { createGatewayServer, type GatewayConfig } from './server.js';
export { GATEWAY_ROUTES, OWNERS, resolveGatewayRoute, type GatewayRoute, type RouteOwner } from './routes.js';
export { loadGatewayConfig, OWNER_ORIGIN_ENV, type GatewayProcessConfig } from './config.js';
export type { GatewayAggregationPort, GatewayAggregationPorts, AggregationRequest, AggregationResponse } from './aggregation.js';
