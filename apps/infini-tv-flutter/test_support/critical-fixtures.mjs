// Authored literal specifications. No production modules or generated constants are imported.
const base = 'apps/tv-android/app/src/main/java/com/infini/tv/';
const session = { id: 'session-test-a', state: 'RUNNING', version: 2, scheduleId: 'schedule-test-a', courseId: 101, bundleChecksum: 'fixture-bundle-a', serverStartAtMs: 70000, pausedAccumulatedMs: 2000, pausedAtMs: 0, endedAtMs: 0, terminatedAtMs: 0 };
const identity = { accountNamespace: 'venue-test', deviceId: 'TV-TEST-1', screenNumber: 1 };
const source = (path, symbols) => ({ path: base + path, symbols });
const parsing = source('repository/TvScriptRepositoryHttpTransport.java', ['parseCurrentPlaybackSession', 'parsePlaybackSessionSnapshot']);
const currentApi = source('repository/TvScriptRepositoryCoreApi.java', ['loadCurrentPlaybackSession']);
const applying = source('MainActivityScreenPlaybackController.java', ['applyCurrentPlaybackSession', 'applyPlaybackSessionToSchedule', 'updateSessionClock']);
const timing = source('MainActivitySessionInfrastructureController.java', ['correctedServerNowMs', 'currentSessionPlaybackElapsedMs']);
const mqtt = source('mqtt/TvMqttMessageManager.java', ['handleMessage', 'getSubscribedTopics', 'subscribeToControlTopics']);
const caching = source('repository/TvScriptRepositoryMediaCache.java', ['parseResources', 'ensureResourcesCached', 'isCachedResourceValid', 'downloadToFile']);
function exchange(id, method, target, body, status = 200, extraHeaders = {}, requestHeaders = {}) {
  const headers = { Host: 'fixture.invalid', Accept: 'application/json', 'X-Infini-Client': 'tv-android', 'X-Infini-App-Version': 'fixture-1', ...requestHeaders };
  const responseHeaders = { 'Content-Type': 'application/json', ...extraHeaders };
  const bodyText = typeof body === 'string' ? body : JSON.stringify(body);
  const lines = h => Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  return { id, request: { method, target, headers, bodyText: '', raw: `${method} ${target} HTTP/1.1\r\n${lines(headers)}\r\n\r\n` },
    response: { status, headers: responseHeaders, bodyText, raw: `HTTP/1.1 ${status} Fixture\r\n${lines(responseHeaders)}\r\n\r\n${bodyText}` },
    transport: { origin: 'https://fixture.invalid', delivery: 'in-process-raw-response; no DNS or network', ignoredTransportHeaders: ['Connection', 'Accept-Encoding', 'User-Agent'], apiBasePath: '/infini/api' } };
}
const current = (id, body, screen = 1) => exchange(id, 'GET', `/infini/api/tv/playback-sessions/current?accountNamespace=venue-test&deviceId=TV-TEST-1&screenNumber=${screen}`, body);
const expected = (orderedEffects, counts, extra = {}) => ({ orderedEffects, counts, forbiddenEffects: ['remoteVideoPlayback', 'productionNetwork', 'unlistedBusinessEffect'], ...extra });
const fixture = (caseId, boundary, sources, variants, pendingEvidence = []) => ({ schemaVersion: 1, caseId, status: 'specified-not-run', oracle: 'authored-literal-specification', reviewer: null, boundary, sources, variants, pendingEvidence, comparison: { orderedEffects: 'exact order at stated boundary; internal UI calls are outside boundary', normalizationWhitelist: [], unspecifiedFields: 'not permission to ignore a captured business field' } });

export function buildCriticalFixtures() {
  const result = [];
  const wrapped = { ...session, sessionId: 'session-test-a' };
  delete wrapped.id;
  result.push(fixture('HTTP-02', 'repository.loadCurrentPlaybackSession -> transport DTO; no runtime apply', [parsing, currentApi], [
    { id: 'top-level-id', input: { ...identity, requestStartedElapsedRealtimeMs: 1000, responseReceivedElapsedRealtimeMs: 1200 }, http: [current('current-1', { serverNowMs: 100000, session })], expected: expected(['HTTP current-1', 'RETURN DTO'], { http: 1, playerStart: 0, download: 0 }, { dto: { serverNowMs: 100000, session, requestStartedElapsedRealtimeMs: 1000, responseReceivedElapsedRealtimeMs: 1200 } }) },
    { id: 'data-wrapper-sessionId', input: { ...identity, requestStartedElapsedRealtimeMs: 1000, responseReceivedElapsedRealtimeMs: 1200 }, http: [current('current-1', { data: { serverNowMs: 100000, session: wrapped } })], expected: expected(['HTTP current-1', 'RETURN DTO'], { http: 1, playerStart: 0, download: 0 }, { dto: { serverNowMs: 100000, session, requestStartedElapsedRealtimeMs: 1000, responseReceivedElapsedRealtimeMs: 1200 } }) }
  ], ['Missing-field, top-level-precedence, null and invalid JSON variants remain inventory; no Java parser executed']));

  result.push(fixture('MQTT-01', 'connected manager subscribeToControlTopics with recording SDK', [mqtt], [
    { id: 'bound', input: { accountBound: true, accountNamespace: ' Venue-Test ', connected: true }, http: [], notApplicable: ['HTTP', 'files', 'player'], expected: expected([{ subscribe: 'infini/tv/control/venue-test', qos: 1 }, { subscribe: 'infini/tv/session/venue-test', qos: 1 }], { subscribe: 2, publish: 0, http: 0, playerStart: 0 }, { forbiddenSubscriptions: ['#', '+', 'infini/tv/#', 'infini/tv/pairing'] }) },
    { id: 'unbound', input: { accountBound: false, accountNamespace: '', connected: true }, http: [], notApplicable: ['HTTP', 'files', 'player'], expected: expected([{ subscribe: 'infini/tv/control/__unbound__', qos: 1 }, { subscribe: 'infini/tv/session/__unbound__', qos: 1 }], { subscribe: 2, publish: 0, http: 0, playerStart: 0 }, { forbiddenSubscriptions: ['#', '+', 'infini/tv/#', 'infini/tv/pairing'] }) }
  ]));
  const messages = [
    ['refresh_checksum', {}, 'onRefreshRequested', [], []],
    ['assign_screen', { deviceId: 'TV-TEST-1', screenNumber: 1 }, 'onAssignScreenRequested', ['TV-TEST-1', 1, 'venue-test'], ['', 0, '']],
    ['unbind_screen', { deviceId: 'TV-TEST-1' }, 'onUnbindScreenRequested', ['TV-TEST-1'], ['']],
    ['venue_deleted', { deviceId: 'TV-TEST-1' }, 'onUnbindScreenRequested', ['TV-TEST-1'], ['']],
    ['clear_cache', { deviceId: 'TV-TEST-1' }, 'onClearCacheRequested', ['TV-TEST-1'], ['']],
    ['install_app_update', { deviceId: 'TV-TEST-1', screenNumber: 1, packageId: 'pkg-test', version: 'fixture-2', downloadUrl: 'https://fixture.invalid/app.apk', checksum: 'fixture-apk' }, 'onInstallAppUpdateRequested', ['TV-TEST-1', 1, 'pkg-test', 'fixture-2', 'https://fixture.invalid/app.apk', 'fixture-apk'], ['', 0, '', '', '', '']],
    ['session_updated', { sessionId: 'session-test-a', version: 2, state: 'RUNNING', serverNowMs: 100000 }, 'onPlaybackSessionUpdated', ['session-test-a', 2, 'RUNNING', 100000], ['', 0, '', 0]],
    ['show_course_plan', { scheduleId: 's1', courseId: 101, courseName: 'Fixture', playbackSessionId: 'ps1', coursePlan: { pods: [] } }, 'onShowCoursePlanRequested', ['s1', 101, 'Fixture', 'ps1', { pods: [] }], ['', 0, '', '', null]],
    ['preview_course', { scheduleId: 's1', courseId: 101, scheduledStartAtMs: 60000, playbackSessionId: 'ps1', bundleChecksum: 'sum1' }, 'onPreviewCourseRequested', ['s1', 101, 60000, 'ps1', 'sum1'], ['', 0, 0, '', '']],
    ['start_course', { scheduleId: 's1', courseId: 101, scheduledStartAtMs: 60000, playbackStartAtMs: 70000, serverNowMs: 100000, playbackSessionId: 'ps1', bundleChecksum: 'sum1' }, 'onStartCourseRequested', ['s1', 101, 60000, 70000, 100000, 'ps1', 'sum1'], ['', 0, 0, 0, 0, '', '']],
    ['pause_course', { scheduleId: 's1', courseId: 101, pausedAtMs: 90000, playbackSessionId: 'ps1' }, 'onPauseCourseRequested', ['s1', 101, 90000, 'ps1'], ['', 0, 0, '']],
    ['resume_course', { scheduleId: 's1', courseId: 101, resumedAtMs: 95000, playbackSessionId: 'ps1' }, 'onResumeCourseRequested', ['s1', 101, 95000, 'ps1'], ['', 0, 0, '']],
    ['terminate_course', { scheduleId: 's1', courseId: 101, playbackSessionId: 'ps1' }, 'onTerminateCourseRequested', ['s1', 101, 'ps1'], ['', 0, '']]
  ];
  result.push(fixture('MQTT-04', 'legacy MQTT parser -> recording listener ONLY, not business execution', [mqtt], messages.flatMap(([type, fields, callback, args, defaults]) => [
    { id: `${type}-valid`, input: { accountBound: true, accountNamespace: 'venue-test' }, mqtt: [{ topic: 'infini/tv/control/venue-test', qos: 1, retain: false, payload: JSON.stringify({ type, venueId: 'venue-test', ...fields }) }], http: [], expected: expected([{ callback, args }], { listenerCallbacks: 1, http: 0, playerStart: 0, install: 0 }) },
    { id: `${type}-missing-fields`, input: { accountBound: true, accountNamespace: 'venue-test' }, mqtt: [{ topic: 'infini/tv/control/venue-test', qos: 1, retain: false, payload: JSON.stringify({ type }) }], http: [], expected: expected([{ callback, args: defaults }], { listenerCallbacks: 1, http: 0, playerStart: 0, install: 0 }), observation: 'Legacy parser invokes listener with opt* defaults (topic supplies scope). Not proof of safe business validation.' }
  ]), ['Business validation of malformed/missing identities must be separately implemented and tested; parser callback is not authorization', 'QoS/retain are incoming fixture delivery settings, not a claim about server publish QoS']));

  result.push(fixture('SESSION-01', 'current reconcile -> recording playback/heartbeat ports; preloaded schedule; HTTP current only', [currentApi, parsing, applying, timing], [
    { id: 'running-cache-ready', input: { identity, syncInProgress: false, selectorVisible: false, activePlaybackSessionVersion: 0, resourceCacheDirty: false, syncedSchedule: { id: 'schedule-test-a', courseId: 101, contentChecksum: 'fixture-bundle-a', playableLocalMedia: ['/fixture/cache/a.mp4'] }, clock: { requestStarted: 1000, responseReceived: 1200, applyAt: 1200 }, event: { type: 'session_updated', sessionId: 'session-test-a', version: 2 } },
      http: [current('current-1', { serverNowMs: 100000, session })],
      expected: expected(['HTTP current-1', 'CLOCK base(server=100000,elapsed=1100)', 'CLEAR pending session/terminal', 'RESOLVE cached schedule schedule-test-a', 'APPLY session fields', 'RESET audio cues', 'RESET playback caches', 'REFRESH playback at elapsed=28100', 'REMOVE playbackTicker', 'SCHEDULE playbackTicker once', 'DISPATCH heartbeat once'], { http: 1, mp4Get: 0, playbackRefresh: 1, tickerScheduled: 1, heartbeatDispatch: 1 }, { state: { sessionId: 'session-test-a', version: 2, playbackState: 'RUNNING', previewMode: false, playbackPaused: false, playbackLoopRunning: true, frozenElapsedMs: 28100, pendingSessionApplyAfterSync: false } }) }
  ], ['Full preview/pause/resume/missing-resource matrix remains inventory', 'Heartbeat is a recording port here; real heartbeat request/body smoke not executed']));

  const terminated = { ...session, version: 3, state: 'TERMINATED', terminatedAtMs: 101000 };
  result.push(fixture('SESSION-03', 'applyCurrentPlaybackSession while syncing; terminal before subsequent sync reconciliation', [parsing, applying, source('MainActivityRemotePlaybackController.java', ['terminateCourseFromRemote']), timing], [
    { id: 'terminal-before-sync-completes', input: { identity, syncInProgress: true, pendingSessionApplyAfterSync: true, pendingTerminalSessionApply: false, activePlaybackSessionId: '', activePlaybackSessionVersion: 0, events: [{ at: 1200, action: 'deliver current-1' }, { at: 2000, action: 'sync completes and requests current-2' }, { at: 2200, action: 'deliver current-2' }] },
      http: [current('current-1', { serverNowMs: 101000, session: terminated }), current('current-2', { serverNowMs: 102000, session: terminated })],
      expected: expected(['HTTP current-1', 'UPDATE clock', 'CLEAR pending session/terminal', 'APPLY TERMINATED version=3', 'RETURN to schedule', 'SYNC completed', 'HTTP current-2', 'UPDATE clock', 'CLEAR pending session/terminal', 'APPLY TERMINATED version=3', 'RETURN to schedule'], { http: 2, playbackRefresh: 0, playerStart: 0, resolveSchedule: 0 }, { state: { pendingSessionApplyAfterSync: false, pendingTerminalSessionApply: false, surface: 'schedule' } }) }
  ], ['Late onPrepared/download callback generation guard is not proven by this variant; requires baseline device/adapter and candidate race test', 'RETURN to schedule is a boundary port; its internal UI/render cleanup is not tested here']));

  result.push(fixture('TIME-01', 'updateSessionClock and currentSessionPlaybackElapsedMs after raw current parsing', [parsing, currentApi, applying, timing], [1, 3, 5].map((screen, i) => ({
    id: `physical-screen-${screen}`, input: { identity: { ...identity, screenNumber: screen }, wallClockMs: [1000, 9999999, 4321000][i], requestStartedElapsedRealtimeMs: 1000, responseReceivedElapsedRealtimeMs: 1200, sampleAtElapsedRealtimeMs: [1200, 2000] }, http: [current('current-1', { serverNowMs: 100000, session }, screen)],
    expected: expected(['HTTP current-1', 'SET clock base(server=100000,elapsed=1100)', 'READ elapsed at 1200', 'READ elapsed at 2000'], { http: 1, clockUpdates: 1, playerStart: 0 }, { samples: [{ elapsedRealtimeMs: 1200, correctedServerNowMs: 100100, playbackElapsedMs: 28100 }, { elapsedRealtimeMs: 2000, correctedServerNowMs: 100900, playbackElapsedMs: 28900 }] })
  })), ['Multi-device playback skew still requires actual boxes; these are arithmetic fixtures only']));
  result.push(fixture('TIME-02', 'same calibrated session; jump only wall clock between samples', [parsing, applying, timing], [
    { id: 'wall-clock-jump', input: { identity, requestStartedElapsedRealtimeMs: 1000, responseReceivedElapsedRealtimeMs: 1200, samples: [{ monotonic: 1200, wall: 100000 }, { monotonic: 2000, wall: 999999999 }] }, http: [current('current-1', { serverNowMs: 100000, session })], expected: expected(['HTTP current-1', 'SET clock base(server=100000,elapsed=1100)', 'READ elapsed=28100', 'CHANGE wall clock only', 'READ elapsed=28900'], { http: 1, clockUpdates: 1, playerStart: 0 }, { elapsedMs: [28100, 28900], deltaMs: 800 }) }
  ], ['Changing real Android system time during playback remains device-not-run']));

  const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const resource = { key: 'media-a', url: 'https://fixture.invalid/media/a.mp4', filename: 'a.mp4', extension: 'mp4', actionName: 'Fixture action', checksum: hash, sizeBytes: 3 };
  const file = `/fixture/cache/${hash}.mp4`;
  result.push(fixture('CACHE-01', 'parseResources + ensureResourcesCached twice; listener=null; cache only (not decoder)', [caching, source('repository/TvScriptRepositoryTypes.java', ['CachedResource.cacheKey'])], [
    { id: 'valid-file-reused', input: { resources: [resource], calls: 2, listener: null }, files: [{ path: file, contentBase64: 'YWJj', sizeBytes: 3, readable: true, exists: true }], http: [],
      expected: expected(['VALIDATE existing size and SHA256', 'RETURN localMediaMap', 'VALIDATE existing size and SHA256', 'RETURN localMediaMap'], { http: 0, mp4Get: 0, writes: 0, deletes: 0, playerStart: 0 }, { returns: [{ 'https://fixture.invalid/media/a.mp4': file }, { 'https://fixture.invalid/media/a.mp4': file }] }) }
  ], ['The three-byte abc file tests cache integrity only, not a playable MP4', 'Preview/start integration request delta and concurrent use require paired adapter/device evidence']));
  const mediaHeaders = { 'X-Infini-Media-Intent': 'cache', 'X-Infini-Device-Id': 'TV-TEST-1', 'X-Infini-Screen-Number': '1', 'X-Infini-Media-Checksum': hash, 'X-Infini-App-Version': 'fixture-1' };
  const media = (id, status, body, headers = {}) => {
    const e = exchange(id, 'GET', '/media/a.mp4', body, status, headers, mediaHeaders);
    // DOWNLOAD_HTTP_CLIENT does not use ApiClient's JSON headers.
    delete e.request.headers.Accept;
    delete e.request.headers['X-Infini-Client'];
    e.request.raw = `GET /media/a.mp4 HTTP/1.1\r\n${Object.entries(e.request.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`;
    return e;
  };
  result.push(fixture('CACHE-05', 'ensureResourcesCached -> raw download HTTP -> temp file -> validate; one URL candidate', [caching, source('repository/MediaDownloadRetryPolicy.java', ['isRetryableStatus', 'delayMs']), source('repository/MediaDownloadRequestHeaders.java', ['create'])], [
    { id: '429-503-success', input: { resources: [resource], identity, appVersion: 'fixture-1', listener: null, candidateUrls: ['https://fixture.invalid/media/a.mp4'], clock: 'recording sleeper; no real delay' }, files: [{ path: file, exists: false }, { path: file + '.download', exists: false }], http: [media('get-1', 429, '', { 'Retry-After': '5' }), media('get-2', 503, ''), media('get-3', 200, 'abc', { 'Content-Type': 'video/mp4' })],
      expected: expected(['HTTP get-1', 'SLEEP 5000ms', 'HTTP get-2', 'SLEEP 2000ms', 'HTTP get-3', `WRITE ${file}.download bytes=3`, `RENAME ${file}.download -> ${file}`, 'VALIDATE size=3 and SHA256', 'RETURN localMediaMap'], { http: 3, sleeps: 2, writes: 1, renames: 1, diagnosticReports: 0, playerStart: 0 }, { sleepMs: [5000, 2000], localMediaMap: { 'https://fixture.invalid/media/a.mp4': file } }) },
    { id: 'permanent-404', input: { resources: [resource], identity, appVersion: 'fixture-1', listener: null, candidateUrls: ['https://fixture.invalid/media/a.mp4'] }, files: [{ path: file, exists: false }], http: [media('get-1', 404, '')], expected: expected(['HTTP get-1', 'REPORT DOWNLOAD_ERROR code=DOWNLOAD_FAILED', 'THROW IOException'], { http: 1, sleeps: 0, writes: 0, renames: 0, diagnosticReports: 1, playerStart: 0 }, { finalFileExists: false }) },
    { id: 'retry-exhausted-503', input: { resources: [resource], identity, appVersion: 'fixture-1', listener: null, candidateUrls: ['https://fixture.invalid/media/a.mp4'] }, files: [{ path: file, exists: false }], http: [media('get-1', 503, ''), media('get-2', 503, ''), media('get-3', 503, '')], expected: expected(['HTTP get-1', 'SLEEP 1000ms', 'HTTP get-2', 'SLEEP 2000ms', 'HTTP get-3', 'REPORT DOWNLOAD_ERROR code=DOWNLOAD_FAILED', 'THROW IOException'], { http: 3, sleeps: 2, writes: 0, renames: 0, diagnosticReports: 1, playerStart: 0 }, { sleepMs: [1000, 2000], finalFileExists: false }) }
  ], ['Disk-full/cancel/partial-read temporary-file cleanup not proven; old implementation can retain .download after final IOException', 'Legacy validates checksum AFTER rename; requirement to validate before exposing playable target needs approved deviation and race tests', 'HTTP library internal retry behavior requires real OkHttp smoke, not this raw-response schedule']));
  return result;
}
