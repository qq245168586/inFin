#!/usr/bin/env bash
# No production host adapter is enabled until all release module contracts are accepted.
set -euo pipefail
echo 'Production release blocked: this apply draft has not passed configuration, MQTT, artifact and recovery acceptance.' >&2
exit 1

# Integration contract (intentionally unreachable; no ENV unlock flag):
# - release-recovery.mjs exports createRecoverySnapshot, rehearseRecovery and
#   runRecoveryTransaction, plus RECOVERY_HOST_METHODS for an injected host adapter.
# - Runtime-preflight and approved-artifact verification remain separate owners.
# - Operate only infini-platform and infini-mqtt-client. Never stop TMY, restart
#   shared nginx, affect TMY routing, or select arbitrary units from arguments.
# - Lock and fence/drain Infini HTTP/upload/control/background writers. Keep EMQX's
#   authentication HTTP callback on 3100 reachable; do not blindly stop that listener.
#   Main owns an Infini-only external routing barrier and auth continuity strategy.
# - Inventory all unit fragments/drop-ins/EnvironmentFiles and effective cat/show,
#   JSON, media, APK roots, full retained runtime roots and old cwd/entry pointers.
# - Copy actual bytes into a private backup, hash its manifest, restore into a NEW
#   isolated directory and compare full inventories/contents. Never rehearse on live data.
# - Only then delegate to preserve-runtime-config.mjs for root:root 0700 backup parent
#   and 0600 compat.env. Old env files stay untouched; systemd reads the overlay
#   through a temporary Infini-only EnvironmentFile drop-in before lowering privileges.
# - Candidate acceptance uses copied rehearsal data and loopback !=3100, with external
#   writes fenced and EMQX auth reachable; no live control-publisher side effects.
# - Stop candidate, recheck unchanged live sources and approved artifact, then install
#   only candidate configuration. Activate formal Infini ports only after acceptance.
# - Failure re-fences Infini writers, restores old config/binaries, and KEEPS current JSON,
#   media and APK writes. Check old-runtime data compatibility; leave maintenance held.
# - Main must implement durable phase journaling/signal recovery, exact source discovery,
#   root ownership/ACL/xattr/SELinux restoration, authenticated MQTT health, artifact
#   binding and space preflight (including runtime copies + isolated rehearsal).
# - Recovery helpers and mock-host tests alone do not satisfy production acceptance.
