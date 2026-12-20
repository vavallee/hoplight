# Configuration

HopLight reads its configuration from environment variables only. Any variable can also be given as `<NAME>_FILE`, pointing at a file that contains the value; use this for secrets mounted from Docker or Kubernetes secrets. Invalid configuration stops startup, and every error is listed.

## General

| Variable | Default | Description |
|---|---|---|
| `HOPLIGHT_BASE_URL` | `http://localhost:8080` | Public URL. Used for cookie security, CSRF and WebSocket origin checks, and the OIDC redirect URI. |
| `HOPLIGHT_LISTEN` | `:8080` | HTTP listen address |
| `HOPLIGHT_METRICS_LISTEN` | *(empty)* | Separate unauthenticated listener for `/metrics` (e.g. `:9090`). When empty, `/metrics` is served on the main listener and requires `read` permission. |
| `HOPLIGHT_DATA_DIR` | `/data` | Database and generated key location |
| `HOPLIGHT_SECRET_KEY` | *(generated)* | Base64-encoded 32-byte key for secrets at rest. Generated into `<data>/secret.key` if unset. |
| `HOPLIGHT_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `HOPLIGHT_LOG_FORMAT` | `json` | `json` or `text` |
| `HOPLIGHT_TRUSTED_PROXIES` | *(empty)* | CIDRs whose `X-Forwarded-For` (and, in proxy mode, identity headers) are trusted |
| `HOPLIGHT_PACKET_RETENTION` | `720h` | How long raw packets, advert observations, telemetry, radio samples, neighbour snapshots and traces are kept |
| `HOPLIGHT_MESSAGE_RETENTION` | `0` | How long messages are kept; `0` keeps them all |
| `HOPLIGHT_CONTACT_RETENTION` | `0` | Remove contacts not heard for this long that are not favourites, blocked, annotated, on the radio, in a direct conversation or holding a saved password; `0` keeps them all |
| `HOPLIGHT_TX_MIN_SPACING` | `30s` | Minimum gap between transmissions in diagnostic runs |
| `HOPLIGHT_EGRESS_ALLOW` | *(empty)* | Private CIDRs that integrations may connect to |
| `HOPLIGHT_MAP_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Raster tile template for the map. An http(s) URL containing `{z}`, `{x}` and `{y}`. Its scheme and host become the only third-party origin the Content-Security-Policy allows, so the host must be one fixed name or address with an optional port: no wildcard, no credentials, and no subdomain placeholder such as `{s}` (use a single tile host instead). A key in the URL is visible to signed-in users. |
| `HOPLIGHT_MAP_ATTRIBUTION` | OpenStreetMap contributors | Credit shown on the map. Rendered as HTML, so only set it to text you trust. |
| `HOPLIGHT_MAX_HOP_KM` | `200` | Furthest a single radio hop is taken to reach. When several repeaters share a path hash, a candidate beyond this distance is not chosen on distance alone. Raise it for long line-of-sight links. Must be above 0. |
| `HOPLIGHT_MAX_COVERAGE_KM` | `1000` | Nodes heard directly but placed further away than this are left off the Antenna view as bad GPS data. Must be above 0. |

## Radio

| Variable | Default | Description |
|---|---|---|
| `HOPLIGHT_RADIO_TRANSPORT` | `tcp` | `tcp`, `serial`, `sim` (simulated mesh) or `none` |
| `HOPLIGHT_RADIO_TCP_ADDR` | | `host:port` of a WiFi companion (port 5000 by default). Required for `tcp`. |
| `HOPLIGHT_RADIO_SERIAL_PORT` | `/dev/ttyUSB0` | Serial device |
| `HOPLIGHT_RADIO_SERIAL_BAUD` | `115200` | |
| `HOPLIGHT_RADIO_CLOCK_SYNC` | `true` | Set the radio clock from the host at connect, if the host clock is synchronised. The protocol cannot move the clock backwards. |
| `HOPLIGHT_RADIO_TX_MIN_GAP` | `2s` | Minimum gap between transmissions caused by requests (adverts, logins, status, traces and so on). Requests queue for up to 20 s, and one user can start at most 20 a minute; diagnostic runs wait their turn. Messages are not delayed. |
| `HOPLIGHT_REPEATER_POLL` | `0` (off) | Request status and telemetry from every **favourite** repeater and room server this often, at least `15m`, and each favourite repeater's neighbour table at most hourly, so their figures reach the metrics exporters. Each request is a transmission and waits its turn; when a status request goes unanswered and a password is saved, HopLight logs in and asks again. |
| `HOPLIGHT_SIM_SEED` | `1` | Seed for the simulated mesh |
| `HOPLIGHT_SIM_SEED_HISTORY` | `0` (off) | With `HOPLIGHT_RADIO_TRANSPORT=sim` only: store this much generated history (`14d`, `336h`, `1d12h`; at most `60d`) of repeater status, neighbour tables, traces, adverts and radio samples at startup, when the database has no telemetry, neighbour or trace rows and has not been seeded before. Setting it with any other transport is a startup error. See [Simulator](#simulator). |

### Simulator

`HOPLIGHT_RADIO_TRANSPORT=sim` runs a built-in simulated mesh (25 nodes from `HOPLIGHT_SIM_SEED`) for demos and development. On top of the random nodes it always contains these repeaters, placed on invented coordinates around the simulated radio, whose names are fixed and whose keys follow from the seed (list them with `GET /api/contacts`):

| Name | What it is |
|---|---|
| Maple Bluff RPT | Heard at zero hops. Six zero-hop neighbours: Quarry Gate (strong), Mill Creek, Hawk Point, Stone Bridge (asymmetric: about 12 dB apart between the two directions), Elm Crossing (near the SF7 decode limit, about -7 dB) and Fox Run (marginal). |
| Low Pass RPT, Tall Pine RPT | Relays: the first is heard at zero hops, the second behind it. |
| Cedar Gap RPT | Remote repeater behind both relays (stored out path of two hops), with its own neighbours Dune Top, Salt Flat and Wind Gap. Its clock is 90 minutes slow. |
| Fern Hollow RPT | Silent: a known contact whose last advert is 19 days old and which never answers (requests time out, traces through it die). |
| Aspen Flat RPT | Answers, but has never been contacted: no saved password, no history, no stored path. |

The simulated repeaters report what real firmware reports: noise floor with a day and night pattern and an afternoon rise, counters that only increase until an occasional reboot, receive errors, last SNR and RSSI, neighbour tables with SNR and seconds since heard, traces with an SNR per hop (and occasional losses on weak links), and anonymous requests answered without a login. Links fade slowly through the day. Two of Maple Bluff's neighbours (Mill Creek and Hawk Point) gain 5 to 6 dB at 14:00 UTC, six days before the day the simulator started, as if its antenna had been moved.

`HOPLIGHT_SIM_SEED_HISTORY` stores history for Maple Bluff, Cedar Gap and the two relays, all ending at the time of startup and following the same model as the live replies, so a new development instance has weeks of charts at once:

```sh
HOPLIGHT_RADIO_TRANSPORT=sim HOPLIGHT_SIM_SEED_HISTORY=14d \
HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD=change-me HOPLIGHT_DATA_DIR=./dev-data hoplight
```

It runs once per database: a restart does not add more, and a database that already holds history is left alone. To start again, delete the data directory. Default admin password for logging in to the simulated repeaters is `password` (read-only: `guest`).

## Authentication

| Variable | Default | Description |
|---|---|---|
| `HOPLIGHT_AUTH_MODE` | `local` | `local`, `oidc`, `oidc+local` or `proxy` |
| `HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD` | | Creates local user `admin` at startup if it does not exist; an existing account is not changed. Required in local mode when no admin exists. To reset a password: `hoplight reset-password admin`, new password on standard input. |
| `HOPLIGHT_SESSION_TTL` | `168h` | Absolute session lifetime |
| `HOPLIGHT_SESSION_IDLE_TTL` | `24h` | Idle session lifetime |
| `HOPLIGHT_COOKIE_SECURE` | `true` if the base URL is https | |
| `HOPLIGHT_OIDC_ISSUER` | | Issuer URL |
| `HOPLIGHT_OIDC_CLIENT_ID` / `_CLIENT_SECRET` | | |
| `HOPLIGHT_OIDC_SCOPES` | `openid,profile,email,groups` | |
| `HOPLIGHT_OIDC_GROUPS_CLAIM` | `groups` | |
| `HOPLIGHT_OIDC_ADMIN_GROUPS` / `_OPERATOR_GROUPS` / `_VIEWER_GROUPS` | | Comma-separated group names. The highest matching role wins. These also apply in proxy mode. |
| `HOPLIGHT_OIDC_DEFAULT_ROLE` | *(deny)* | Role for users in no mapped group |
| `HOPLIGHT_PROXY_USER_HEADER` | `X-authentik-username` | Proxy mode |
| `HOPLIGHT_PROXY_GROUPS_HEADER` | `X-authentik-groups` | Pipe- or comma-separated |
| `HOPLIGHT_PROXY_EMAIL_HEADER` | `X-authentik-email` | |
| `HOPLIGHT_PROXY_NAME_HEADER` | `X-authentik-name` | |

## Display units

Distances and temperatures are shown in metric (km, °C) by default. Each person can switch to imperial (mi, °F) under Account → Display; the choice is kept in that browser and affects only what is shown. The API, metrics and exports stay in km and °C.

## Commands

```
hoplight serve                    # default
hoplight healthcheck              # container HEALTHCHECK
hoplight import-remoteterm <db>   # one-shot import; run with the server stopped
hoplight add-integration <type> <name> [json]   # config as an argument; takes effect at the next start
hoplight reset-password <username>   # new password on standard input; re-enables the account and ends its sessions
hoplight version
```

## Notification and event integrations

Add these under Admin → Integrations, or with `hoplight add-integration <type> <name> '<json>'`. The `webhook`, `apprise` and `mqtt` types share two keys:

| Key | Meaning |
|---|---|
| `events` | Required list of events to forward: `message.dm`, `message.channel`, `node.new`, `radio.status`, `packet.rx` (every packet; high volume) and `diag.finished` |
| `channels` | Channel ids to limit `message.channel` to; empty means every unmuted channel |

**`webhook`** posts each event as JSON. Each request carries `X-HopLight-Signature: sha256=<HMAC-SHA256 of "<timestamp>.<body>">` and `X-HopLight-Timestamp`, so receivers can verify the origin and reject replays.

| Key | Meaning |
|---|---|
| `url` | `https` or `http` address to post to |
| `secret` | Optional key for the signature |

**`apprise`** posts to an [Apprise API](https://github.com/caronc/apprise-api) server. Events without human-readable text, such as raw packets, are skipped.

| Key | Meaning |
|---|---|
| `url` | Apprise endpoint, for example `http://apprise:8000/notify/<config-key>` (stateful) or `/notify` (stateless) |
| `urls` | Stateless mode: list of Apprise target URLs |
| `tag` | Optional Apprise tag to notify |

**`mqtt`** publishes each event to `<topic_prefix>/<event with / for .>`, for example `hoplight/message/dm`. Radio status is also published retained to `<topic_prefix>/status`, and `<topic_prefix>/online` is `true` while HopLight is connected.

| Key | Meaning |
|---|---|
| `broker` | `tcp://host:1883` or `ssl://host:8883` |
| `username`, `password` | Optional credentials |
| `client_id` | Default: `hoplight-` and a random suffix |
| `topic_prefix` | Default: `hoplight`; must not contain `#` or `+` |
| `qos` | `0` (default), `1` or `2` |
| `insecure_skip_verify` | Skip TLS certificate verification, for self-signed brokers on a trusted network |

A destination on a private address needs `HOPLIGHT_EGRESS_ALLOW`.

## Community packet feed

The `community` integration makes HopLight a MeshCore observer: each packet the radio hears is published over MQTT to a broker that map and analyzer sites read. The broker address and region code come from the community you join; the values below are placeholders. Add one under Admin → Integrations, or:

```sh
hoplight add-integration community "Example community" \
  '{"broker":"wss://mqtt.example.org:443","iata":"SEA"}'
```

| Setting | Meaning |
|---|---|
| `broker` | `wss://host:port`; TLS only |
| `iata` | your region, as the broker's community names it, usually a three-letter airport code. Up to 32 characters, upper-cased, with no `#`, `+`, `/` or control characters |
| `topic_root` | topic every message is published under; default `meshcore`. Up to 64 characters; `/` separates non-empty levels (`mesh/test`); no `#` or `+` |
| `audience` | broker name written into the login token; default: the broker host |

Published to the broker, under `<topic_root>/<iata>/<radio public key>/` (by default `meshcore/<iata>/...`):

- `packets`: every received packet as it was on air, with SNR, RSSI and time. Encrypted payloads stay encrypted.
- `status` (retained): radio name, public key, board model, firmware version, radio settings, battery, noise floor and airtime.

The radio signs each login, so the private key stays on it. The login is renewed every 50 minutes. Packets heard while the broker is unreachable are not sent later. **Test** logs in and publishes nothing.

## Metrics export (InfluxDB, PostgreSQL)

The `influxdb` and `postgres` integrations store time series. Add them under Admin → Integrations. A destination on a private address needs `HOPLIGHT_EGRESS_ALLOW` (for example `10.0.0.0/8`).

| Measurement | Tags | Fields | When |
|---|---|---|---|
| `radio` | | `noise_floor_dbm`, `last_rssi_dbm`, `last_snr_db`, `battery_v`, `uptime_s`, `queue_len`, `err_flags`, `tx_air_s`, `rx_air_s`, `packets_recv`, `packets_sent`, `sent_flood`, `sent_direct`, `recv_flood`, `recv_direct`, `recv_errors` | every minute, from your radio |
| `radio_state` | `state` | `connected`, `reconnects` | on change |
| `packet` | `type`, `route`, `relay` (last hop) | `count`, `hops`, `bytes`, `snr_db`, `rssi_dbm`, `duplicate`, `decrypted` | every packet heard |
| `message` | `kind`, `direction` | `count`, `heard`, `snr_db`, `rssi_dbm`, `hops` | every message |
| `dm_delivery` | `status` | `count`, `attempts` | an outgoing direct message is delivered or fails |
| `trace` | `ok`, `path` (hops joined by `>`), `target` (far node of an out-and-back path such as `6d>ab>6d`), `route` (`direct`, `remote` or `unknown`: how the trace reached its target) | `count`, `hops`, `duration_ms` | every trace |
| `trace_hop` | `hop`, `node` (receiver: hash, or `self` for the return), `from` (sender), `path`, `target`, `route` | `snr_db`, `margin_db` (SNR above the decode limit at the radio's spreading factor when the trace was sent; left out when that is unknown) | every trace |
| `repeater_status` | `node` (12-digit key prefix), `name` | `battery_v`, `noise_floor_dbm`, `last_rssi_dbm`, `last_snr_db`, `tx_queue`, `uptime_s`, `tx_air_s`, `tx_air_pct`, `rx_air_s`, `packets_recv`, `packets_sent`, flood/direct counters, `err_events`, `recv_errors` | each status request |
| `telemetry` | `node`, `name`, `channel`, `sensor`, `unit` | `value`, or one field per component (`lat`, `lon`, …) | each telemetry request |
| `reachability` | `node`, `name`, `state` (`answering`, `heard_not_answering`, `silent`, `never_replied`), `from` (the previous state; absent on the first point after HopLight starts) | `changed` (1), `attempts_since_reply` | a repeater's or room server's state changed, checked every minute; the first check after start writes one point per node as a starting state. Rules in [api.md](api.md#repeater-reachability). |
| `nodes_heard` | `type`, `window` (`1h`, `24h`, `7d`) | `count` | every minute |
| `repeater_neighbour` | `node`, `name` (the repeater), `neighbour` (12-digit key prefix, or the hash when the contact is unknown), `neighbour_name`, `route` (always `direct`: a neighbour is one radio hop away) | `snr_db` (how well the repeater hears that neighbour), `margin_db` (as above, at the spreading factor in force when the table was fetched; left out when unknown) | each neighbour-table request; stamped with the minute the repeater last heard the neighbour, so re-reading an unchanged entry overwrites it. Entries older than 30 days are skipped. |

Every field is a float. Points are written every 10 seconds, or at 1000. While a destination is down, up to 50,000 points are kept and retried with a growing delay (at most 5 minutes); older points are dropped first.

**InfluxDB.** Measurements are prefixed `hoplight_`. Set `bucket` (and `org`, `token`) for the InfluxDB 2 API, which InfluxDB 3 also serves; or `database` with a `token` or `username` and `password` for the InfluxDB 1 API.

```json
{"url":"http://influxdb:8086","org":"home","bucket":"mesh","token":"…"}
```

**PostgreSQL.** One row per field in a narrow table, created if missing with an index on `(measurement, field, time)`:

```sql
CREATE TABLE hoplight_metrics (time timestamptz, measurement text, field text, value double precision, tags jsonb);
-- Your radio's noise floor:
SELECT time, value FROM hoplight_metrics WHERE measurement = 'radio' AND field = 'noise_floor_dbm';
-- Battery of each repeater:
SELECT time, tags->>'name' AS repeater, value FROM hoplight_metrics WHERE measurement = 'repeater_status' AND field = 'battery_v';
```

```json
{"host":"postgres","database":"mesh","user":"hoplight","password":"…","sslmode":"require","timescale":true}
```

`sslmode` is `require` (default), `verify-ca`, `verify-full` or `disable`; `schema` and `table` default to `public` and `hoplight_metrics`. With `timescale`, the table becomes a TimescaleDB hypertable; the extension must already be installed. HopLight never deletes rows: use a retention policy or a scheduled `DELETE`.

Both: `measurements` limits the export to a list; empty exports all. **Test** writes one point to `hoplight_test` (InfluxDB) or connects and creates the table (PostgreSQL).

Repeater status, telemetry and neighbour readings exist only when someone requests them. Mark repeaters as favourites and set `HOPLIGHT_REPEATER_POLL` to request them on a schedule.

The same repeater status and telemetry also appear on `/metrics` as `hoplight_repeater_<field>{node,name}` and `hoplight_telemetry_value`.
