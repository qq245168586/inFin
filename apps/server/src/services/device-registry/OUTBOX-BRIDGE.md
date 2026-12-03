# Device Dispatch and Sole Publisher

Device owns dispatch.ts, http-dispatch.ts, schema.sql and explicit existing-DB
migration migrations/003_dispatch.sql. Coach owns coach-control/device-dispatch.ts
and publisher-main.ts. Only that sole publishing authority owns the connected
MQTT transport. Device has no MQTT client, HTTP publish fallback or dispatch timer.

## Durable Intent

New device_jobs and device_job_dispatch rows commit with the business mutation.
Job UUID is the stable dispatch identity; operation_id groups HTTP action fanout.
Migration does NOT enroll historical pending jobs. Runtime needs SELECT/INSERT/
UPDATE on the new table and USAGE/SELECT on its identity sequence. Startup checks
readiness without DDL.

Each command has a 120-second lifetime. Identical clear-cache/install payloads
(excluding requestedAt) on one binding revision coalesce during that lifetime,
including after a lost successful HTTP response. An in-flight/unknown command
continues coalescing regardless of expiry. Installed clients need no new header.
This deliberately suppresses an identical new click during the window; it is NOT
indefinite exactly-once deduplication without a client request identity.

## RPC Contract

All are POST under /internal/device/dispatch, service-token protected before body
parsing. Public users/cookies cannot claim jobs. Success uses {data:...}; SQL or
dependency failure is 503, invalid input 400, rejected credential 403, method 405.

- claim: {publisherId,leaseMs?} -> null or {jobId,claimToken,leaseUntilMs,
  expiresAtMs,deviceId,bindingRevision,venueId,accountNamespace,commandType}.
  Namespace/venue describe guard scope, not necessarily the fanout target topic.
- admit: {publisherId,jobId,claimToken} -> null or {jobId,claimToken,expiresAtMs,
  topic,payload,qos:0,retain:false}. Payload is original JSON. Repeated admission
  never returns a second send permit.
- settle: {publisherId,jobId,claimToken,outcome,receipt?} -> {settled:boolean}.
  Outcome is published, not-sent or unknown. Published requires matching topic,
  parsed original payload and ISO publishedAt. Repeating the same successful
  receipt is idempotent; stale claim tokens cannot settle another send.

Claim lease defaults to 5s (100ms-30s bounds). Only unadmitted claims can be
reclaimed after expiry. Maximum three attempts, durable 1s not-sent backoff.
Pending head ordering is per device. Expired/stale tasks retire before admission.
No blind retry occurs after a potentially admitted publication.

## Admission and Lock Order

Claim checks binding revision, lifetime and task state; clear/install also check
online/idle, live session and current package. Coach current reads occur BEFORE
device write locks: coach may materialize a session and take its venue lock.

The publisher holds the authoritative coach venue lock, checks live session and
coach outbox ordering, then calls device admit. Admit rechecks locked device
revision/state/expiry/package and commits a durable in_flight gate; it never
calls coach current under the publisher's coach lock. This avoids an RPC lock
cycle. The gate blocks binding, heartbeat and conflicting device writes.

The publisher synchronously admits the original frame through its one connected
transport, with bounded deadline and no offline replay. Coach lock spans this
admission/result path. This is coordinated admission, NOT a cross-database
transaction or Broker fencing proof. Package checks remain snapshots, not leases.

Published stores the durable receipt and releases the device gate. not-sent may
release/retry ONLY when transport admission is known not to have occurred. Any
admit response, send or settlement uncertainty stops the publishing authority and
retains/quarantines the device gate. Unknown gates NEVER auto-expire, unlock or
replay, including after restart. Operator reconciliation of Broker authority and
the uncertain job is required; no public/automatic reset endpoint exists. Already
admitted MQTT frames cannot be recalled.

## HTTP Feedback

createDeviceOwner installs DeviceJobDispatch as delivery port. Confirm waits for
every operation job's durable published receipt: insertion, claim and admission
are NOT success. Control/task routes return 502 on publisher absence, timeout,
failure, expiry/cancellation or unknown result without resetting/re-enqueuing
intent. Admin bind/unbind retain legacy best-effort notification after persistence.
Caller timeout stops waiting, not committed intent; a confirmed retry can return
the stored receipt.

INFINI_DEVICE_DELIVERY_TIMEOUT_MS bounds waiting (default 4000ms, 1-60000ms).
MQTT_TOPIC_CONTROL retains the established infini/tv/control default; device and
publisher configuration must agree. Publisher CLI explicitly requires
INFINI_COACH_DEVICE_DISPATCH=1 plus its Broker/PG/authority configuration.

Legacy controls use QoS 0. Published means successful MQTT.js transport callback,
NOT Broker PUBACK or physical TV execution. The real-Broker test separately
observes matching frames at a subscriber.

## Verification and Remaining Acceptance

Real PG tests cover concurrent claim/admit, stale leases, SQL rollback, unknown
gates across restart, revision/session/package/expiry guards, retry coalescing,
HTTP token boundaries and real receipt waiting. The local Mosquitto test uses
separate coach/device PG databases, the actual coach dispatcher and one shared
sole transport. Clear/install frames match receipts; retry does not duplicate;
live sessions block clear; disconnect leaves unknown quarantine.

Fully independent service-process E2E, production Broker ACL exclusivity, reviewed
unknown-job recovery, migration/import audit and physical TV execution remain
joint release acceptance. No production operation, commit or deployment occurs
in this device task.
