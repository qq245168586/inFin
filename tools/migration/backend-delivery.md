# Backend Delivery

This repository delivers a **JSON-compatible backend runtime**. MySQL checks are isolated import/readback and asset-catalog rehearsals. They do not implement or certify production business-write migration, transaction coverage, a single-writer handoff or database cutover. Production remains JSON until a separately reviewed migration is explicitly authorized and verified.

**Production release is currently blocked in code at both entry points.** The no-argument `workbench-deploy-server.sh` exits nonzero before building or contacting a host; `apply-json-release.sh` also exits early before service changes. Only `--package-only NEW_ARCHIVE` remains available. No environment flag or CI approval bypasses these blocks. The user has authorized Infini downtime and phased release; unmet engineering gates, not missing user authorization, prevent deployment.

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
bash tools/migration/workbench-deploy-server.sh --package-only /tmp/infini-runtime.tgz
```

The output file must not already exist. This mode exits before Workbench calls. The archive packages runtime code, not production JSON, assets or credentials. Audit source and archive contents before public upload; code-only selection is not proof that source files contain no secrets.

## Four Open P1 Release Gates

| Gate | Confirmed gap and required evidence |
| --- | --- |
| Pre-stop runtime configuration | No accepted validation of the actual server configuration before downtime. The running processes still depend on old source defaults for required Basic/MQTT values. Authorized operations must preserve those effective values in protected server configuration and verify compatibility before any stop, without printing or publishing secrets. |
| Authenticated MQTT health | Existing health checks do not establish MQTT `connected` state or successful authentication/publish/subscribe. Generic process/API health is insufficient; accepted readiness and recovery checks must exercise authenticated MQTT behavior. |
| Approved commit/artifact binding | Local rebuild is not enforced as the approved final commit/artifact. A clean checkout instruction or uploaded checksum alone does not bind authorization to those bytes. Require an audited immutable commit/artifact binding and fail-closed mismatch tests. |
| Complete recovery | JSON and systemd drop-in snapshots are not a full recovery rehearsal. Validate protected configuration, assets/media, binaries, authoritative data and service recovery together; preserve legitimate writes and demonstrate rollback health. |

All four remain open. Closing them requires implementation, independent review and recorded rehearsal, followed by a release decision within the user's authorized phased rollout. Do not remove either block for convenience, invent an ENV unlock flag, execute the unreachable upload tail, or invoke the internal apply draft as an alternative. No production deployment is enabled or performed in this round because the engineering gates are unmet, not because the user withheld authorization.

## Internal Apply Draft

`apply-json-release.sh` now has its own early fail-closed exit. The unreachable locking, idle checks, JSON snapshotting, drop-in switching and restoration code remains a draft for review, **not an operational runbook or an alternative release entry point**. Its health checks and JSON/drop-in backup do not resolve the P1 findings above. Any future release design must verify actual target/PIDs/working directories, authenticate MQTT readiness, bind approved bytes and rehearse complete recovery before enabling service changes.

Production MySQL cutover requires a separate final data import, field/resource reconciliation, writer handoff, transaction/business validation and explicit rollback plan. Neither the JSON package, hosted rehearsal nor manual release approval should be described as MySQL going live.
