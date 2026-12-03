# PostgreSQL Process Capacity Review

## Scope

This is configuration arithmetic and a capacity review, not a host measurement,
load-test result or deployment authorization. No production operation, resource
limit, deployment template or platform dispatcher change is made by this work.

The user-reported host has two vCPUs and approximately 1.63 GiB RAM. Its existing
JSON Node process uses about 230 MB. The isolated PostgreSQL 17.9 instance was
reported idle at 17 MiB, with shared_buffers=64MB, max_connections=50,
MemoryMax=384M and CPUQuota=50%. These are inputs, not independently measured here.
Idle usage does not establish the full workload's memory or CPU requirement.

## Configurable Pools

Both service-runtime/config.ts and coach-control/publisher-config.ts read
INFINI_DB_POOL_SIZE into PgConfig.connectionLimit, which becomes pg Pool.max.
Omitted means 5, preserving existing runtime behavior. Explicit values must be
unsigned decimal positive integers, at most 2147483647, matching the existing
PgConfig validation range. Empty, whitespace, signs, fractions, exponent/hex
notation and out-of-range values fail startup. This parser range is NOT an
approved deployment capacity; do not configure a pool near that upper bound.

tv-api and ops remain database-free and do not interpret unused DB settings.
The gateway does not acquire a database pool. Each process receives its own env;
setting the coach owner's pool does not change the separate publisher's pool.

The publisher already exposes INFINI_COACH_PUBLISHER_CONCURRENCY (default 4,
range 1..32). It is reused unchanged, not automatically clamped by pool size.
A smaller pool needs an explicitly coordinated concurrency setting. The example
below uses publisher concurrency 1 and pool 2, not the default concurrency 4.
Platform lifecycle batch/settlement concurrency remains Dewey's separate work.
The pool adapter rejects saturation immediately; lowering pools is not a substitute
for bounding background work or checking request throughput and latency.

## Connection Budget

Seven owners + one gateway + one separate publisher = nine Node processes.

| Process | Default pool ceiling | Illustrative smaller pool |
| --- | ---: | ---: |
| platform | 5 | 5 |
| course | 5 | 3 |
| coach HTTP owner | 5 | 3 |
| device | 5 | 3 |
| asset | 5 | 2 |
| tv-api | 0 | 0 |
| ops | 0 | 0 |
| gateway | 0 | 0 |
| publisher pool | 5 | 2 |
| publisher dedicated authority Client | 1 | 1 |
| Total potential runtime connections | 31 | 19 |

publisher-main creates the dedicated Client outside its pool for the session
advisory lock. INFINI_DB_POOL_SIZE does not include or remove this connection.
No second publisher HTTP listener is created. Pool ceilings are not eager startup
connection counts and do not measure backend memory.

With max_connections=50, superuser_reserved_connections=3 and
reserved_connections=0, ordinary connections have 47 slots. Actual SHOW settings
must be checked by the operator; reserve room for administration, monitoring,
backup/import and other users of the same instance. Five databases share this
instance-wide limit; it is not 50 per database.

One default stack can request 31 slots. Two overlapping sets of database owners
plus ONE publisher can request 2*25+5+1=56, exceeding 47. This is a capacity warning,
not permission to run a second publisher. Avoid overlapping owner stacks on this
host; the sole-publisher authority rules remain unchanged.

## Memory, Startup And Port Boundaries

- Nine Node processes and FFmpeg must be measured together with PostgreSQL,
  Broker, Nginx and host services. No fixed Node heap/cgroup limits are invented
  here. V8 old-space limits do not bound buffers, native memory or FFmpeg children.
- Current deployment units have no Node MemoryHigh/MemoryMax. The prepare plan
  starts eight candidate services together while the old JSON API remains alive.
  With an authorized downtime window, stop/drain the old runtime and start owners
  sequentially with readiness probes; start the sole publisher only after its
  explicit authority/admission checks. Hilbert owns resource/template changes.
- PostgreSQL work_mem is per operation and may multiply across concurrent queries;
  hash operations and maintenance add memory. The 384 MiB cgroup limit is a guard,
  not evidence that the whole workload fits. CPUQuota=50% is half of ONE CPU,
  not half of this two-vCPU machine. Do not promote rehearsal limits untested.
- The rehearsal socket is /run/infini-pg-verify at port 55439, directory/socket
  permissions 0700. Deployment examples use /var/run/postgresql at 5432 and
  separate infini-* OS users. If reusing the rehearsal instance, both endpoint
  configuration and controlled socket access/SCRAM need explicit operator work;
  changing only the port will not work. Do not replace authentication with trust.
- Owner proposal ports are 4410..4416, gateway 4417, all loopback in templates.
  Check actual conflicts and preserve the existing public TLS/WSS/Nginx boundary.
  These proposal ports are not a discovery of the current host's listeners.

Before capacity approval, capture startup and representative business peaks:
cgroup memory.current/peak/events, host MemAvailable/pressure, swap and OOM events,
CPU throttling, pg_stat_activity, pool exhaustion, request latency, publisher
receipt latency and unknown outcomes. Include heartbeat bursts, browser requests,
uploads, thumbnail decoding, lifecycle backlog and maintenance. Exercise only an
authorized isolated environment; success on a larger workstation is not a claim
that this host fits. All memory/CPU acceptance remains outstanding.

## Reproducible Configuration Tests

From apps/server:

```sh
pnpm exec vitest run tests/service-capacity.test.ts
```

The pure tests use the real config loaders and validatePgConfig. They create no
database, listener or Broker connection. Coverage includes omitted/default and
explicit pool values, malformed/boundary values, unchanged publisher concurrency,
database-free owners/gateway, nine-process counts, 31/19 ceilings and the 56-slot
overlap warning. They do not test SQL throughput or memory consumption.

TDD evidence on 2026-12-03: before the loader changes, the new suite had 22 expected
failures and 9 passes (ignored explicit/invalid pool settings). After the changes,
all 31 passed. Combined with coach-control.test.ts (12) and service-runtime.test.ts
(5), the focused regression passed 48/48. The existing runtime tests use loopback
HTTP, not PostgreSQL or production. Full server `tsc -p tsconfig.json --noEmit`
and a separate type check of service-capacity.test.ts passed. No compiled release,
host load test or production capacity approval is implied by these checks.

References: PostgreSQL 17 resource and connection semantics and systemd controls:

- https://www.postgresql.org/docs/17/runtime-config-resource.html
- https://www.postgresql.org/docs/17/runtime-config-connection.html
- https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html
