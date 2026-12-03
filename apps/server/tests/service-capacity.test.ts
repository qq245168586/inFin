import { describe, expect, test } from 'vitest';
import { validatePgConfig } from '../src/data/postgres/config.js';
import { DATABASE_OWNERS, SERVICE_NAMES, loadOwnerProcessConfig, type ServiceName } from '../src/services/service-runtime/config.js';
import { loadCoachPublisherConfig } from '../src/services/coach-control/publisher-config.js';
import { loadGatewayConfig, OWNER_ORIGIN_ENV } from '../src/services/compat-gateway/config.js';

function ownerEnv(name: ServiceName = 'coach'): NodeJS.ProcessEnv {
  return {
    INFINI_SERVICE_NAME: name, INFINI_SERVICE_BIND_HOST: '127.0.0.1', INFINI_SERVICE_PORT: '4412',
    INFINI_PUBLIC_ORIGIN: 'https://capacity.example', INFINI_INTERNAL_TOKEN: 'capacity-test-only-internal-token-12345678',
    INFINI_DB_HOST: '/capacity-test-no-connection', INFINI_DB_PORT: '5432', INFINI_DB_NAME: `infini_${name}`,
    INFINI_DB_USER: `infini_${name}`, INFINI_DB_PASSWORD: 'capacity-test-only-password',
  };
}

function publisherEnv(): NodeJS.ProcessEnv {
  return {
    ...ownerEnv(), INFINI_COACH_PUBLISHER_MODE: 'sole-publisher-no-automatic-failover',
    INFINI_COACH_BROKER_AUTHORITY: 'exclusive-rights-externally-verified', INFINI_COACH_DEVICE_DISPATCH: '1',
    INFINI_COACH_PUBLISHER_ID: 'capacity-fixture', INFINI_COACH_MQTT_CLIENT_ID: 'capacity-fixture',
    MQTT_URL: 'mqtts://capacity.example:8883', MQTT_USERNAME: 'capacity-fixture', MQTT_PASSWORD: 'capacity-test-only-password',
  };
}

describe('explicit database pool configuration / no connections opened', () => {
  test.each(DATABASE_OWNERS)('%s keeps default five and forwards explicit pool size to pg', name => {
    expect(loadOwnerProcessConfig(ownerEnv(name)).pg?.connectionLimit).toBe(5);
    for (const size of [1, 2, 7, 2147483647]) {
      const config = loadOwnerProcessConfig({ ...ownerEnv(name), INFINI_DB_POOL_SIZE: String(size) });
      expect(config.pg?.connectionLimit).toBe(size);
      expect(validatePgConfig(config.pg!).poolOptions.max).toBe(size);
    }
  });

  test('publisher uses the same pool setting and preserves its separate concurrency option', () => {
    const defaults = loadCoachPublisherConfig(publisherEnv());
    expect(defaults.pg.connectionLimit).toBe(5);
    expect(defaults.publisher.maxConcurrentVenues).toBe(4);
    for (const size of [1, 2, 7, 2147483647]) {
      const env = { ...publisherEnv(), INFINI_DB_POOL_SIZE: String(size), INFINI_COACH_PUBLISHER_CONCURRENCY: '1' };
      const config = loadCoachPublisherConfig(env);
      expect(config.pg.connectionLimit).toBe(size);
      expect(validatePgConfig(config.pg).poolOptions.max).toBe(size);
      expect(loadOwnerProcessConfig(env).pg?.connectionLimit).toBe(size);
      expect(config.publisher.maxConcurrentVenues).toBe(1);
    }
    // Pool capacity does not silently rewrite the separately configured workload concurrency.
    expect(loadCoachPublisherConfig({ ...publisherEnv(), INFINI_DB_POOL_SIZE: '2' }).publisher.maxConcurrentVenues).toBe(4);
  });

  test.each(['', ' ', '0', '-1', '+2', '1.5', '1e2', '0x10', 'NaN', 'Infinity', '2x', '2 ', '\n2', '2147483648', '9007199254740993'])
    ('rejects malformed/out-of-range pool size %j in all database startup loaders', value => {
      for (const owner of DATABASE_OWNERS) {
        expect(() => loadOwnerProcessConfig({ ...ownerEnv(owner), INFINI_DB_POOL_SIZE: value })).toThrow('INFINI_DB_POOL_SIZE');
      }
      expect(() => loadCoachPublisherConfig({ ...publisherEnv(), INFINI_DB_POOL_SIZE: value })).toThrow('INFINI_DB_POOL_SIZE');
    });

  test.each(['tv-api', 'ops'] as const)('%s remains database-free even with inherited database variables', name => {
    expect(loadOwnerProcessConfig({ ...ownerEnv(name), INFINI_DB_POOL_SIZE: 'invalid-unused' }).pg).toBeUndefined();
  });

  test.each(['0', '-1', '1.5', '33', ''])('existing publisher concurrency rejects %j independently', value => {
    expect(() => loadCoachPublisherConfig({ ...publisherEnv(), INFINI_COACH_PUBLISHER_CONCURRENCY: value }))
      .toThrow('INFINI_COACH_PUBLISHER_CONCURRENCY');
  });
});

describe('nine-process connection budget / configuration arithmetic, not load acceptance', () => {
  function budget(sizes: Partial<Record<ServiceName | 'publisher', number>> = {}) {
    const owners = SERVICE_NAMES.map(name => loadOwnerProcessConfig({ ...ownerEnv(name),
      ...(sizes[name] === undefined ? {} : { INFINI_DB_POOL_SIZE: String(sizes[name]) }) }));
    const publisher = loadCoachPublisherConfig({ ...publisherEnv(),
      ...(sizes.publisher === undefined ? {} : { INFINI_DB_POOL_SIZE: String(sizes.publisher) }) });
    const gateway = loadGatewayConfig({ INFINI_GATEWAY_HOST: '127.0.0.1', INFINI_GATEWAY_PORT: '4417',
      INFINI_GATEWAY_PUBLIC_ORIGIN: 'https://capacity.example',
      ...Object.fromEntries(Object.values(OWNER_ORIGIN_ENV).map((key, index) => [key, `http://127.0.0.1:${4410 + index}`])) });
    expect('pg' in gateway).toBe(false);
    expect(owners).toHaveLength(7);
    expect(owners.filter(owner => owner.pg)).toHaveLength(5);
    const ownerPools = owners.reduce((sum, owner) => sum + (owner.pg ? validatePgConfig(owner.pg).poolOptions.max! : 0), 0);
    const publisherPool = validatePgConfig(publisher.pg).poolOptions.max!;
    // publisher-main also holds one dedicated pg.Client for its session authority lock.
    const authorityConnection = 1;
    return { nodeProcesses: owners.length + 2, ownerPools, publisherPool, authorityConnection,
      total: ownerPools + publisherPool + authorityConnection };
  }

  test('default single stack is 31, not 7 pools or a second HTTP publisher listener', () => {
    expect(budget()).toEqual({ nodeProcesses: 9, ownerPools: 25, publisherPool: 5, authorityConnection: 1, total: 31 });
  });

  test('explicit example lowers the connection ceiling to 19 without changing service topology', () => {
    expect(budget({ platform: 5, course: 3, coach: 3, device: 3, asset: 2, publisher: 2 }))
      .toEqual({ nodeProcesses: 9, ownerPools: 16, publisherPool: 2, authorityConnection: 1, total: 19 });
  });

  test('two overlapping default owner stacks plus one publisher exceed a 50-slot instance reserve', () => {
    const single = budget(), normalSlots = 50 - 3;
    expect(single.total).toBeLessThan(normalSlots);
    expect(2 * single.ownerPools + single.publisherPool + single.authorityConnection).toBe(56);
    expect(2 * single.ownerPools + single.publisherPool + single.authorityConnection).toBeGreaterThan(normalSlots);
  });
});
