// Matches utils/http.ts sendNoContent. Do not reflect requested origins/headers,
// add PATCH, or enable credentials without a separately reviewed policy change.
export const LEGACY_CORS_HEADERS = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Content-Type, Authorization',
  'access-control-allow-methods': 'GET,HEAD,POST,PUT,DELETE,OPTIONS',
});
