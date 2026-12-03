/** Private owner RPC routes. They are deliberately absent from the public gateway. */
export const INTERNAL_AUTH_HEADER = 'x-infini-service-token';
export const PLATFORM_RPC = Object.freeze({
  identity: '/internal/platform/identity',
  login: '/internal/platform/session/login',
  resolve: '/internal/platform/session/resolve',
  logout: '/internal/platform/session/logout',
  venue: '/internal/platform/venues/read',
});
