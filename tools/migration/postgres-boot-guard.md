# PostgreSQL Boot Guard

Post-cutover configuration generator only. Requires explicit acknowledgement that
PG is the sole production authority (durable `everOpened=true` remains required).
Does not inspect that record, apply units, run commands, enable services, touch
production files, edit Nginx/TMY, or start/stop/reload anything.

```sh
node tools/migration/postgres-boot-guard.mjs \
  --post-cutover-pg-authoritative \
  --maintenance-flag /var/lib/infini/deploy-maintenance.flag \
  --out /private/tmp/infini-pg-boot-guard-review
node --test tools/migration/postgres-boot-guard.test.mjs
```

Use an absolute NEW staging directory with an existing parent. Existing outputs
are never overwritten. Production/system destinations and symlinked parents
resolving into them are rejected. Partial output is retained, not retried in place.
API: `generateBootGuard({pgAuthoritative:true, maintenanceFlag})` returns `files`,
`enableUnits`, `manualStartUnits`, `applied:false`; `writeBootGuard(input, out)`
writes those files plus `boot-guard-plan.json`. No env files are read or sourced.

## Generated Policy

- One `infini-pg-boot-guard.service`: root oneshot, `RemainAfterExit=yes`, bounded
  start time, asserts the existing `/var/lib/infini` directory, then touches the
  existing maintenance path. It creates a missing flag without truncating an
  existing flag's contents. The directory/flag must be root-controlled, not symlinks.
- Nine `infini-candidate-*.service.d/90-pg-boot-guard.conf` drop-ins, to accompany
  the already installed candidate units, not replace them. Every service requires
  and starts after the guard. The five DB owners also require/start after
  `infini-pg-verify.service`. Gateway wants and starts after all seven owners.
- Exactly eight HTTP services get `[Install] WantedBy=multi-user.target` and are
  listed in `enableUnits`. The guard is pulled in by dependencies, not enabled alone.
- Publisher requires/starts after guard, PG and `emqx.service`, keeps `Restart=no`,
  has no install section, and is only listed in `manualStartUnits`. Its existing
  authorization condition and configuration checks remain intact. No condition
  file is created. No new service pulls in publisher; no legacy unit is generated.

Scalar paths follow candidate-config's literal-path rule; command arguments use
word quoting. Paths/unit names in generated systemd configuration are fixed,
not interpolated from arbitrary caller input.

## Operator Application and Opening

1. Keep maintenance closed; verify PG-only authority, final artifact/config,
   database restore, old publisher fencing and fixed concurrency regression.
2. Review/copy the guard unit and drop-in directories into `/etc/systemd/system`.
   Verify all nine final merged candidate units and guard with
   `systemd-analyze --man=no verify`; require zero exit AND no stderr warnings.
   Verify the actual PG/EMQX units exist. This generator does not provide them.
3. After approved installation, daemon-reload and explicitly start the guard.
   Confirm its successful active/exited state and real HTTPS maintenance response.
   Existing running HTTP services do not retroactively run newly added dependencies.
4. Enable ONLY the eight units in the plan. Independently remove stale boot links,
   timers or supervisor jobs for old JSON/MQTT services and publisher. A drop-in
   cannot undo pre-existing enablement. Do not bulk-enable every service file.
5. On reboot, the guard runs before new HTTP services, PG is pulled in for DB
   owners, and gateway pulls in owners. Publisher remains manual. Validate the
   full boot sequence during an approved window before claiming reboot acceptance.
6. Check PG, all owner/gateway readiness, platform lifecycle, Broker HTTP auth,
   exclusive publisher rights and uncertain outbox/device deliveries. Only then
   manually authorize/start publisher, verify sustained delivery, and finally
   remove maintenance. Never clear `everOpened` or reopen old JSON.

Ordering is NOT readiness. `After` orders systemd jobs; `Type=simple` peers may
still be initializing. A failed dependency can require a later explicit start;
there is no automatic retry/reconciliation policy here. Gateway `Wants` does not
make owner readiness mandatory. Platform lifecycle can write while HTTP is closed.
Guard failure blocks new services, but does not control Nginx: before guard
completion an already enabled proxy can return an upstream error rather than 503.
This artifact intentionally does not edit or restart shared Nginx/TMY.

Within one boot the guard stays active after an operator removes maintenance;
restarting an HTTP owner does NOT recreate the flag. An explicit guard restart
does recreate it; the next OS boot runs it anew. A flag neither stops publisher
nor drains in-flight requests. On uncertainty reclose admission, explicitly stop
publisher and reconcile Broker/PG authority before a manual restart. Do not change
publisher to auto-restart or auto-enable it as a recovery shortcut.

Tests use disposable directories and fixture peer units. Native parser validation
is skipped explicitly where `systemd-analyze` is unavailable; it never starts
fixture services and is not production boot/readiness evidence.
