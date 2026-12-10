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
| `discover.response` | One NODE_DISCOVER reply |
| `repeater.cli` | Remote CLI exchange (only to holders of `repeater:admin`) |
| `diag.run` | `{id, status, result}` progress of a diagnostic run |
| `log` | Operator-facing warnings (e.g. radio contact table full) |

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
