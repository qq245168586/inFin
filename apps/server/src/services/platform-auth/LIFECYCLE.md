# Durable venue lifecycle

The platform transaction records the complete event and two delivery rows before
commit. No network request runs under its mutation locks. Every venue has a
continuous persistent revision (1, 2, ...); deletion does not remove the counter.
Imported projections may bootstrap with revision 1 updated/deleted.

Both internal receiver paths take exactly seven fields:
`{eventId,revision,kind,venueId,name,accountNamespace,previousAccountNamespace}`.
eventId is a stable UUID, revision a positive decimal string, and kind is
venue.created/venue.updated/venue.deleted. Create has empty previous namespace;
delete carries the original namespace in both namespace fields. Service-token
authentication is mandatory. ACK must match `{eventId,revision,status:'applied'}`.

Per-recipient leases use UUID CAS and PostgreSQL time. Earlier unacknowledged
revisions block later revisions for that venue/recipient; other venues proceed.
Lost ACK, timeout, invalid ACK and SQL errors leave durable pending work. Expired
leases retry the identical event, never a new identity. Each receiver transaction
persists payload hash/inbox receipt with its local effects, rejects gaps/conflicts,
and retains permanent tombstones. Sender settlement serializes the two ACKs.

Name-only updates do not change device bindings. Namespace changes detach the
exact old namespace's devices, revoke pairing credentials and cancel pending
commands while retaining IDs/history. They do not grant control in the new
namespace. Coach terminates local sessions while retaining historical namespace,
supersedes all old pending namespace messages, and refreshes only the new one.
Unknown/in-flight sends block ACK rather than erase delivery evidence. Deleted
coach bindings produce durable course-release intents. Receipt ACK means local
effects/intents are committed, not that hardware or downstream release completed.
The platform namespace ledger forbids assigning a retired namespace to another
venue ID; deleting a venue does not free that namespace.

HTTP returns normal 200/201/204 only after both receivers ACK. Otherwise it returns
503 LIFECYCLE_PENDING with localCommitted=true, operation and statusUrl. Query
`GET /api/admin/venues?operationId=<UUID>` with a real superadmin session to check
progress; do not repeat create as if no local write occurred. This is durable
at-least-once projection delivery, not a distributed atomic transaction.

Fresh DDL includes all tables. Existing targets apply explicit
migrations/003-platform-lifecycle.sql. It intentionally refuses any legacy event
row: incomplete old payloads cannot be safely reconstructed from current venue
state. Reconcile those rows explicitly before upgrading, never delete them just
to pass the migration. Startup never executes DDL or fabricates delivered state.
