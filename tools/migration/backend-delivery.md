# Backend Delivery

This repository delivers a **JSON-compatible backend runtime**. MySQL checks are isolated import/readback and asset-catalog rehearsals. They do not implement or certify production business-write migration, transaction coverage, a single-writer handoff or database cutover. Production remains JSON until a separately reviewed migration is explicitly authorized and verified.

The no-argument `workbench-deploy-server.sh` and obsolete `apply-json-release.sh` remain fail-closed. Package creation now requires an explicit full commit. `production-release.mjs` is a separate, operator-invoked first-cutover runner for the inspected ECS topology, not automatic CD or an environment-variable bypass. Its final review, hosted CI and live release receipt are required before calling a release complete.

The first JSON-compatible cutover was accepted for `97df2ff` on 2026-11-29.
See the [release report](../../docs/architecture/backend-compat-release-20261129.md)
for actual CI, PID/cwd, authenticated health and recovery evidence. The initial
topology runner deliberately rejects a second cutover from a versioned runtime;
do not bypass this check for a later release. Future upgrades need a reviewed
previous-version path. This is not automatic CD or a MySQL business-store release.

## Local Verification

Use Node 22, pnpm 10.11.0 and a dedicated disposable MySQL 8 instance. Set `INFINI_MYSQL_SOCKET` or `INFINI_MYSQL_HOST` (and optional `INFINI_MYSQL_PORT`), `INFINI_MYSQL_USER` and, when needed, `INFINI_MYSQL_PASSWORD`. The test identity must create/drop `infini_rehearsal_ci_*` databases on that isolated instance. Never point these variables at production. Tests create separate databases and random rehearsal encryption keys and clean up the test databases.

Run from the repository root:

```bash
pnpm --dir apps/server install --frozen-lockfile
pnpm --dir apps/mqtt-client install --frozen-lockfile
bash tools/migration/verify-backend.sh
```

The gate runs idle-state and release-block tests, backend tests and HTTP contracts, method/path replay statistics, import-policy tests, TypeScript build, MQTT syntax/protocol tests, MySQL import/readback and asset HTTP comparisons. [release-gate.test.mjs](release-gate.test.mjs) checks both blocked entry points; the latest reported result is 2/2. **112/112 path hits are not full business/security coverage.** The complete root `--coverage` run passed 9/9 with exit 0; the final backend run also reported exit 0. These local results do not close the four release findings or establish hosted CI success; evidence is recorded in the [acceptance log](../../docs/architecture/backend-migration-acceptance-20261129.md).

## GitHub CI and Approval

[GitHub Actions](github-actions.md) is the current CI entry point. PRs targeting `main` and pushes to `main` or `codex/**` run secret-free hosted verification with disposable MySQL. Only `main` can produce the JSON runtime artifact; only explicit `workflow_dispatch` on `main`, tied to the exact final SHA and a configured protected environment, can request release approval. Test summaries and failure logs are retained independently of the release archive.

This supersedes the old Gitea/private-submodule/release-tag workflow. Do not configure a legacy submodule token, `infini-release` runner or tag-based deployment. There is no automatic CD. Environment/branch protections, readiness flag and the first hosted run are still pending verification; the workflow file alone does not establish them.

## Package Without Deployment

After setting the isolated test database variables, this command rebuilds from code-only inputs in an empty temporary directory, installs frozen dependencies, reruns the backend gate and creates a new archive:

```bash
bash tools/migration/workbench-deploy-server.sh --package-only /tmp/infini-runtime.tgz --expected-commit FULL_40_CHARACTER_SHA
```

The output file must not already exist. This mode exits before Workbench calls. The archive packages runtime code, not production JSON, assets or credentials. Audit source and archive contents before public upload; code-only selection is not proof that source files contain no secrets.

## Original P1 Release Gates

| Gate | Confirmed gap and required evidence |
| --- | --- |
| Pre-stop runtime configuration | No accepted validation of the actual server configuration before downtime. The running processes still depend on old source defaults for required Basic/MQTT values. Authorized operations must preserve those effective values in protected server configuration and verify compatibility before any stop, without printing or publishing secrets. |
| Authenticated MQTT health | Existing health checks do not establish MQTT `connected` state or successful authentication/publish/subscribe. Generic process/API health is insufficient; accepted readiness and recovery checks must exercise authenticated MQTT behavior. |
| Approved commit/artifact binding | Local rebuild is not enforced as the approved final commit/artifact. A clean checkout instruction or uploaded checksum alone does not bind authorization to those bytes. Require an audited immutable commit/artifact binding and fail-closed mismatch tests. |
| Complete recovery | JSON and systemd drop-in snapshots are not a full recovery rehearsal. Validate protected configuration, assets/media, binaries, authoritative data and service recovery together; preserve legitimate writes and demonstrate rollback health. |

These historical findings led to `preserve-runtime-config`, `runtime-preflight`, `release-artifact`, `release-recovery`, `production-host` and `production-release`. Their local tests alone did not close live acceptance; the `97df2ff` release report records final hashes, actual PID/cwd/configuration, isolated restoration and authenticated readiness. Basic identity preservation is recorded separately from the unavailable read-only Basic probe. No environment flag bypasses those checks.

## Reviewed Operator Flow

1. Commit with the full hook, scan public history/staged files, push and require the
   hosted run to pass. Build the exact clean SHA and retain its paired provenance.
2. Verify the archive with `release-artifact.mjs`, upload to a new `/var/tmp/infini-*.tgz`
   path, compare SHA-256 again, then extract only that validated archive into its new
   `/srv/infini-releases/RELEASE_ID` directory. Install frozen production dependencies.
   Provision `/var/lib/infini/deploy-backups` as a root-owned, non-symlink directory
   with mode 0700 before invoking the runner. This precondition is checked before
   maintenance. Maintenance probes use fresh TLS connections and must observe 503
   before writers stop; pooled connections may still reach pre-reload proxy workers.
   The runner also validates actual systemd unit/config topology before maintenance.
   `systemctl show --all` preserves empty properties such as `DropInPaths`.
3. Run the hash-bound operator entry from that staged release:
   `node tools/migration/production-release.mjs --apply RELEASE_ID FULL_SHA /var/tmp/infini-runtime.tgz ARCHIVE_SHA256`.
   This initially supports only the observed old runtime `/srv/infini-platform`.
4. The runner preserves existing credentials in memory, verifies explicit canonical
   data roots, checks idle playback and space for three expanded backup copies,
   locks deployment, and fences only the two Infini API Nginx locations.
   Nginx is tested and reloaded, not restarted. EMQX's internal 3100 auth route and
   TMY route configuration are not changed. Stop only the two Infini writer units.
   New proxy workers overwrite a private deployment-generation header; the new
   API rejects stale/missing generations with 503 before reading request bodies.
   This fences buffered old-worker uploads without disconnecting shared WSS.
5. Copy actual JSON/media/APK/runtime/env/unit bytes and restore them into isolation.
   Save the unchanged credential overlay root-only. Run the candidate against a
   copied JSON on loopback 13100 with MQTT destinations disabled, then stop it.
6. Set owned systemd drop-ins, start API then gateway under external maintenance,
   verify actual cwd and credentials, MQTT-connected status and allow/deny probes.
   Reopen external API only after acceptance. No live venue control messages are sent.
7. On ordinary failure, stop candidate services and restore owned runtime/config
   pointers. **Never restore the old JSON/media/APK over current business writes.**
   Failure to prove recovery leaves maintenance in place and records manual recovery.
   Old code lacks the generation fence: it is restarted only after pre-rollback
   Nginx workers drain. Long-lived shared connections can prevent this; the runner
   then keeps writers stopped for operator recovery rather than killing shared workers.

Source pnpm hardlinks are copied as independent bytes; snapshot/restore hardlinks
remain forbidden. Metadata/content checks and outside-tree symlink rejection remain.

Private receipts are under `/var/lib/infini/deploy-backups/RELEASE_ID` and
`RELEASE_ID-operator`; do not upload them to GitHub. A host kill/power loss requires
reviewing the durable phase and systemd drop-ins before reopening traffic. Retained
runtime and original env files remain the rollback source; do not delete backups.
Basic acceptance is static identity preservation plus isolated contract tests:
there is no side-effect-free successful Basic endpoint, explicitly reported as
`notProbed`. Gateway token probes use malformed bodies that never reach publishing.

## Internal Apply Draft

`apply-json-release.sh` now has its own early fail-closed exit. The unreachable locking, idle checks, JSON snapshotting, drop-in switching and restoration code remains a draft for review, **not an operational runbook or an alternative release entry point**. Its health checks and JSON/drop-in backup do not resolve the P1 findings above. Any future release design must verify actual target/PIDs/working directories, authenticate MQTT readiness, bind approved bytes and rehearse complete recovery before enabling service changes.

Production MySQL cutover requires a separate final data import, field/resource reconciliation, writer handoff, transaction/business validation and explicit rollback plan. Neither the JSON package, hosted rehearsal nor manual release approval should be described as MySQL going live.
