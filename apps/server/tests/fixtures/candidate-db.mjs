import { createHash, randomUUID } from 'node:crypto';

// Independent runtime seed: never import the production store or legacy fixtures.
export function candidateFixture() {
  const credentials = { username: `candidate-${randomUUID()}`, password: randomUUID() };
  const state = Object.fromEntries([
    'media', 'appPackages', 'coursePackages', 'actionTypes', 'lessonTypes', 'actions',
    'courses', 'templates', 'schedules', 'tvScreens', 'playbackSessions', 'venues', 'authSessions'
  ].map(key => [key, []]));
  state.users = [{ id: 1, username: credentials.username, nickname: 'Candidate E2E',
    passwordDigest: createHash('md5').update(credentials.password).digest('hex'), passwordPlain: '',
    role: 'superadmin', userType: 'CONSOLE', accountNamespace: 'candidate-e2e',
    allowedClients: ['coach-web', 'editor-web'], coursePackageIds: [],
    createTime: new Date().toISOString(), lastLoginTime: null }];
  return { credentials, state };
}
