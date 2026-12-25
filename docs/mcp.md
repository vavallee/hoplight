# MCP server

`hoplight mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server for AI agents such as Claude Code. Instead of building `curl` calls, the agent gets named tools for checking and diagnosing MeshCore repeaters through HopLight.

It is a client of HopLight's REST API and nothing more. It does not open the database or the radio, and it can run on any machine that can reach HopLight. Each tool makes API calls with your API token, so the token's scopes decide what the agent can do: with a read-only token, the transmit tools fail with HopLight's 403 message.

It speaks MCP over standard input and output.

## Create a token

Create the token under **Account → API tokens** in the web UI, or with `POST /api/v1/tokens` from a browser session (an API token cannot create other tokens). Grant only the scopes the agent needs:

| Token | Scopes | What the agent can do |
|-------|--------|-----------------------|
| Read-only | `read` | every read tool; the transmit tools are refused |
| Diagnose | `read`, `network:diagnose` | also `trace_path` and `start_link_test` without its CLI, clock-sync or login steps |
| Repeater admin | `read`, `network:diagnose`, `repeater:admin` | also `repeater_cli`, `repeater_clock_sync` and every link-test step |

A token's effective permissions are its scopes intersected with its owner's current role, so the owner needs those permissions too. Set an expiry and revoke the token when you stop using it.

## Register with Claude Code

With the `hoplight` binary on your `PATH`:

```sh
claude mcp add hoplight -e HOPLIGHT_TOKEN=hl_your_token -- hoplight mcp --url https://hoplight.example.com
```

Claude Code saves the `-e` value in its configuration. To keep the token out of that file, store it in a file only you can read and pass the file instead:

```sh
install -m 600 /dev/null ~/.config/hoplight-token && printf '%s' 'hl_your_token' > ~/.config/hoplight-token
claude mcp add hoplight -- hoplight mcp --url https://hoplight.example.com --token-file ~/.config/hoplight-token
```

With the published image (no local binary needed):

```sh
claude mcp add hoplight -e HOPLIGHT_TOKEN=hl_your_token -- \
  docker run -i --rm -e HOPLIGHT_TOKEN ghcr.io/vavallee/hoplight:edge mcp --url https://hoplight.example.com
```

`-i` keeps standard input open. `-e HOPLIGHT_TOKEN` with no value passes the variable through from Claude Code's environment, so the token does not appear on the `docker` command line. Use a release tag in place of `edge` once a release includes `hoplight mcp`. If HopLight runs on the same host and listens only on localhost, add `--network host`.

The token is never accepted as a flag value, never logged, and never included in tool output.

## Tools

Keys: a tool that takes a repeater key accepts the full 64-hex public key or a unique prefix of at least 6 hex characters. A prefix that matches more than one contact is refused, and the error lists the matches.

Times: arguments accept RFC 3339 (`2026-01-02T15:04:05Z`) or a time relative to now (`-6h`, `-7d`, `-2w`, `-90m`). Output times are RFC 3339 in UTC.

Output is compact JSON. Lists take a `limit`, with a default and a cap.

### Read (scope `read`; nothing is transmitted)

| Tool | API | Arguments | Returns |
|------|-----|-----------|---------|
| `radio_status` | `GET /radio` | none | connection state, device and self info, latest stats sample, `decode_limit_db` |
| `list_contacts` | `GET /contacts` | `type` (repeater, chat, room, sensor), `name` (part of the name or a key prefix), `seen_within` (`24h`, `7d`), `limit` (50, max 500) | key prefix, name, type, last heard |
| `repeater_status` | `GET /contacts/{key}/history?kind=status&limit=1` | `key` | the latest stored status sample (battery, noise floor, counters, uptime) |
| `repeater_history` | `GET /contacts/{key}/history?kind=status` | `key`, `since` (default `-24h`), `until` (default now), `max_points` (60, max 500), `summary` | `noise_floor`, `packets_recv`, `recv_errors`, `flood_dups`, `uptime_secs`, `battery_mv` over the window: evenly spaced real samples (first and last included), or with `summary: true` per-field count, min, median, max, first and last |
| `recent_packets` | `GET /packets` | `since`, `types` (names such as `ADVERT`, `TRACE`, `TXT_MSG`, or numbers), `limit` (50, max 500) | id, time, payload type, route, SNR, RSSI, hash, path, origin, summary; no raw bytes |
| `list_diag_runs` | `GET /diag/runs` | `repeater`, `limit` (20, max 200) | link tests and repeated traces without results |
| `get_diag_run` | `GET /diag/runs/{id}` | `id`, `detail` | the run with its summary (per-trace SNR statistics, `status_delta`, `neighbors_change`); `detail: true` adds every trace attempt, CLI reply, status snapshot and the log |
| `repeater_neighbours` | `GET /contacts/{key}/neighbours` | `key`, `limit` (100, max 500) | the latest stored neighbour table: neighbour prefix, SNR, seconds since heard |

`repeater_status` and `repeater_neighbours` read what HopLight has stored. They do not ask the repeater.

### Transmit

| Tool | API | Scope | Arguments |
|------|-----|-------|-----------|
| `trace_path` | `POST /diag/trace` | `network:diagnose` | `hops` (hex path hashes, all 1, 2, 4 or 8 bytes, for example `["a1","b2","a1"]` out and back), `target` |
| `repeater_cli` | `POST /contacts/{key}/cli` | `repeater:admin` | `key`, `command`, `confirm` |
| `repeater_clock_sync` | `POST /contacts/{key}/cli` with `clock sync` | `repeater:admin` | `key` |
| `start_link_test` | `POST /diag/link-test` | `network:diagnose`; `repeater:admin` for `cli`, `clock_sync` or `login` | `repeater`, `target`, `traces_a`, `traces_b`, `spacing_secs`, `cli`, `clock_sync`, `login` |

The transmit tools carry the MCP annotation `readOnlyHint: false`. `repeater_cli` is marked `destructiveHint: true`; the others are marked `false`.

`repeater_cli` and `repeater_clock_sync` need the companion to be logged in to the repeater (from the web UI, or a link test with `login`).

`start_link_test` returns the run id at once. The test runs on HopLight with HopLight's own spacing between traces; poll `get_diag_run` for progress and the summary. Its CLI, clock-sync and login steps are off unless you ask for them, so a `network:diagnose` token can run it.

## Guardrails

These are enforced in `hoplight mcp`, in addition to HopLight's own permissions and transmit pacing.

- **One transmission every 30 seconds.** The limit covers all transmit tools in the process. A call inside the window is refused at once with the number of seconds left; the server never waits. A call that HopLight turns down with a 4xx status (403, 400, 409) or with 503 (radio offline) sent nothing, so it does not use up the window. A call that was sent but got no answer (504) does.
- **Repeater CLI filter.**
  - Commands that contain `password`, `passwd`, `secret`, `prv` or `private` are always refused, with or without `confirm`. This covers `password ...`, `set guest.password ...` and `get prv.key`.
  - Read commands run directly: `get ...`, `ver`, `clock`, `neighbors`, `board`, `stats-...`.
  - Any other command, including `reboot`, `erase`, `start ota` and every `set ...`, is refused unless the call passes `confirm: true`.
  - A refused command is never sent to HopLight.
- **No secrets in output.** Every API response passes through a filter that drops fields whose names contain `password`, `secret`, `token`, `private_key` or `prv_key` before a tool sees it.
- **Small responses.** Lists are capped. History is downsampled or summarised. Raw packet bytes and bulky diagnostic logs are left out unless asked for.

## Errors

HopLight's errors reach the agent as tool errors with the HTTP status and HopLight's message:

- 403: the token lacks the scope the tool needs.
- 401: the token is wrong, expired or revoked.
- 504 with code `no_response`: the node did not answer.
- 503: the radio is offline.
