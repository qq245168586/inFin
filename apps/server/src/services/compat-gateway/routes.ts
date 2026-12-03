export const OWNERS = ['platform', 'course', 'coach', 'device', 'asset', 'tv-api', 'ops', 'gateway'] as const;
export type RouteOwner = typeof OWNERS[number];
export interface GatewayRoute { readonly method: string; readonly path: string; readonly owner: RouteOwner }

// Explicit ownership, not prefix inference. Keep the public legacy aliases.
const definitions: Record<RouteOwner, string> = {
  platform: `POST /api/mqtt/auth
POST /api/browser-auth/:client/login
POST /api/browser-auth/:client/refresh
POST /api/browser-auth/:client/logout
GET /api/admin/venues
POST /api/admin/venues
PATCH /api/admin/venues/:value
DELETE /api/admin/venues/:value
GET /api/admin/venues/:value/users
POST /api/admin/venues/:value/users
GET /api/admin/users
POST /api/admin/users
POST /api/admin/venues/:value/bind-user
POST /api/admin/users/:value/unbind
PUT /api/admin/users/:value/course-packages
PATCH /api/admin/users/:value
POST /app/login
POST /api/app/login
GET /app/refresh
GET /api/app/refresh
POST /app/refresh
POST /api/app/refresh
GET /user/info
GET /api/user/info
GET /user/list
GET /api/user/list
POST /user/insert
POST /api/user/insert`,
  course: `GET /api/admin/course-packages
POST /api/admin/course-packages
PATCH /api/admin/course-packages/:value
DELETE /api/admin/course-packages/:value
GET /api/action-types
POST /api/action-types
GET /api/lesson-types
POST /api/lesson-types
GET /api/actions
POST /api/actions
GET /api/actions/:value
PUT /api/actions/:value
DELETE /api/actions/:value
GET /api/courses/options
GET /api/courses
POST /api/courses
GET /api/courses/:value
PUT /api/courses/:value
DELETE /api/courses/:value
GET /api/templates
POST /api/templates
GET /api/templates/:value
PUT /api/templates/:value
DELETE /api/templates/:value
GET /api/schedules
GET /api/schedules/week
POST /api/schedules
POST /api/schedules/copy-last-week
POST /api/schedules/copy-week
DELETE /api/schedules/:value`,
  coach: `GET /api/admin/venues/:value/course-packages
GET /api/coach/course-packages
POST /api/admin/venues/:value/course-packages
POST /api/coach/active-course-package
POST /api/admin/venues/:value/active-course-package
DELETE /api/admin/venues/:value/course-packages/:value2
GET /api/tv/playback-sessions/current
POST /api/tv/course-plan/show
POST /api/tv/playback-sessions/preview
POST /api/tv/playback-sessions/start-from-schedule
GET /api/tv/playback-sessions/:sessionId
POST /api/tv/playback-sessions/:sessionId/start
POST /api/tv/playback-sessions/:sessionId/pause
POST /api/tv/playback-sessions/:sessionId/resume
POST /api/tv/playback-sessions/:sessionId/end
POST /api/tv/playback-sessions/:sessionId/terminate
POST /api/admin/tv-control
POST /api/tv/control`,
  device: `GET /api/admin/venues/:value/screens
GET /api/admin/tv-devices
POST /api/admin/tv-devices/unbind
POST /api/admin/tv-devices/bind
GET /api/tv/screens
POST /api/tv/screens/bind
POST /api/tv/screens/heartbeat
POST /api/tv/screens/pair-bind
POST /api/tv/screens/unbind
POST /api/tv/screens/reassign
POST /api/tv/screens/clear-cache
POST /api/tv/screens/install-package`,
  asset: `POST /api/websimulator/diagnostics
POST /api/tv/diagnostics
GET /api/app-packages
POST /api/app-packages/scan
POST /api/app-packages/upload
GET /api/app-packages/files/:value
HEAD /api/app-packages/files/:value
POST /api/upload/video
POST /api/upload/image
GET /api/media/:value
HEAD /api/media/:value
GET /api/actions/:id/thumbnail
HEAD /api/actions/:id/thumbnail`,
  'tv-api': `GET /api/tv/daily-bundle
GET /api/tv/daily-checksum
GET /api/tv/schedule-bundle`,
  ops: `GET /api/ops/overview
GET /api/ops/mqtt/events
GET /api/ops/tv-diagnostics
GET /api/ops/mqtt/stream`,
  gateway: `OPTIONS *
GET /api/health
GET /api/meta
GET /api/editor/bootstrap`,
};

export const GATEWAY_ROUTES: readonly GatewayRoute[] = Object.freeze(OWNERS.flatMap(owner =>
  definitions[owner].split('\n').map(line => {
    const [method, path] = line.split(' ');
    return Object.freeze({ method, path, owner });
  })));

const exact = new Map(GATEWAY_ROUTES.filter(r => !r.path.includes(':') && r.path !== '*')
  .map(r => [`${r.method} ${r.path}`, r]));
const parameterized = GATEWAY_ROUTES.filter(r => r.path.includes(':')).map(route => ({
  route, segments: route.path.split('/'),
}));

export function resolveGatewayRoute(method: string, pathname: string): GatewayRoute | undefined {
  const direct = exact.get(`${method} ${pathname}`);
  if (direct) return direct;
  if (method === 'OPTIONS') return GATEWAY_ROUTES.find(r => r.method === 'OPTIONS');
  const segments = pathname.split('/');
  return parameterized.find(({ route, segments: pattern }) => route.method === method &&
    pattern.length === segments.length && pattern.every((part, i) =>
      part.startsWith(':') ? segments[i].length > 0 : part === segments[i]))?.route;
}
