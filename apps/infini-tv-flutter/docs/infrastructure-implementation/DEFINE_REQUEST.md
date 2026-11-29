# Parent contract additions requested

Parent has supplied `TransportPolicy` and diagnostic redaction defaults plus
`ApplicationFields`. `HttpPolicy.defaults()` now consumes those declarations.
Queue/payload bounds remain injectable with parent composition using generated
defaults. The original request below is retained as decision provenance, not an
alternative default policy (parent approved 8/20/20-second HTTP timeouts).

Additional entropy-domain declaration supplied and consumed:
`DiagnosticPolicy.byteValueCount` with value 256, distinct from
`PairingPolicy.byteValueCount`. Diagnostic ID seed length and filename capture
index consume `idEntropyBytes`/`filenameIdGroup`. No entropy literal remains.

Do not edit generated declarations or introduce these defaults in features.
Please add reviewed declarations to root `contracts/tv_define.yaml` for:

1. HTTP connect/send/receive timeouts, GET attempt bound and retry delay. POST
   attempts remain one; auth never invokes logout. Proposed 8s/15s/30s, 3 GET
   attempts, 1s delay, subject to parent approval.
2. Media pending queue capacity and maximum MQTT payload bytes. Proposed 32 and
   262144. Constructors require explicit values until definitions exist.
3. Identity/preferences/schedule JSON store keys. Store accepts parent-owned keys
   without embedding a duplicate persistence schema.
4. MQTT namespace syntax: normalized lowercase ASCII segment, letters/digits,
   underscore/hyphen/dot only; reject MQTT wildcards, slash and reserved unbound
   marker as a venue. Device identifiers normalize uppercase. Reject conflicting
   venueId/accountNamespace/namespace aliases. Assign permits a new venue only
   for the explicitly addressed device on the currently subscribed control topic.

Existing definitions are used for headers/topics/message types/JSON fields,
media retry, screen mapping and diagnostic limits. Missing numerical policy
values are injected, not silently assigned. Transport format syntax (SHA-256,
HTTP status classes, secure URI schemes, NDJSON, MQTT protocol port) is not a new
business declaration. Update package identity/signature isolation stays parent
and native-owned; do not infer install permission from successful byte validation.
