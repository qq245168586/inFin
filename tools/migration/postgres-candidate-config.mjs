import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOMAINS, OWNERS } from './postgres-deployment/schema-manifest.mjs';

const DIRECTORY_KEYS = ['media', 'package', 'diagnostics', 'ops', 'backup'];
const check = (ok, label) => { if (!ok) throw new Error(`Candidate configuration refused: ${label}`); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const secret = (value, label) => {
  check(typeof value === 'string' && value.trim() && !/[\0\r]/.test(value)
    && !/REDACTED_CONFIGURE_LOCALLY|placeholder|change.?me|replace.?me/i.test(value), label);
  return value;
};
const port = (value, label) => { check(Number.isInteger(value) && value > 0 && value <= 65535, label); return String(value); };
const identifier = (value, label) => {
  check(typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value), label); return value;
};
const envOwner = name => name.replaceAll('-', '_').toUpperCase();
const overlaps = (a, b) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/');

function absolute(value, label) {
  check(typeof value === 'string' && value.startsWith('/') && /^[A-Za-z0-9_./ -]+$/.test(value)
    && !value.split('/').some(part => part === '.' || part === '..') && path.resolve(value) !== '/', label);
  return path.resolve(value);
}
// Resolve even not-yet-created paths through the closest existing ancestor.
async function canonical(value) {
  try {
    const real = await fs.realpath(value);
    check((await fs.stat(real)).isDirectory(), 'directory path required');
    return real;
  }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Candidate configuration refused: path inspection');
    try { await fs.lstat(value); check(false, 'dangling symlink'); }
    catch (inspection) { if (inspection.code !== 'ENOENT') throw inspection; }
    const parent = path.dirname(value);
    check(parent !== value, 'path inspection');
    return path.join(await canonical(parent), path.basename(value));
  }
}
async function paths(input) {
  check(object(input.directories), 'directories required');
  check(Array.isArray(input.liveDataRoots) && input.liveDataRoots.length > 0, 'explicit liveDataRoots inventory required');
  const source = input.effectiveEnv;
  const inheritedRoots = ['INFINI_DATA_ROOT', 'INFINI_ASSET_MEDIA_ROOT', 'INFINI_ASSET_PACKAGE_ROOT',
    'INFINI_DIAGNOSTIC_ROOT', 'INFINI_POSTGRES_BACKUP_ROOT'].flatMap(k => source[k] ? [source[k]] : []);
  const live = [...new Set([...input.liveDataRoots, ...inheritedRoots].map(p => absolute(p, 'live root')))];
  const artifactRoot = absolute(input.artifactRoot, 'artifactRoot');
  const configRoot = absolute(input.configRoot ?? '/etc/infini/pg-candidate', 'configRoot');
  const resolvedLive = await Promise.all(live.map(canonical));
  const resolvedArtifact = await canonical(artifactRoot), resolvedConfig = await canonical(configRoot);
  const directories = {};
  const resolvedDirectories = [];
  for (const key of DIRECTORY_KEYS) {
    directories[key] = absolute(input.directories[key], `directory ${key}`);
    const resolved = await canonical(directories[key]);
    for (const protectedRoot of [...resolvedLive, resolvedArtifact, resolvedConfig, ...resolvedDirectories]) {
      check(!overlaps(resolved, protectedRoot), `directory overlap: ${key}`);
    }
    resolvedDirectories.push(resolved);
    check(!['/etc', '/usr', '/bin', '/sbin', '/dev', '/proc', '/sys'].some(p => overlaps(p, directories[key])), 'system directory');
  }
  check(!resolvedLive.some(p => overlaps(p, resolvedConfig)) && !overlaps(resolvedConfig, resolvedArtifact), 'configRoot overlap');
  return { live, artifactRoot, configRoot, directories };
}
function database(config, name) {
  check(object(config), `database ${name}`);
  const host = secret(config.host, `database host ${name}`);
  const user = identifier(config.user, `database user ${name}`);
  check(!['postgres', 'root'].includes(user.toLowerCase()), `administrative role ${name}`);
  check(!config.allowInsecureLoopback, `insecure database ${name}`);
  const result = { INFINI_DB_HOST: host, INFINI_DB_PORT: port(config.port, `database port ${name}`),
    INFINI_DB_NAME: identifier(config.database, `database name ${name}`), INFINI_DB_USER: user,
    INFINI_DB_PASSWORD: secret(config.password, `database password ${name}`), INFINI_DB_POOL_SIZE: '2' };
  if (host.startsWith('/')) {
    absolute(host, 'database socket'); check(!config.tls, 'socket TLS');
  } else {
    check(object(config.tls), `database TLS ${name}`);
    result.INFINI_DB_TLS_CA = secret(config.tls.ca, `database CA ${name}`);
  }
  return result;
}
function keyPair(credentials, source, prefix) {
  let hex = source[`${prefix}_KEY_HEX`], id = source[`${prefix}_KEY_ID`];
  if (credentials.keyBase64 !== undefined) {
    check(typeof credentials.keyBase64 === 'string', 'import key');
    const bytes = Buffer.from(credentials.keyBase64, 'base64');
    check(bytes.length === 32 && bytes.toString('base64') === credentials.keyBase64, 'import key');
    const imported = bytes.toString('hex');
    check(hex === undefined || hex.toLowerCase() === imported, 'import key mismatch');
    check(id === undefined || id === credentials.keyId, 'import key ID mismatch');
    hex = imported; id = credentials.keyId;
  }
  check(typeof hex === 'string' && /^[a-f0-9]{64}$/i.test(hex), `${prefix} key`);
  check(typeof id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(id), `${prefix} key ID`);
  secret(id, `${prefix} key ID`);
  return { [`${prefix}_KEY_HEX`]: hex, [`${prefix}_KEY_ID`]: id };
}
// Keep validation aligned with asset-registry/configuredOss; parity-tested against that loader.
function ossEnvironment(source) {
  const required = ['OSS_ACCESS_KEY_ID', 'OSS_ACCESS_KEY_SECRET', 'OSS_BUCKET', 'OSS_ENDPOINT', 'OSS_PUBLIC_BASE_URL'];
  for (const key of required) check(typeof source[key] === 'string' && source[key].trim(), `required ${key}`);
  const env = Object.fromEntries([...required, 'OSS_OBJECT_PREFIX'].filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  check(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.OSS_BUCKET.trim()), 'OSS_BUCKET');
  const urls = [];
  for (const key of ['OSS_ENDPOINT', 'OSS_PUBLIC_BASE_URL']) {
    let url;
    try { url = new URL(env[key]); } catch { check(false, `invalid ${key}`); }
    check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash, `HTTPS ${key}`);
    urls.push(url);
  }
  check(urls[0].pathname === '/' && !urls[0].port, 'OSS_ENDPOINT origin');
  const prefix = (env.OSS_OBJECT_PREFIX || '').replace(/^\/+|\/+$/g, '');
  check(!prefix.split('/').some(part => ['.', '..'].includes(part)) && !/[\x00-\x1f\\]/.test(prefix), 'OSS_OBJECT_PREFIX');
  return env;
}
// EnvironmentFile syntax, not a shell script. Dollar signs are literal here.
export function serializeEnvironment(env) {
  return Object.entries(env).map(([key, value]) => {
    check(/^[A-Z][A-Z0-9_]*$/.test(key) && typeof value === 'string' && !/[\0\r]/.test(value), 'environment encoding');
    return `${key}="${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  }).join('\n') + '\n';
}
// Only word-parsed directives unquote values. Scalar path directives take the literal path.
const unitWord = value => `"${value}"`;
function unit(name, user, layout) {
  const { artifactRoot, configRoot, directories: d, live } = layout;
  const entry = name === 'gateway' ? 'compat-gateway/main.js' : name === 'publisher' ? 'coach-control/publisher-main.js' : 'service-runtime/main.js';
  const writes = name === 'asset' ? [d.media, d.package, d.diagnostics] : name === 'ops' ? [d.ops, d.diagnostics] : [];
  return `[Unit]\nDescription=Infini PG candidate ${name}\nAfter=network-online.target\n`
    + (name === 'publisher' ? `ConditionPathExists=${configRoot}/open-writes-authorized\n` : '')
    + `\n[Service]\nType=simple\nUser=${user}\nGroup=${user}\nWorkingDirectory=${artifactRoot}/apps/server\n`
    + (DOMAINS.includes(name) || name === 'publisher' ? 'SupplementaryGroups=infini_pg_verify\n' : '')
    + `EnvironmentFile=${configRoot}/env/${name}.env\n`
    + `ExecStart=/usr/bin/node ${unitWord(`${artifactRoot}/apps/server/dist/services/${entry}`)}\n`
    + `Restart=${name === 'publisher' ? 'no' : 'on-failure'}\nRestartSec=5\nTimeoutStopSec=30\nKillSignal=SIGTERM\n`
    + 'NoNewPrivileges=true\nPrivateTmp=true\nProtectSystem=strict\nProtectHome=true\nUMask=0077\n'
    + `ReadOnlyPaths=${[artifactRoot, configRoot, d.backup, ...live].map(unitWord).join(' ')}\n`
    + (writes.length ? `ReadWritePaths=${writes.map(unitWord).join(' ')}\n` : '');
}

/** Only inspect paths and generate private configuration; no process, DB or network operations. */
export async function generateCandidateConfig(input) {
  check(object(input) && object(input.credentials) && object(input.effectiveEnv), 'explicit credentials and effectiveEnv required');
  const source = input.effectiveEnv;
  check(Object.values(source).every(v => typeof v === 'string'), 'effectiveEnv string values');
  const layout = await paths(input);
  const configs = input.credentials.runtime ?? input.credentials;
  check(DOMAINS.every(k => object(configs[k])) && Object.keys(configs).length === 5, 'exactly five domain credentials');
  const db = Object.fromEntries(DOMAINS.map(k => [k, database(configs[k], k)]));
  for (const field of ['INFINI_DB_USER', 'INFINI_DB_NAME', 'INFINI_DB_PASSWORD']) {
    check(new Set(Object.values(db).map(c => c[field])).size === 5, `domains must not share ${field}`);
  }
  let publicUrl;
  try { publicUrl = new URL(input.publicOrigin); } catch { check(false, 'publicOrigin'); }
  check(publicUrl.protocol === 'https:' && !publicUrl.username && !publicUrl.password && publicUrl.pathname === '/'
    && !publicUrl.search && !publicUrl.hash, 'HTTPS publicOrigin without path');
  check(object(input.ports) && Object.keys(input.ports).length === 8, 'eight explicit ports');
  const ports = Object.fromEntries([...OWNERS, 'gateway'].map(k => [k, port(input.ports[k], `port ${k}`)]));
  check(new Set(Object.values(ports)).size === 8, 'port collision');
  const basic = secret(source.INFINI_COMPAT_BASIC_AUTH, 'legacy Basic').trim();
  check(/^Basic [A-Za-z0-9+/]+={0,2}$/.test(basic), 'legacy Basic format');
  const legacyPassword = secret(source.MQTT_AUTH_PASSWORD !== undefined ? source.MQTT_AUTH_PASSWORD : source.MQTT_PASSWORD, 'legacy MQTT auth').trim();
  check(source.MQTT_ALLOW_ANONYMOUS !== '1', 'anonymous MQTT');
  const assetStorage = input.assetStorage === undefined ? 'local' : input.assetStorage;
  check(['local', 'oss'].includes(assetStorage), 'assetStorage must be local or oss');
  const oss = assetStorage === 'oss' ? ossEnvironment(source) : {};
  // Ops currently subscribes to these fixed topics. Do not silently lose custom-topic events.
  for (const [key, value] of Object.entries({ MQTT_TOPIC_CONTROL: 'infini/tv/control', MQTT_TOPIC_SESSION: 'infini/tv/session' })) {
    check(source[key] === undefined || source[key] === value, `unsupported custom ${key}`);
  }
  const mqttUrl = secret(input.mqttUrl === undefined ? source.MQTT_URL : input.mqttUrl, 'explicit MQTT URL');
  let broker;
  try { broker = new URL(mqttUrl); } catch { check(false, 'MQTT URL'); }
  const websocket = ['ws:', 'wss:'].includes(broker.protocol);
  check(['mqtt:', 'mqtts:', 'ws:', 'wss:'].includes(broker.protocol) && !broker.username && !broker.password && !broker.search && !broker.hash
    && (websocket || ['', '/'].includes(broker.pathname)), 'MQTT URL');
  if (websocket) {
    const pathname = mqttUrl.match(/^wss?:\/\/[^/?#@\\\s]+(\/[^?#\\\s]*)$/i)?.[1];
    check(broker.hostname && pathname && pathname === broker.pathname && !/%(?![0-9a-f]{2})/i.test(pathname), 'explicit unmodified WebSocket path');
  }
  const localBroker = ['mqtt:', 'ws:'].includes(broker.protocol) && ['127.0.0.1', '[::1]'].includes(broker.hostname);
  check(['mqtts:', 'wss:'].includes(broker.protocol) || localBroker, 'remote MQTT requires TLS');
  if (broker.protocol === 'ws:') check(source.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK === '1', 'explicit loopback WS flag required');
  const nonce = randomBytes(8).toString('hex');
  const publisherCredential = { username: `infini_pub_${nonce}`, password: randomBytes(32).toString('hex') };
  const opsCredential = { username: `infini_ops_${nonce}`, password: randomBytes(32).toString('hex') };
  const origins = Object.fromEntries(OWNERS.map(k => [`INFINI_OWNER_${envOwner(k)}_ORIGIN`, `http://127.0.0.1:${ports[k]}`]));
  const base = { NODE_ENV: 'production', INFINI_SERVICE_BIND_HOST: '127.0.0.1', INFINI_PUBLIC_ORIGIN: publicUrl.origin,
    INFINI_INTERNAL_TOKEN: randomBytes(32).toString('hex'), INFINI_PUBLIC_BASE_URL: `${publicUrl.origin}/infini`, ...origins };
  if (source.INFINI_PUBLIC_BASE_URL !== undefined) {
    let url; try { url = new URL(source.INFINI_PUBLIC_BASE_URL); } catch { check(false, 'public resource base URL'); }
    check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash, 'public resource base URL');
    base.INFINI_PUBLIC_BASE_URL = source.INFINI_PUBLIC_BASE_URL;
  }
  const env = Object.fromEntries(OWNERS.map(k => [k, { ...base, INFINI_SERVICE_NAME: k, INFINI_SERVICE_PORT: ports[k], ...db[k] }]));
  Object.assign(env.platform, keyPair(input.credentials, source, 'INFINI_PRESERVATION'), {
    INFINI_COMPAT_BASIC_AUTH: basic, MQTT_AUTH_PASSWORD: legacyPassword,
    INFINI_MQTT_SERVICE_CREDENTIALS: JSON.stringify([publisherCredential, opsCredential]), INFINI_PLATFORM_LIFECYCLE_ENABLED: '0',
  });
  Object.assign(env.device, keyPair(input.credentials, source, 'INFINI_DEVICE_CREDENTIAL'));
  Object.assign(env.asset, { INFINI_ASSET_MEDIA_ROOT: layout.directories.media, INFINI_ASSET_PACKAGE_ROOT: layout.directories.package,
    INFINI_DIAGNOSTIC_ROOT: layout.directories.diagnostics, INFINI_ASSET_STORAGE: assetStorage, ...oss,
    INFINI_ASSET_FFMPEG_PATH: absolute(source.INFINI_ASSET_FFMPEG_PATH, 'explicit ffmpeg path'),
    // Existing Nginx aliases still target original data; serve the copied files directly.
    INFINI_MEDIA_X_ACCEL_PREFIX: '', INFINI_THUMBNAIL_LOCAL_INPUT: 'dev-fd',
    INFINI_THUMBNAIL_CONCURRENCY: '1', INFINI_THUMBNAIL_QUEUE_LIMIT: '4' });
  Object.assign(env.ops, { INFINI_DATA_ROOT: layout.directories.ops, INFINI_DIAGNOSTIC_ROOT: layout.directories.diagnostics,
    INFINI_POSTGRES_BACKUP_ROOT: layout.directories.backup, MQTT_CLIENT_FALLBACK_DIRECT: '0',
    MQTT_URL: mqttUrl, MQTT_USERNAME: opsCredential.username, MQTT_PASSWORD: opsCredential.password });
  env.gateway = { NODE_ENV: 'production', INFINI_GATEWAY_HOST: '127.0.0.1', INFINI_GATEWAY_PORT: ports.gateway,
    INFINI_GATEWAY_PUBLIC_ORIGIN: publicUrl.origin,
    ...Object.fromEntries(OWNERS.map(k => [`INFINI_GATEWAY_${envOwner(k)}_ORIGIN`, `http://127.0.0.1:${ports[k]}`])) };
  env.publisher = { ...base, ...db.coach, INFINI_SERVICE_NAME: 'coach', INFINI_SERVICE_PORT: ports.coach,
    INFINI_COACH_PUBLISHER_MODE: 'sole-publisher-no-automatic-failover', INFINI_COACH_BROKER_AUTHORITY: 'pending-external-verification',
    INFINI_COACH_DEVICE_DISPATCH: '1', INFINI_COACH_PUBLISHER_ID: `publisher_${nonce}`, INFINI_COACH_MQTT_CLIENT_ID: `publisher_${nonce}`,
    INFINI_COACH_PUBLISHER_CONCURRENCY: '1', MQTT_URL: mqttUrl, MQTT_USERNAME: publisherCredential.username, MQTT_PASSWORD: publisherCredential.password,
    MQTT_TOPIC_CONTROL: 'infini/tv/control', MQTT_TOPIC_SESSION: 'infini/tv/session',
    ...(localBroker ? { INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK: '1' } : {}) };
  if (source.INFINI_COACH_MQTT_TLS_CA) {
    env.publisher.INFINI_COACH_MQTT_TLS_CA = secret(source.INFINI_COACH_MQTT_TLS_CA, 'broker CA');
    // Ops has no per-client CA option; Node trusts this separate provisioned CA file.
    env.ops.NODE_EXTRA_CA_CERTS = absolute(source.NODE_EXTRA_CA_CERTS, 'ops CA file required with private broker CA');
  } else if (source.NODE_EXTRA_CA_CERTS) {
    env.ops.NODE_EXTRA_CA_CERTS = absolute(source.NODE_EXTRA_CA_CERTS, 'ops CA file');
    env.publisher.NODE_EXTRA_CA_CERTS = env.ops.NODE_EXTRA_CA_CERTS;
  }
  const users = Object.fromEntries([...OWNERS, 'gateway', 'publisher'].map(k => [k,
    `infini-pg-${['asset', 'ops'].includes(k) ? 'data' : k}-${nonce.slice(0, 6)}`]));
  const systemd = Object.fromEntries(Object.keys(env).map(k => [`infini-candidate-${k}.service`, unit(k, users[k], layout)]));
  const brokerAcl = `# Mosquitto format (legacy filename for compatibility); NOT EMQX.\n`
    + `# Review fragment only; never applied automatically. EMQX uses broker-emqx-acl.fragment.\n`
    + `# Merge only after auditing existing listeners, auth plugins and wildcard grants.\n`
    + `user ${publisherCredential.username}\ntopic write infini/tv/control\ntopic write infini/tv/control/#\ntopic write infini/tv/session\ntopic write infini/tv/session/#\n\n`
    + `user ${opsCredential.username}\ntopic read infini/tv/control/#\ntopic read infini/tv/session/#\ntopic read infini/tv/pairing\n`;
  const emqxTopics = JSON.stringify(['infini/tv/control', 'infini/tv/control/#', 'infini/tv/session', 'infini/tv/session/#']);
  const brokerEmqxAcl = `%% EMQX 5.8.9 file authorization fragment; NOT a complete authorization configuration.\n`
    + `%% Insert BOTH rules in this order BEFORE existing localhost or wildcard allow rules.\n`
    + `%% Never applied automatically. Preserve existing subscribe, device telemetry and pairing rules.\n`
    + `%% Audit earlier authorization sources, superuser bypasses and caches; revoke old publisher sessions.\n`
    + `{allow,{username,"${publisherCredential.username}"},publish,${emqxTopics}}.\n`
    + `{deny,all,publish,${emqxTopics}}.\n`;
  const files = { ...Object.fromEntries(Object.entries(env).map(([k, v]) => [`env/${k}.env`, serializeEnvironment(v)])),
    ...Object.fromEntries(Object.entries(systemd).map(([k, v]) => [`systemd/${k}`, v])),
    'broker-acl.fragment': brokerAcl, 'broker-emqx-acl.fragment': brokerEmqxAcl };
  return { schemaVersion: 1, phase: 'prepare', productionEligible: false, autoStart: false, env, systemd, users, files, brokerAcl, brokerEmqxAcl, layout,
    requiredActions: ['Provision the listed NEW non-login OS users; asset and ops share only the data OS identity, not SQL roles.',
      'Copy and verify resources into independent roots; never hardlink original files. Keep live roots read-only.',
      'Install env files root:root 0600; units refer to configRoot/env, not the staging output directory.',
      'Backup root needs five owner directories and a verified version=1 backups manifest; no backup evidence is invented.',
      'Audit Broker auth/ACL and revoke old publishers and sessions. No Nginx or Broker auth URL changes are generated.',
      'EMQX: manually merge broker-emqx-acl.fragment BEFORE localhost/wildcard allow rules; broker-acl.fragment is Mosquitto-only. Neither is a complete authorization configuration or applied automatically.',
      'Keep public admission closed. Open only after durable write marker and authority verification; set lifecycle=1, authorize publisher, then start explicitly.'] };
}

export async function writeCandidateConfig(input, out) {
  const result = await generateCandidateConfig(input);
  const target = await canonical(absolute(out, 'new output directory'));
  for (const root of [...result.layout.live, result.layout.artifactRoot, result.layout.configRoot, ...Object.values(result.layout.directories)]) {
    check(!overlaps(target, await canonical(root)), 'output directory overlap');
  }
  check(!['/etc', '/usr', '/bin', '/sbin', '/dev', '/proc', '/sys'].some(p => overlaps(p, target)), 'system output directory');
  await fs.mkdir(target, { mode: 0o700 });
  for (const dir of ['env', 'systemd']) await fs.mkdir(path.join(target, dir), { mode: 0o700 });
  for (const [name, text] of Object.entries(result.files)) await fs.writeFile(path.join(target, name), text, { flag: 'wx', mode: 0o600 });
  await fs.writeFile(path.join(target, 'provisioning.json'), JSON.stringify({ users: result.users, layout: result.layout,
    requiredActions: result.requiredActions }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { outputDirectory: target, services: Object.keys(result.env), phase: result.phase, autoStart: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(process.argv.length === 6 && process.argv[2] === '--input' && process.argv[4] === '--out', 'usage: --input private.json --out NEW_DIRECTORY');
    const input = JSON.parse(await fs.readFile(process.argv[3], 'utf8'));
    process.stdout.write(JSON.stringify(await writeCandidateConfig(input, process.argv[5])) + '\n');
  } catch {
    process.stderr.write('Candidate config generation refused. Check private inputs, isolated paths and new output directory. No deployment executed.\n');
    process.exitCode = 1;
  }
}
