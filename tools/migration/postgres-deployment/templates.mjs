import { readFile } from 'node:fs/promises';
import { DOMAINS, OWNERS } from './schema-manifest.mjs';

export const PORTS = Object.fromEntries([...OWNERS, 'gateway'].map((owner, i) => [owner, 4410 + i]));
const origins = Object.fromEntries(OWNERS.map(owner => [`INFINI_OWNER_${owner.replaceAll('-', '_').toUpperCase()}_ORIGIN`, `http://127.0.0.1:${PORTS[owner]}`]));
const lines = object => Object.entries(object).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
const unset = ''; // Empty secrets intentionally fail runtime configuration validation.

export async function templates() {
  const files = {};
  for (const [source, destination] of [['owner', 'infini-owner@.service'], ['gateway', 'infini-gateway.service'], ['publisher', 'infini-publisher.service']]) {
    files[`systemd/${destination}`] = await readFile(new URL(`./templates/${source}.service.in`, import.meta.url), 'utf8');
  }
  files['nginx/api.conf'] = (await readFile(new URL('./templates/nginx-api.conf.in', import.meta.url), 'utf8')).replaceAll('@@GATEWAY_PORT@@', String(PORTS.gateway));
  files['nginx/infini-pg-legacy-api.conf'] = `proxy_pass http://127.0.0.1:${PORTS.gateway};\nproxy_http_version 1.1;\nproxy_set_header Host $host;\nproxy_set_header X-Forwarded-Proto $scheme;\nproxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n`;
  const base = { NODE_ENV: 'production', INFINI_SERVICE_BIND_HOST: '127.0.0.1', INFINI_PUBLIC_ORIGIN: unset, INFINI_INTERNAL_TOKEN: unset, ...origins };
  const db = domain => ({ INFINI_DB_HOST: '/var/run/postgresql', INFINI_DB_PORT: 5432, INFINI_DB_NAME: `infini_${domain}`,
    INFINI_DB_USER: `infini_${domain}`, INFINI_DB_PASSWORD: unset });
  for (const owner of OWNERS) {
    const env = { ...base, INFINI_SERVICE_NAME: owner, INFINI_SERVICE_PORT: PORTS[owner], ...(DOMAINS.includes(owner) ? db(owner) : {}) };
    if (owner === 'platform') Object.assign(env, { INFINI_PRESERVATION_KEY_HEX: unset, INFINI_PRESERVATION_KEY_ID: unset,
      INFINI_COMPAT_BASIC_AUTH: unset, MQTT_AUTH_PASSWORD: unset,
      INFINI_MQTT_SERVICE_CREDENTIALS: unset, INFINI_PLATFORM_LIFECYCLE_ENABLED: '0' });
    if (owner === 'device') Object.assign(env, { INFINI_DEVICE_CREDENTIAL_KEY_HEX: unset, INFINI_DEVICE_CREDENTIAL_KEY_ID: unset });
    if (owner === 'asset') Object.assign(env, { INFINI_ASSET_MEDIA_ROOT: '/srv/infini-media', INFINI_ASSET_PACKAGE_ROOT: '/srv/infini-packages',
      INFINI_DIAGNOSTIC_ROOT: '/srv/infini-diagnostics', INFINI_ASSET_FFMPEG_PATH: '/usr/bin/ffmpeg', INFINI_ASSET_STORAGE: 'local',
      INFINI_MEDIA_X_ACCEL_PREFIX: '/_infini_media/', INFINI_THUMBNAIL_LOCAL_INPUT: 'dev-fd',
      INFINI_THUMBNAIL_CONCURRENCY: '1', INFINI_THUMBNAIL_QUEUE_LIMIT: '4' });
    if (owner === 'ops') Object.assign(env, { INFINI_DATA_ROOT: '/var/lib/infini/ops', INFINI_DIAGNOSTIC_ROOT: '/srv/infini-diagnostics',
      INFINI_POSTGRES_BACKUP_ROOT: '/srv/infini-pg-backups', MQTT_CLIENT_FALLBACK_DIRECT: '0', MQTT_URL: unset,
      MQTT_USERNAME: unset, MQTT_PASSWORD: unset });
    files[`env/${owner}.env.example`] = '# Install populated copy root:root 0600; never ship secrets with the release.\n' + lines(env);
  }
  files['env/publisher.env.example'] = lines({ ...base, ...db('coach'), INFINI_SERVICE_NAME: 'coach', INFINI_SERVICE_PORT: PORTS.coach,
    INFINI_COACH_PUBLISHER_MODE: 'sole-publisher-no-automatic-failover', INFINI_COACH_BROKER_AUTHORITY: unset,
    INFINI_COACH_DEVICE_DISPATCH: '1', INFINI_COACH_PUBLISHER_ID: unset, INFINI_COACH_MQTT_CLIENT_ID: unset,
    MQTT_URL: unset, MQTT_USERNAME: unset, MQTT_PASSWORD: unset,
    MQTT_TOPIC_CONTROL: 'infini/tv/control', MQTT_TOPIC_SESSION: 'infini/tv/session' });
  files['env/gateway.env.example'] = lines({ NODE_ENV: 'production', INFINI_GATEWAY_HOST: '127.0.0.1', INFINI_GATEWAY_PORT: PORTS.gateway,
    INFINI_GATEWAY_PUBLIC_ORIGIN: unset, ...Object.fromEntries(OWNERS.map(owner => [`INFINI_GATEWAY_${owner.replaceAll('-', '_').toUpperCase()}_ORIGIN`, `http://127.0.0.1:${PORTS[owner]}`])) });
  files['systemd/asset-paths.conf'] = '[Service]\nReadWritePaths=/srv/infini-media /srv/infini-packages /srv/infini-diagnostics\n';
  files['systemd/ops-paths.conf'] = '[Service]\nReadWritePaths=/srv/infini-diagnostics\nReadOnlyPaths=/srv/infini-pg-backups\n';
  files['env/oss.env.example'] = '# Merge only for an explicitly verified OSS deployment. HTTPS source rendering needs a real FFmpeg TLS probe.\n'
    + lines({ INFINI_ASSET_STORAGE: 'oss', OSS_ACCESS_KEY_ID: unset, OSS_ACCESS_KEY_SECRET: unset, OSS_BUCKET: unset,
      OSS_ENDPOINT: unset, OSS_PUBLIC_BASE_URL: unset, OSS_OBJECT_PREFIX: 'media' });
  files['mosquitto/acl.fragment.example'] = `# REVIEW/MERGE ONLY; never replace existing device read/auth/listener configuration.
# Revoke all old publisher accounts AND live sessions on every public/internal listener.
# Remove wildcard/pattern/plugin grants that can still publish these namespaces.
# This file alone is NOT an exclusivity proof. Test allow/new and deny/old through actual Broker.
user infini_pg_publisher
topic write infini/tv/control
topic write infini/tv/control/#
topic write infini/tv/session
topic write infini/tv/session/#

user infini_ops_readonly
topic read infini/tv/control/#
topic read infini/tv/session/#
topic read infini/tv/pairing
# Preserve per-device minimum read and telemetry/pairing write rules separately.
# Never grant ops or the retired mqtt-client/server write access to control/session.
`;
  files['postgres/pg_hba.fragment.example'] = '# Insert before broad rules; REVIEW ONLY. No trust auth for deployed runtimes.\n'
    + DOMAINS.map(domain => `local infini_${domain} infini_${domain} scram-sha-256\nlocal all infini_${domain} reject\n`).join('')
    + '# Keep DBA/backup identities separate; reject remote runtime connections unless explicitly TLS-configured.\n';
  files['postgres/bootstrap.sql'] = '-- DBA review only. psql script; NO passwords. Run once against empty targets.\n\\set ON_ERROR_STOP on\n' + DOMAINS.map(domain => `
CREATE ROLE infini_${domain}_ddl NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE infini_${domain} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE DATABASE infini_${domain} OWNER infini_${domain}_ddl;
REVOKE ALL ON DATABASE infini_${domain} FROM PUBLIC;
GRANT CONNECT ON DATABASE infini_${domain} TO infini_${domain};
\\connect infini_${domain}
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO infini_${domain}_ddl;
GRANT USAGE ON SCHEMA public TO infini_${domain};
ALTER ROLE infini_${domain} IN DATABASE infini_${domain} SET search_path = public, pg_catalog;
ALTER DEFAULT PRIVILEGES FOR ROLE infini_${domain}_ddl IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO infini_${domain};
ALTER DEFAULT PRIVILEGES FOR ROLE infini_${domain}_ddl IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO infini_${domain};
-- Provision a unique SCRAM password through a secure DBA channel, never this file.
-- Apply explicit domain DDL under SET ROLE infini_${domain}_ddl, then post-schema-grants.sql.
`).join('\n');
  files['postgres/post-schema-grants.sql'] = '\\set ON_ERROR_STOP on\n' + DOMAINS.map(domain => `\\connect infini_${domain}
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO infini_${domain};
GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO infini_${domain};
REVOKE CREATE ON SCHEMA public FROM infini_${domain};
`).join('\n');
  return files;
}
