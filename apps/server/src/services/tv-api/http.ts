import type { OwnerHttpHandler } from '../service-runtime/host.js';
import type { IdentityPort } from '../service-runtime/identity.js';
import { authenticateOwnerRequest } from '../service-runtime/identity.js';
import { sendJson } from '../../utils/http.js';
import { TvBundleService } from './service.js';

/** Old devices read bundles anonymously; explicit browser sessions still keep their own checks. */
export function createTvApiHttpHandler(service: TvBundleService, identity: IdentityPort): OwnerHttpHandler {
  return async (request, response, url) => {
    if (request.method !== 'GET' || !['/api/tv/daily-bundle', '/api/tv/daily-checksum', '/api/tv/schedule-bundle'].includes(url.pathname)) return false;
    const auth = await authenticateOwnerRequest(request, response, url, identity, 'optional');
    if (auth.handled === true) return true;
    if (url.pathname === '/api/tv/schedule-bundle') {
      const bundle = await service.schedule(url.searchParams.get('scheduleId') || '');
      sendJson(response, bundle ? 200 : 404, bundle || { message: '未找到对应的课程排课。' }); return true;
    }
    const input = Object.fromEntries(['date', 'timeZone', 'accountNamespace', 'deviceId', 'screenNumber']
      .map(name => [name, url.searchParams.get(name) || '']));
    sendJson(response, 200, url.pathname.endsWith('daily-checksum') ? await service.checksum(input) : await service.daily(input));
    return true;
  };
}
