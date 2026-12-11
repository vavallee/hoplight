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

## Radio

| Variable | Default | Description |
|---|---|---|
| `HOPLIGHT_RADIO_TRANSPORT` | `tcp` | `tcp`, `serial`, `sim` (simulated mesh) or `none` |
| `HOPLIGHT_RADIO_TCP_ADDR` | | `host:port` of a WiFi companion (port 5000 by default). Required for `tcp`. |
| `HOPLIGHT_RADIO_SERIAL_PORT` | `/dev/ttyUSB0` | Serial device |
| `HOPLIGHT_RADIO_SERIAL_BAUD` | `115200` | |
| `HOPLIGHT_RADIO_CLOCK_SYNC` | `true` | Set the radio clock from the host at connect, if the host clock is synchronised. The protocol cannot move the clock backwards. |
| `HOPLIGHT_RADIO_TX_MIN_GAP` | `2s` | Minimum gap between transmissions caused by requests (adverts, logins, status, traces and so on). Requests queue for up to 20 s, and one user can start at most 20 a minute; diagnostic runs wait their turn. Messages are not delayed. |
| `HOPLIGHT_SIM_SEED` | `1` | Seed for the simulated mesh |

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

## Commands

```
hoplight serve                    # default
hoplight healthcheck              # container HEALTHCHECK
hoplight import-remoteterm <db>   # one-shot import; run with the server stopped
hoplight add-integration <type> <name> '<config json>'   # takes effect at the next start
hoplight version
```

## Community packet feed

The `community` integration makes HopLight a MeshCore observer: each packet the radio hears is published over MQTT to a broker that map and analyzer sites read. Add one under Settings → Integrations, or:

```sh
hoplight add-integration community "MeshCore Canada" \
  '{"broker":"wss://mqtt1.meshcore.ca:443","iata":"YHZ"}'
```

| Setting | Meaning |
|---|---|
| `broker` | `wss://host:port`; TLS only |
| `iata` | three-letter airport code of your region, as the broker's community uses it |
| `audience` | broker name written into the login token; default: the broker host |

Published to the broker, under `meshcore/<iata>/<radio public key>/`:

- `packets`: every received packet as it was on air, with SNR, RSSI and time. Encrypted payloads stay encrypted.
- `status` (retained): radio name, public key, board model, firmware version, radio settings, battery, noise floor and airtime.

The radio signs each login, so the private key stays on it. The login is renewed every 50 minutes. Packets heard while the broker is unreachable are not sent later. **Test** logs in and publishes nothing.
