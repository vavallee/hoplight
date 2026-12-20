# Security model

HopLight is a control plane for a radio transmitter on a shared, unlicensed band, and it holds secrets: channel keys, repeater admin passwords, and optionally the node's identity key. This document covers what it protects and how.

## Authentication

| Mode (`HOPLIGHT_AUTH_MODE`) | How users sign in |
|---|---|
| `local` (default) | Username and password stored in HopLight |
| `oidc` | OpenID Connect authorization code flow with PKCE (S256) and nonce. Tested with Authentik. |
| `oidc+local` | Both; local accounts are useful as break-glass access |
| `proxy` | A reverse proxy (e.g. Authentik outpost forward auth) authenticates and passes identity headers |

**OIDC.**
- State, nonce, the PKCE verifier and the return path are kept in a short-lived cookie encrypted with AES-256-GCM.
- The return path must be a same-site relative path, which prevents open redirects.
- The ID token is verified against the issuer's JWKS.
- Groups come from the configured claim (default `groups`), falling back to the userinfo endpoint.
- Roles are recomputed from groups at every login, so removing a user from the IdP group takes effect at their next login. Their existing session lasts until it expires.

**Proxy mode.** Identity headers (`X-authentik-username`, `-groups`, `-email`, `-name` by default) are honoured **only** when the direct peer is in `HOPLIGHT_TRUSTED_PROXIES`. From any other peer they are ignored. Configuration validation refuses proxy mode with an empty trusted-proxy list.

**Local passwords.**
- Hashed with argon2id (19 MiB memory, 2 iterations, parallelism 1); minimum length 12.
- A login for an unknown user still runs a dummy hash, so response timing does not reveal which usernames exist.
- Logins are rate-limited to 20 attempts per IP and 10 per username per 15 minutes.

**Sessions.**
- Server-side and random; the database stores only the token's SHA-256.
- The cookie is `__Host-hoplight_session` (Secure, HttpOnly, SameSite=Lax) when served over HTTPS.
- Absolute lifetime (`HOPLIGHT_SESSION_TTL`, default 7 days) and idle lifetime (`HOPLIGHT_SESSION_IDLE_TTL`, default 24 hours).
- Disabling a user or changing their password revokes their sessions.

**CSRF.** Cookie-authenticated unsafe requests need both a same-origin `Origin`/`Referer` and the `X-CSRF-Token` header from `/api/v1/auth/me`. Bearer-token requests are not subject to CSRF.

## Authorization

| Permission | viewer | operator | admin |
|---|:-:|:-:|:-:|
| `read`: view everything except secrets | ✓ | ✓ | ✓ |
| `messages:send`: send DMs and channel messages, add contacts | | ✓ | ✓ |
| `network:diagnose`: traces, path discovery, status/telemetry requests, diagnostic runs | | ✓ | ✓ |
| `repeater:admin`: log in to repeaters, remote CLI, ACL | | | ✓ |
| `radio:config`: change radio settings, channels, reboot | | | ✓ |
| `radio:secrets`: reveal channel keys, export/import the identity key | | | ✓ |
| `admin`: users, tokens of others, audit log, integrations | | | ✓ |

**API tokens.**
- Format: `hl_` followed by 32 random base32 characters. Only a SHA-256 hash is stored, and the token is shown once.
- A token carries a scope list. The effective permissions are the intersection of the token's scopes and the owner's *current* role, so demoting a user narrows their tokens immediately.
- A token cannot create other tokens.
- Tokens can expire and can be revoked.

**WebSocket.**
- The Origin is pinned to `HOPLIGHT_BASE_URL`.
- Events are filtered by permission; for example, repeater CLI output only reaches holders of `repeater:admin`.
- The session behind the socket is re-validated every minute.

## Secrets at rest

The following are encrypted with AES-256-GCM in the database:
- channel keys
- saved repeater passwords
- integration configs, which may contain credentials

The key comes from `HOPLIGHT_SECRET_KEY` (base64, 32 bytes; a `_FILE` variant is supported) or is generated on first start at `<data>/secret.key` with mode 0600. Prefer the environment or a Kubernetes Secret: a database backup is then useless without the key.

HopLight does **not** read the radio's private key during normal operation, because the radio decrypts direct messages itself. Exporting the key is an explicit, audited action that requires `radio:secrets`.

## Transmission safety

The mesh is shared community infrastructure, so these limits apply to traffic HopLight originates:
- Diagnostic runs enforce `HOPLIGHT_TX_MIN_SPACING` (default 30 s) between transmissions.
- A run is capped at 20 traces.
- Only one diagnostic run can be in progress at a time.
- Diagnostic runs can send only an allowlist of read-only repeater CLI commands, plus `clock sync`.
- Interactive CLI access needs `repeater:admin` and is audited; arguments of commands that set a credential are redacted in the audit log.
- Link-test steps that act as repeater admin (login with the saved password, clock sync, CLI) need `repeater:admin`. Operators can run the status and trace steps only.
- CLI replies are never stored as messages; they are delivered only to holders of `repeater:admin`.

## Integrations and egress

Webhook, Apprise, MQTT and community feed targets are dialled through a policy that checks the **resolved IP at connect time**. This also covers DNS rebinding and redirects.

- Private, CGNAT, link-local, multicast and reserved ranges are refused unless listed in `HOPLIGHT_EGRESS_ALLOW`.
- Loopback and cloud metadata addresses are refused even if listed.
- Environment HTTP proxies are ignored.
- Redirects are limited to 3.
- Webhooks can be signed: `X-HopLight-Signature: sha256=HMAC-SHA256(secret, "<X-HopLight-Timestamp>.<body>")`. Receivers should reject stale timestamps.

A community feed sends data to a public service: every packet heard, and the radio's name, public key, model, firmware and settings. None is configured by default. Its broker login is a token signed by the radio; HopLight does not read the private key for it, and the connection must use TLS.

## No code execution

RemoteTerm's bots run user-supplied Python in-process. HopLight deliberately has no such feature. Automations go through webhooks or MQTT to a system you control.

## HTTP hardening

- Strict Content-Security-Policy with no inline scripts.
- `frame-ancestors 'none'`, `nosniff`, a restrictive `Permissions-Policy`, and HSTS behind HTTPS.
- API responses are `no-store`.
- Request bodies are limited to 1 MiB.
- JSON decoding is strict: unknown fields are rejected.
- Query strings are not written to access logs.

## Audit log

The audit log records:
- authentication events
- user and token changes
- radio configuration changes, reboots, connects and disconnects
- channel changes, secret reveals and key export/import
- repeater logins and CLI commands
- diagnostic runs
- integration changes

Each entry records the actor (and token id), the client IP (taking trusted proxies into account) and the outcome. Entries are retained for one year.

## Radio connection

The companion protocol over TCP has no authentication, so anything that can reach the radio's port can control it. HopLight cannot change that. Restrict the port to the HopLight host; see [radio-network.md](radio-network.md). The My radio page shows a notice while the transport is TCP.

## Container

- Distroless static image, running as uid 65532.
- Works with a read-only root filesystem and all capabilities dropped. `/data` is the only writable path.
- A single CGO-free binary; base images are pinned by digest.

## Reporting a vulnerability

Open a [private security advisory](https://github.com/vavallee/hoplight/security/advisories/new) on GitHub.

## Third-party requests from the browser

The Map page loads tiles from `tile.openstreetmap.org`, or from the server named in
`HOPLIGHT_MAP_TILE_URL`. Those requests carry the
browser's IP address, the HopLight origin (scheme and host, never the path) as
`Referer`, and the tile coordinates, which reveal the area being viewed. No other
page contacts a third party.
