# Backend GitHub Actions

The public `qq245168586/inFin` repository is a monorepo without submodules. Its backend workflow is `.github/workflows/backend.yml`. GitHub protection settings and release approval configuration are **not yet verified or complete**. Adding this file does not provision those settings or enable automatic production delivery.

The coordinating agent reports a read-only confirmation of GitHub ADMIN authorization; this is not evidence that protection rules were configured or that CI passed. Hosted validation remains pending push. Shadow-test TCP configuration support is implemented, with 4/4 configuration/socket checks reported locally; the local MySQL instance disables TCP and was not reconfigured. A real TCP run remains for GitHub CI. The final backend run and complete root `--coverage` run both reported exit 0 (root 9/9); results and coverage are in the [acceptance log](../../docs/architecture/backend-migration-acceptance-20261129.md), not a hosted CI report.

**Both production entry points are fail-closed:** no arguments to `workbench-deploy-server.sh` exit nonzero before build/remote work, and `apply-json-release.sh` exits early too; only `--package-only` remains available. Four P1 gates remain open: pre-stop effective configuration validation, authenticated/connected MQTT health, approved commit/artifact binding and complete recovery rehearsal. `release-gate.test.mjs` checks both entries in backend CI, with 2/2 reported locally. No ENV flag or environment approval may bypass either block. The user has authorized downtime and phased release; engineering readiness, not missing authorization, blocks deployment. See [Backend Delivery](backend-delivery.md).

## Triggers and Outputs

| Event | Verification | JSON runtime artifact | Release approval |
| --- | --- | --- | --- |
| PR targeting `main` | GitHub merge commit | No | No |
| Push to `codex/**` | Pushed commit | No | No |
| Push to `main` | Pushed final commit | Yes, after success | No |
| Dispatch on `main`, `package-only` | Exact supplied final SHA | Yes, after success | No |
| Dispatch on `main`, `request-release-approval` | Exact supplied final SHA | Yes, after success | Protected environment, after verification |

All jobs use GitHub-hosted Ubuntu 24.04. Verification uses Node 22, pnpm 10.11.0, frozen per-app dependencies and a disposable MySQL 8.0 service with a dynamically assigned host port. Its literal password is public **test-only data**, never a production password. No persistent database volume or production connection is used. Checkout disables submodules and persisted credentials and rejects gitlinks.

`bash tools/migration/verify-backend.sh` runs the backend gate, including HTTP contracts, build, MQTT checks and isolated MySQL rehearsal. The script creates a fresh trace directory and removes it on exit. **112/112 method/path hits, when reported, mean request-path reachability, not complete business, authorization, transaction, consistency or edge-case coverage.** Logs, not a hardcoded claim, provide the actual results.

Main-only packaging invokes `workbench-deploy-server.sh --package-only NEW_ARCHIVE`, which rebuilds and re-verifies in an empty directory without contacting production. The seven-day runtime artifact contains `runtime.tgz`, `SHA256SUMS` and a commit/run manifest. PRs and `codex/**` pushes never produce this release artifact or enter approval.

Every run also attempts to retain a separate seven-day `backend-reports-*` diagnostic artifact and job summary, including installation, verification and package logs for stages that executed. `always()` preserves failure reports; Bash pipefail prevents `tee` from masking failures. Skipped stages are not passes. A hard runner termination can prevent uploads. These reports are not deployable artifacts; raw databases, storage and temporary traces are not uploaded.

There are no tag triggers, automatic tag pushes, `pull_request_target`/`workflow_run` triggers, self-hosted jobs or production secret references. All tokens have at most read-only repository access; the approval job has no token permissions. Diagnostic upload uses the Actions artifact service, not a repository write token. The archive is **JSON-compatible**, not a MySQL production cutover.

## Required Configuration

| Item | Required action / current boundary |
| --- | --- |
| Source | Commit the workflow, migration scripts, fixtures, app/shared dependencies and frozen lockfiles together after review. Untracked local code is not present in a hosted checkout. |
| Hosted runner | Enable GitHub Actions and allow `ubuntu-24.04`, the pinned official Actions, public package registries and Docker Hub. No private/self-hosted runner is needed. The first hosted run remains required. |
| Secrets | **No custom secrets required.** Do not expose production credentials to repository/organization scope accessible to same-repository PR or integration-branch workflows. Do not add a private submodule read token. |
| Repository variable | Leave `INFINI_RELEASE_APPROVAL_READY` unset until the environment protections below are configured and independently reviewed; only then set it to literal `true`. This flag is an operator assertion, not a settings audit. |
| Approval environment | Pre-create `infini-json-release-approval`; permit only branch `main`, no tags; require an independent reviewer, prevent self-review and disable administrator bypass. Store **no production secrets** here. YAML does not configure these protections. |
| Branch protection | Protect `main`, require `Backend verification` and review of workflow/deployment changes through required reviews/CODEOWNERS; disallow force pushes and bypasses. Review outside-contributor runs. |
| Public data safety | Audit source, fixtures, logs and artifacts for real credentials/customer data before publishing. A packaging allowlist is not a secret scanner. Never import production storage or backups into this public repository. |
| Action maintenance | Review updates to the three pinned official Action commits through a PR; do not silently change pins during release. |

No remote settings are configured by this integration. A successful local syntax check is not a green GitHub run, proof of complete business coverage, or release authorization.

## Manual Approval

1. After the reviewed final commit is on protected `main`, dispatch this workflow on `main`. Supply its full 40-character SHA, not a branch name, abbreviated SHA or earlier baseline. Manual requests on `codex/**`, other branches or tags are rejected. `package-only` is the default and needs no approval environment/flag.
2. Select `request-release-approval` only after the configuration checklist is complete. A missing readiness flag fails closed. The workflow verifies and packages the same SHA before the environment job becomes eligible; mismatched SHAs are rejected.
3. The independent reviewer checks the exact commit, run attempt, test/failure logs, artifact checksum/content and recovery plan before approving. Do not allow the workflow to implicitly create a missing environment, because such an environment has no protection rules.
4. Approval records evidence only. Even a successful GitHub environment deployment record does **not** mean production was deployed or unlock the blocked local script. There is no downstream executor or production credential wiring. `INFINI_RELEASE_APPROVAL_READY` controls only eligibility to request approval, never production execution. Follow [Backend Delivery](backend-delivery.md) for the four open P1 gates; do not invoke the internal apply draft.

Future automated execution requires separate review: an isolated ephemeral trusted executor inaccessible to PR/integration jobs, enforced runner access restrictions (labels alone are insufficient), pinned Workbench CLI, verified cloud connectivity, least-privilege credential provider or protected production-environment secrets, explicit instance/region and serialized deployment. Exact credential names/wiring remain undecided until an authentication mode is selected. Keep any future deployment behind explicit dispatch, same-final-SHA verification and a separate protected production environment.

## References and Validation

- [GitHub workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [GitHub deployment environment protection](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)

Local validation covers YAML structure, embedded shell syntax and trigger/approval guard cases. `actionlint` and a hosted integration run remain separate acceptance checks; no production operation is part of workflow installation.
