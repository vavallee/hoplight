# API

The full operation list is the OpenAPI document served at `/api/v1/openapi.yaml` (source: `internal/api/openapi.yaml`). Each operation's `x-permission` names the permission it requires.

## Authentication

Browsers use the session cookie. Scripts use a personal API token: create one under **Account → API tokens**, or with `POST /api/v1/tokens`.

```sh
curl -H "Authorization: Bearer hl_..." https://hoplight.example.com/api/v1/contacts?type=2
```

The token's effective permissions are its scopes intersected with its owner's current role.

## Conventions

- JSON in and out. Request bodies are decoded strictly, so unknown fields are a 400.
- Errors have the shape `{"error": "human message", "code": "machine_code"}`. Mesh-specific statuses:

  | Status | Meaning |
  |---|---|
  | 503 | The radio is not connected |
  | 504 `no_response` | The node did not answer. For a repeater login this is also what a wrong password looks like: MeshCore stays silent. |
  | 504 `timeout` | The radio itself did not answer |
  | 502 `device_error` | The radio rejected the command (e.g. table full) |
  | 409 | Another diagnostic run is in progress |

- Public keys are 64 lowercase hex characters. Timestamps from the radio (`sender_timestamp`, `last_advert`) are Unix seconds. Server-side timestamps on packets, messages, observations and samples (`received_at`, `heard_at`, `ts`) are Unix milliseconds. `contacts.last_seen` and `first_seen` are Unix seconds.
- `since=` accepts a Go duration (`24h`, `90m`) or an absolute Unix-millisecond value.

## Repeater reachability

`GET /api/v1/contacts/{key}/reachability` (permission `read`) says whether a node is answering, from what HopLight has stored. `GET /api/v1/network/repeaters` carries the same `state`, `since`, `last_reply_at`, `last_reply_kind`, `last_heard_at`, `expected_interval_secs`, `reply_window_secs`, `attempts_since_reply` and `last_attempt_at` as a `reachability` object on each node that is a known contact. All times are Unix milliseconds.

The reply window W is twice the repeater poll interval (`HOPLIGHT_REPEATER_POLL`) for a favourite, unblocked repeater or room server that HopLight polls, and one hour for any other node. `expected_interval_secs` is the poll interval, or null when the node is not polled.

| `state` | Rule (checked in this order) | `since` |
|---|---|---|
| `never_replied` | No reply is recorded for the node | null |
| `answering` | The latest reply is at most W old | null |
| `heard_not_answering` | The latest reply is older than W, but something from the node (a packet, an advert, a reply) was heard at most W ago | latest reply + W |
| `silent` | Neither | max(latest reply, last heard) + W |

`since` is the moment the better state's window ran out, not an observed change, and is null where the stored times cannot say.

A reply is an answer to any request HopLight sent to the node. Every request is logged with whether it was answered, and each answered one counts as a reply of its kind (`last_reply_kind`): `login` (a refusal is an answer too), `status`, `telemetry`, `neighbours`, `cli`, `trace` (a trace aimed at the node), `owner`, `acl` and `path` (path discovery). Status, telemetry and neighbour answers stored before the log existed still count. A request that did not reach the air (refused for a rate limit or a bad argument, or cancelled) is not logged. Data older than the retention window is gone, so `never_replied` means none within what is stored.

Attempts are reported beside the state and never change it. `attempts_since_reply` is the number of unanswered requests sent after the latest reply, or all of them when there has been none; `last_attempt_at` is when HopLight last sent any request, answered or not (null if never). So `never_replied` with `attempts_since_reply` > 0 reads "asked N times, no answer since `last_attempt_at`", and `never_replied` with 0 reads "not asked yet". An answering node with `attempts_since_reply` > 0 is the sign of a link that is starting to fail. The poller (`HOPLIGHT_REPEATER_POLL`) is what makes unanswered requests accumulate without anyone asking.

The full response also has `last_advert_at`; `route` (`direct`, `remote` or `unknown`) with `hops` and `route_source` (`out_path`, the stored route, else `last_hops`, the hop count of the last packet heard from the node); `out_path_len` and `out_path` as the radio stores them; `hash_size`; `path`, the stored out path with the relay nearest this radio first and relay names where the hashes resolve; `last_hops`; `path_disagrees` (a stored out path and `last_hops` give different hop counts); `has_saved_password`; and `clock_skew_secs` / `clock_status` from the node's adverts over the last 7 days (as on the Clocks page; positive means the node's clock is ahead).

## Remote routes

Three read endpoints (permission `read`) describe the part of a repeater's connection that crosses relays. Times are Unix milliseconds; `from` and `to` accept RFC 3339 or Unix milliseconds, and `since` (as above) stands in for a missing `from`.

- `GET /api/v1/contacts/{key}/route-history` lists the stored route to the node over time, oldest first. Each entry is a stretch during which the stored out path stayed the same: `route` (`direct`, `remote`, or `unknown` for no stored route, which floods), `hops`, `hash_size`, `path` (relays with names, nearest this radio first), `first_seen`, `last_seen` (when it was last read back as stored), `until` (when the next route replaced it, null for the current one), `heard_hops` and `heard_count` (hop count of the latest packet heard from the node while the route was stored, and how many were counted). `changes` is the number of route changes inside the range. Routes are recorded from migration `0007` onward, whenever the stored out path is written; the simulator's seeded history includes one change for its remote repeater.
- `GET /api/v1/contacts/{key}/route-segments` returns every hop of the route from this radio to the node, not only the ones touching it: `nodes` (my radio, each relay, the repeater) and `segments` (`index`, `from`, `to` as nodes, `samples`). A sample is one trace that covered the hop: `ts`, `trace_id`, `fwd_snr` (the SNR at which the hop's second node heard the first, towards the node), `rev_snr`, `sf`, `source`. A trace covers a hop when its path visits both ends next to each other; a trace hash that fits two nodes of the route is not used. `source` of the response is `out_path` (relays from the stored route), `trace` (from the newest trace through relays when no route is stored) or `none`. `GET /contacts/{key}/links` is unchanged.
- `GET /api/v1/contacts/{key}/reached-through` lists nodes that are reached through this one: those whose stored out path passes it (`evidence` `out_path`) and those whose adverts heard in the range arrived with its hash in their path (`advert`). Each node has `last_seen`, `count`, and `via` entries with `position` and `of` (this repeater is relay `position` of `of`, counted from this radio for `out_path` and from the node for `advert`). A hop whose hash also fits another known relay is `ambiguous`: it may be another node. Hashes are resolved as on the Path tab.

## Event stream

`GET /api/v1/ws` (WebSocket, same authentication). Each message is a JSON object:

```json
{"seq": 1234, "type": "message.new", "ts": "2026-12-10T12:00:00Z", "data": {...}}
```

The first message has type `hello`, with `data.radio` (current radio state) and `data.version`. `seq` is monotonically increasing. A gap means events were dropped because the client fell behind; refetch over REST.

| Type | Data |
|---|---|
| `radio.status` | Radio state (connection state, device, self info, battery, error) |
| `radio.info` | `{device, self}` after a config change |
| `radio.stats` | A radio sample (noise floor, last RSSI/SNR, airtime, battery) |
| `contact.upserted` / `contact.deleted` | A contact / `{public_key}` |
| `channel.upserted` / `channel.deleted` | A channel / `{id}` |
| `message.new` / `message.updated` | A message. Updates carry DM delivery status (`sending` → `sent` → `delivered` / `failed`) and channel `heard_count`. |
| `packet.rx` | A captured packet with `route`, `type`, `hops`, `hash_size`, `summary`, `decrypted`, `duplicate`, and decoded `detail` |
| `advert.heard` | `{contact, new: true}` when a node is heard for the first time |
| `trace.result` | Trace outcome |
| `path.discovered` | Path discovery outcome |
| `status.result` / `telemetry.result` | Repeater status / LPP telemetry |
| `neighbours.result` | `{public_key, neighbours}` a repeater's neighbour table was fetched |
| `node.request` | `{public_key, kind, answered, at}` HopLight sent a request to a node (`kind` as `last_reply_kind`); `at` is Unix ms. Sent whether or not it was answered. |
| `discover.response` | One NODE_DISCOVER reply |
| `repeater.cli` | Remote CLI exchange (only to holders of `repeater:admin`) |
| `diag.run` | `{id, status, result}` progress of a diagnostic run |
| `marker.created` / `marker.updated` / `marker.deleted` | An event marker on a node (see below) |
| `log` | Operator-facing warnings (e.g. radio contact table full) |

## Event markers

An operator can mark an event on a node's timeline ("antenna moved", "battery swapped") to compare before and after.

| Request | Permission | |
|---|---|---|
| `GET /api/v1/contacts/{key}/markers?from=&to=` | `read` | Oldest first; `from` and `to` are RFC 3339 and inclusive; at most 1000 |
| `POST /api/v1/contacts/{key}/markers` | `network:diagnose` | 201 with the marker |
| `PATCH /api/v1/contacts/{key}/markers/{id}` | `network:diagnose` | Change `at`, `kind`, `label` or `note` |
| `DELETE /api/v1/contacts/{key}/markers/{id}` | `network:diagnose` | 204 |

A marker is `{id, public_key, at, kind, label, note, readings, created_by, created_at}`, with times in RFC 3339. Create takes `at` (default now), `kind` (`antenna`, `power`, `firmware`, `config` or `note`), `label` (required, at most 80 characters), `note` (at most 1000 bytes) and `readings` (a JSON object of at most 2048 bytes, such as the SNR and RSSI at the moment an antenna position was marked). Writing is permitted to the operator role rather than only `repeater:admin`, because a marker records what someone did on site and sends nothing over the air. Every write is audited as `marker.create`, `marker.update` or `marker.delete`, and published on the event stream.

With a metrics exporter enabled, a created or changed marker is written as measurement `hoplight_marker` (InfluxDB; the `marker` measurement name in the PostgreSQL table) stamped with `at`, with tags `node` (12 hex digits) and `kind`, string field `label` and numeric field `marker` = 1. In PostgreSQL the label is stored in the row's `tags`. Deleting a marker does not remove the point already exported, and changing a marker's `kind` writes a second point. In Grafana, use the measurement as an annotation query on `hoplight_marker`, with `label` as the text.

## Diagnostic runs of one repeater

`GET /api/v1/diag/runs` (permission `read`, newest first, `limit` up to 500) takes an optional `repeater=<64 hex characters>`. It then returns only the link tests whose `params.repeater` is that key and the repeated traces whose `params.target` is that key, compared case-insensitively and in full. A value that is not a full public key is a 400. Without the parameter the list is unchanged.

## Transmit pacing

`GET /api/v1/radio/tx` (permission `read`) reports the pacing a request that transmits would meet now, so a client can show the queue and a countdown before sending one. It sends nothing.

| Field | Meaning |
|---|---|
| `min_gap_ms` | Least time between two transmissions from this radio (`HOPLIGHT_RADIO_TX_MIN_GAP`) |
| `next_allowed_at` | When the next transmission may start, Unix ms; null when one could start now |
| `queued` | Requests waiting for a slot |
| `estimated_wait_ms` | Time to the next slot plus `min_gap_ms` for each queued request. Count down from this rather than from `next_allowed_at`, so a client clock that is off does not matter. |
| `queue_limit_ms`, `busy` | An interactive request that would wait longer than `queue_limit_ms` (20 s) is refused; `busy` is true when `estimated_wait_ms` is above it. Diagnostic runs and the repeater poller wait however long it takes. |
| `user_limit_per_minute`, `user_used` | How many transmissions the calling user may start per minute (20) and has started in the last minute; both 0 for a caller that is not a signed-in user |

A diagnostic run also spaces its own traces; that spacing is `min_spacing_secs` on `GET /api/v1/diag/policy`. `node.request` events are published when a request is sent, so a client that watches the event stream can refetch this after each one.

## Spreading factor with each sample

The radio's spreading factor is stored with each trace and each neighbour snapshot when it is recorded, null for rows from before this was kept (or when the radio's settings were unknown). `GET /api/v1/contacts/{key}/links` returns it as `sf` on every `LinkSample`; stored neighbour entries and trace records carry `sf`, and the `trace.result` event carries `sf` and `route`. Compute a historical margin as SNR minus the decode limit at that sample's `sf` (table below), not at the radio's current one; use the current one only when `sf` is null.

## Decode limits

`GET /api/v1/radio` also returns `decode_limit_db` (the demodulator SNR limit at the connected radio's spreading factor, `null` when it is not connected) and `decode_limits` (`[{sf, snr_limit_db}]` for SF5 to SF12). A packet received with an SNR below the limit is not decoded; SNR minus the limit is the link's margin.

| SF | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
|---|---|---|---|---|---|---|---|---|
| Limit (dB) | -2.5 | -5 | -7.5 | -10 | -12.5 | -15 | -17.5 | -20 |

Values are from the LoRa receiver table of the Semtech SX1261/SX1262 datasheet (DS.SX1261-2). They are defined in `internal/lora` and mirrored in `web/src/lib/loraLimits.ts`.

## Webhook payloads

Integrations deliver this envelope:

```json
{"event": "message.dm", "ts": "...", "text": "DM from Alice: hi", "data": { ...message... }}
```

Event selectors: `message.dm`, `message.channel`, `node.new`, `radio.status`, `packet.rx`, `diag.finished`.

When a secret is configured, each request carries:

```
X-HopLight-Event: message.dm
X-HopLight-Delivery: <random id>
X-HopLight-Timestamp: <unix seconds>
X-HopLight-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + body)>
```

Verify the signature with a constant-time comparison, and reject timestamps older than a few minutes.

MQTT publishes the same envelope to `<prefix>/<event with dots as slashes>`, e.g. `hoplight/message/dm`. Radio status is published retained to `<prefix>/status`, and `<prefix>/online` is maintained through the MQTT last-will message.
