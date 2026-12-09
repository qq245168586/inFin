# PostgreSQL Candidate Configuration

Generates seven owner environments, gateway, publisher, nine systemd units and
separate Mosquitto/EMQX ACL review fragments. It never starts processes, connects to a database or
Broker, copies data, installs units, changes permissions, changes Nginx or commits.
Only the explicit CLI output/new-directory writer writes files. Treat the returned
object and generated env files as secrets; do not log or upload them.

## API and Input

```js
import { generateCandidateConfig, writeCandidateConfig } from './postgres-candidate-config.mjs';
const config = await generateCandidateConfig(input); // no writes
// Alternatively generate ONCE directly into a new private staging directory:
const summary = await writeCandidateConfig(input, '/private/staging/new-candidate-config');
```

Each generation creates new credentials and OS user names. Do not generate env
and Broker ACL in separate calls. Install all files from the same result. The
writer refuses an existing output directory; on partial failure retain that
directory for inspection, do not overwrite it or reuse only some files.

Required input fields:

| Field | Shape / requirement |
| --- | --- |
| `credentials` | Five-domain map or the delivery tool's `{runtime, keyBase64, keyId, ...}` credentials object |
| domain credential | `{host, port, database, user, password, tls?: {ca}}`; exactly platform/course/coach/device/asset; unique DBs, users and passwords; non-admin roles |
| `effectiveEnv` | Explicit resolved old environment object, string values only; never read from ambient process.env or dotenv |
| `directories` | Five distinct absolute paths: `{media, package, diagnostics, ops, backup}`; new copied runtime data, never original paths |
| `liveDataRoots` | Nonempty exhaustive original-data/frozen-snapshot root inventory; include all original media, packages, diagnostics and storage roots |
| `artifactRoot` | Absolute immutable release root containing `apps/server/dist` and installed runtime dependencies |
| `publicOrigin` | HTTPS origin only; current target `https://114.215.185.184` |
| `ports` | Explicit numeric ports for platform/course/coach/device/asset/tv-api/ops/gateway, unique and nonzero |
| `configRoot` | Optional final installation root, default `/etc/infini/pg-candidate`; output staging must be separate |
| `assetStorage` | Explicit `oss` to retain existing OSS URL/thumbnail support; omitted means `local`, never inferred from old env |
| `mqttUrl` | Optional explicit override of effectiveEnv.MQTT_URL; production uses `wss://114.215.185.184/infini/mqtt` |

Current ingress mapping: set `ports.gateway=3100` after stopping the old JSON
listener. Other ports can be 4410 through 4416 in the owner order above. Client
API base remains `/infini/api`. The generator does not change existing Nginx
rewrites, the Broker HTTP-auth URL, or another project's `/api -> 3000` mapping.
`INFINI_PUBLIC_BASE_URL` is preserved if explicitly supplied; otherwise it is
`publicOrigin + '/infini'`, so resource URLs do not accidentally enter `/api`.

Current PG credentials must contain `host: '/run/infini-pg-verify', port: 55439`.
Five SQL owner units and publisher have `SupplementaryGroups=infini_pg_verify`.
They never run as `root`, `postgres` or `pgverify`. The operator provisions the
group and socket directory 0710/socket 0770 permissions; existing admin peer and
owner SCRAM pg_hba rules are not touched. TCP instead requires explicit verified
CA contents. Pools are two connections each; publisher also holds one dedicated
authority connection. No privileged SQL credentials are copied into gateway,
TV API or ops. Publisher intentionally uses coach's SQL role.

## Required Effective Environment

- `INFINI_COMPAT_BASIC_AUTH`: complete original `Basic ...` header.
- `MQTT_AUTH_PASSWORD`: original device shared password. If absent, use original
  `MQTT_PASSWORD`, matching runtime precedence; an explicit empty value fails.
- `MQTT_URL`: original Broker URL, unless overridden by input `mqttUrl`.
  WSS supports an explicit path, e.g. `/infini/mqtt`, using verified TLS. WS is
  permitted only on numeric loopback (`127.0.0.1` or `[::1]`) AND with explicit
  `effectiveEnv.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK='1'`. Public WS is
  rejected even with that flag. Existing mqtts and numeric-loopback mqtt support
  remains; mqtt/mqtts URLs cannot have non-root paths. No scheme allows embedded
  credentials, query or fragment. No listener is opened or port 1883 provisioned.
  Production still uses WSS443; the original device auth URL is unchanged.
- `INFINI_ASSET_FFMPEG_PATH`: explicit absolute executable path.
- Without delivery key metadata, provide both `INFINI_PRESERVATION_KEY_HEX/KEY_ID`
  and `INFINI_DEVICE_CREDENTIAL_KEY_HEX/KEY_ID`. Delivery metadata supplies the
  common import key to both owners; contradictory explicit keys are rejected.
- Optional private Broker CA: `INFINI_COACH_MQTT_TLS_CA` contains PEM and
  `NODE_EXTRA_CA_CERTS` names the readable CA file needed by ops. No TLS bypass.

Only allowlisted values are carried forward, not the old process environment.
Existing outbound MQTT usernames/passwords are NOT reused. Random independent
publisher/ops accounts are registered in platform's
`INFINI_MQTT_SERVICE_CREDENTIALS`. The new platform guard reserves these names
against legacy-password fallback. Old device authentication remains valid.
Merge the generated ACL only after auditing every listener, plugin and wildcard
grant, and revoke old publisher identities AND active sessions. The fragment
alone does not prove exclusive authority.

### Broker Format and Precedence

The deployed Broker is EMQX 5.8.9. Outputs distinguish the two formats:

| Output / returned property | Format and purpose |
| --- | --- |
| `broker-acl.fragment` / `brokerAcl` | Legacy **Mosquitto** syntax; filename/property retained for compatibility. Not valid EMQX configuration. |
| `broker-emqx-acl.fragment` / `brokerEmqxAcl` | EMQX file-authorization Erlang terms; use this fragment for the current Broker. |

The new fragment contains exactly these two ordered rules, with the generated
publisher username substituted from the SAME result as `env/publisher.env`:

```erlang
{allow,{username,"<publisher>"},publish,["infini/tv/control","infini/tv/control/#","infini/tv/session","infini/tv/session/#"]}.
{deny,all,publish,["infini/tv/control","infini/tv/control/#","infini/tv/session","infini/tv/session/#"]}.
```

Manually place BOTH rules, in that order, BEFORE existing localhost or wildcard
allow rules. The first grants the designated publisher; the second denies other
identities (including ops and old publishers) for those publish namespaces.
Neither fragment is a complete authorization configuration. Preserve required
device/ops subscriptions, telemetry, pairing and unrelated topic permissions.
Do not replace the entire ACL with either fragment. Audit earlier authorization
sources, superuser bypasses and authorization caches, revoke old sessions, then
test allow/new and deny/old through the actual Broker. These files contain
usernames, not passwords. The generator never applies or reloads either fragment,
and no systemd unit references them. Only an operator-reviewed merge can change
Broker authorization. The writer now emits 21 files including `provisioning.json`.

This version supports local copied assets and explicitly selected OSS, but only
the existing `infini/tv/control`, `infini/tv/session` topics. Custom topics fail
closed (ops currently has fixed subscriptions). Existing X-Accel settings are
not inherited: `INFINI_MEDIA_X_ACCEL_PREFIX=''` makes asset stream copied files
without sending Nginx back to an old media alias. Verify Range/HEAD through the
unchanged actual ingress before opening admission.

### Existing OSS Media

For the mixed original media set (533 media, including 352 OSS), explicitly set
`assetStorage: 'oss'`. Only asset receives these six allowlisted effectiveEnv
fields; they are never included in other service envs or console output:

- Required: `OSS_ACCESS_KEY_ID`, `OSS_ACCESS_KEY_SECRET`, `OSS_BUCKET`,
  `OSS_ENDPOINT`, `OSS_PUBLIC_BASE_URL`.
- Optional: `OSS_OBJECT_PREFIX`, including an empty value. Missing remains
  missing; no replacement prefix is invented.

Validation follows the real `configuredOss` contract: nonempty required values;
3-63 character lowercase bucket syntax; HTTPS URLs without URL credentials,
query or fragment; endpoint root path and no nondefault port; public base may
have an existing subpath. The normalized object prefix rejects dot segments,
backslashes and control characters. Validation errors do not include values.
Values are retained as supplied rather than rewriting the original URL base or
object prefix. Additional `OSS_*` variables are not copied. Local mode does not
copy any OSS variables, even if the old env contains them.

This selects the existing asset owner's OSS upload/remote-thumbnail capability;
it does not rewrite source data, copy/reupload OSS objects, or fetch media during
generation/tests. All five local directories remain required, independent
candidate copies, including local media, packages and diagnostics. Verify that
all existing OSS thumbnail sources match the supplied HTTPS public base origin
and path prefix (the owner's allowlist) and that the installed FFmpeg supports
HTTPS/TLS before admission. Configuration validation is not a remote-media
playback or thumbnail acceptance result.

## Installation Preconditions and Opening

Generated `provisioning.json` lists new non-login OS users. Asset and ops share
the same dedicated data UID/group so 0700 directories and 0600 diagnostic files
remain readable by both. Other roles have distinct users. Their database roles
remain separate. Sharing the data UID is an intentional reduced OS isolation
boundary between asset and ops; it does not grant ops database credentials.

Provision directories and ownership before starting units. Asset needs writable
media/package/diagnostics; ops needs writable ops/diagnostics and readable backup.
The backup root must contain all five domain directories and a version-1
`manifest.json` with `backups` entries matching real archives. Empty
`{"version":1,"backups":[]}` satisfies layout only, NOT backup/restore acceptance.
Do not manufacture restore evidence. Root-owned env files must remain 0600.
Code, CA files, configRoot and all read-only roots must exist and be accessible
inside the systemd sandbox. `ProtectHome=true` means deployed artifacts must not
live under `/home` or `/root`.

### Systemd Scalar Paths and Verification

`WorkingDirectory=`, `EnvironmentFile=` and `ConditionPathExists=` receive
literal absolute scalar paths WITHOUT surrounding quotes. `ExecStart=` arguments
and each `ReadOnlyPaths=`/`ReadWritePaths=` list item retain word-level quotes.
Do not globally add/remove quotes across all directives. The path validator
permits internal spaces but excludes quotes, backslashes and specifier characters;
tests cover paths containing spaces for scalar, command and list settings.

Run `systemd-analyze --man=no verify` on all nine final units before installing
or reloading them, and check BOTH the exit code AND stderr. A zero exit code with
warnings about ignored EnvironmentFile or ConditionPathExists settings is a
failure, not a pass. The test suite rejects any nonempty stderr even with exit
code zero and deliberately feeds quoted scalar values to the native parser when
available. Native verification is explicitly skipped if `systemd-analyze` is
absent; local string assertions do not replace target-system verification.
Verification does not start services. Neither the generator nor its tests apply
the generated units to systemd.

Path checks resolve existing symlink ancestors and reject original-data,
artifact/config, and inter-directory overlap. They inspect the generating host's
filesystem only: repeat validation on the target before installation. They do
not prove that supplied `liveDataRoots` are exhaustive, detect hardlinks inside a
resource tree, or verify copy hashes. Use real copies/reflinks, never hardlinks;
verify original/copy hashes and preserve original roots read-only. Diagnostics
retention can modify candidate copies even before API admission.

All units omit `[Install]`, dependencies that start peers, and startup commands.
Platform has `INFINI_PLATFORM_LIFECYCLE_ENABLED=0`; requests can still perform
mutations, so admission must remain closed. Publisher additionally has
`Restart=no`, a missing `configRoot/open-writes-authorized` condition, and
`INFINI_COACH_BROKER_AUTHORITY=pending-external-verification`, which the loader
deliberately rejects. The generator never writes the authorization marker.

Only the cutover operator may, after verifying preservation/restore and Broker
fencing, persist the irreversible opening marker, set platform lifecycle to `1`,
set publisher authority to `exclusive-rights-externally-verified`, create the
authorization condition file and explicitly start the approved services. The
condition file is not a replacement for the durable write-state protocol.
Reconcile uncertain delivery before any publisher restart; no JSON rollback
after PG has opened writes.

## CLI and Tests

```sh
node tools/migration/postgres-candidate-config.mjs --input /private/input.json --out /private/new-config
node --test tools/migration/postgres-candidate-config.test.mjs
```

The CLI prints only a non-secret summary, never generated env contents. Files
are exclusive-created 0600 under a new 0700 directory. Environment files use
systemd quoting, not shell syntax: do not `source` them. Tests use disposable
temporary paths, actual runtime configuration loaders and the MQTT auth guard;
they do not connect to PG/Broker or start systemd. Runtime-loader tests require
the repository's installed `apps/server` dependencies (tsx) and the coordinated
publisher loader supporting WS/WSS. OSS parity tests call actual `configuredOss`
without invoking its upload function or making network requests.
