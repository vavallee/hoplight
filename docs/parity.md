# Feature parity with Remote Terminal for MeshCore

Status of HopLight against RemoteTerm v3.17.1, grouped by RemoteTerm's own priority tiers.

Legend: ✅ done · 🟡 partial or different by design · ❌ not yet · ⛔ intentionally not implemented

## Core (P0)

| Feature | Status | Notes |
|---|---|---|
| TCP transport | ✅ | |
| Serial transport | ✅ | Explicit port; no auto-detect |
| BLE transport | ❌ | Needs host D-Bus/BlueZ access from the container. Use a WiFi or USB companion for now. |
| Auto-reconnect, manual disconnect/reconnect, reboot | ✅ | Exponential backoff up to 30 s. Disconnect pauses reconnects until you reconnect. |
| Post-connect sync (device info, clock, contacts, channels, message drain) | ✅ | |
| Serialised radio operations | ✅ | One command in flight; one outstanding mesh request, as the firmware requires |
| Radio contact table management | 🟡 | Contacts are loaded on demand, evicting the least recently seen non-favourite. No proactive 80%/95% refill or offload. |
| Channel slot cache | ✅ | Slots sized by firmware `max_channels`; least recently active slot evicted; slot 0 never evicted |
| Raw packet ingest and decoding | ✅ | Adverts (signature verified), group text and data, datagram envelopes, ANON_REQ, ACK, PATH, TRACE, CONTROL/DISCOVER |
| Packets over 173 bytes | ⛔ | The companion firmware forwards a received packet only if `len + 3 <= MAX_FRAME_SIZE` (176) in `MyMesh::logRxRaw`, so longer packets are missing from the raw packet list and its statistics. Messages the radio decrypts itself arrive through other push codes and are not affected. |
| DM decryption from raw packets | ⛔ | Needs the radio's private key held in server memory. HopLight uses the radio's own decrypted messages instead (see security.md). |
| Message storage and deduplication, echo counting | ✅ | Every heard copy of a message is shown with its relays and signal. Direct messages are matched to copies by sender, hop count and timing. |
| DM send with ACK tracking, retries and flood fallback | ✅ | 3 attempts; the last after a path reset (flood). Late ACKs are still applied. |
| Channel send | ✅ | Byte limit accounts for the node name. Per-channel flood-scope override is stored but not yet applied at send time. |
| Channel resend / auto-resend watchdog | ❌ | |
| Messages API (cursors, search) | ✅ | `before` / `after` / `q`. No `user:` or `channel:` search operators, no `around/{id}`. |
| Contacts / channels APIs | ✅ | Includes `meshcore://` contact cards (signed advert) and `contact/add` URIs; hashtag channels use the byte-exact key `SHA256("#name")[:16]` |
| Historical decryption of stored packets | ❌ | Planned for channels: decrypt stored undecryptable GRP_TXT when a matching channel is added |
| Server-side read state and unread counts | ✅ | Per user rather than global |
| WebSocket events | 🟡 | Event set and payloads differ from RemoteTerm (documented in api.md). Not wire-compatible with RemoteTerm clients. |
| Health / radio stats sampling | ✅ | 60 s stats samples stored, charted and exported to Prometheus |
| Radio config GET/PATCH | ✅ | Name, location, TX power, frequency/bandwidth/SF/CR, client repeat, telemetry modes, advert location sharing, manual add, multi-ACKs, path hash mode |
| Manual advert | ✅ | |
| Periodic advert | ❌ | |
| Clock sync | 🟡 | At connect and on demand. No periodic re-sync. |
| RemoteTerm DB importer | ✅ | `hoplight import-remoteterm`: contacts, favourites, blocks, channels, messages, advert paths |
| URL compatibility with RemoteTerm hash routes | ⛔ | New UI and routes |
| OIDC, sessions, CSRF, roles, secrets encrypted at rest, no bot `exec` | ✅ | See security.md |

## Expected (P1)

| Feature | Status | Notes |
|---|---|---|
| Repeater admin: login, status, LPP telemetry, neighbours (paged), ACL, owner info, remote CLI | ✅ | Passwords can be saved server-side, encrypted |
| Room-server admin | ✅ | Same endpoints; room status uses the room struct layout |
| Telemetry tracking scheduler | ❌ | History is recorded for every on-demand status/telemetry request; no scheduler yet |
| Trace (single and multi-hop loops) | ✅ | 1/2/4/8-byte hashes, per-hop SNR, stored history, repeated traces with statistics |
| Path discovery and manual route | ✅ | Both directions shown; set or reset the out path |
| Contact detail: advert paths, history | ✅ | Name history not tracked |
| Regions / transport codes | ❌ | The packet parser exposes transport codes; region resolution is not implemented |
| Discovery sweep | ✅ | Zero-hop NODE_DISCOVER with both link directions (their SNR of us, our SNR of them) |
| Statistics | 🟡 | Overview KPIs, 24 h activity buckets with average SNR, noise floor and airtime history. No region or path-hash-width statistics. |
| Raw packet feed and inspector | ✅ | Live feed, grouping of copies, filters by type, node, hops and SNR, dissection, paste-to-decode |
| Map | ✅ | MapLibre, with inferred links |
| Packet maintenance | 🟡 | Automatic retention (`HOPLIGHT_PACKET_RETENTION`); no manual prune or VACUUM button |
| Web Push, desktop notifications | ❌ | Use Apprise (ntfy, Gotify, Pushover, …) meanwhile |
| Fanout framework | ✅ | Per-integration queues, enable/disable, test button, last error |
| Private MQTT | ✅ | JSON envelopes under `<prefix>/…`, retained status, LWT |
| Community MQTT (for example LetsMesh) | 🟡 | Packet and status feed with radio-signed login. Brokers using a username and password (MeshRank) are not supported. |
| Home Assistant MQTT discovery | ❌ | Prometheus metrics and MQTT cover most uses meanwhile |
| Webhook with HMAC signing | ✅ | Timestamped signature, retries with backoff |
| Apprise | ✅ | Stateful and stateless API modes |
| Themes | ⛔ | Single dark theme |
| PWA / installable | ❌ | |
| Sub-path reverse proxy | ❌ | Serve HopLight at the root of a host |
| Personal API tokens | ✅ | |
| SSRF guard | ✅ | Resolved-IP egress policy with an explicit private-range allowlist |
| Audit log | ✅ | |
| Block lists applied to fanout | ✅ | Blocked contacts' DMs are not forwarded; muted channels are skipped unless listed explicitly |
| Repeater passwords server-side, encrypted | ✅ | |

## Power-user (P2)

| Feature | Status | Notes |
|---|---|---|
| 3D packet graph | 🟡 | 2D topology graph instead, built from advert paths, neighbour tables and traces, with ambiguous-prefix detection |
| WebGPU channel finder | ❌ | |
| Bots | ⛔ | Use webhooks or MQTT to an external automation system |
| SQS, map.meshcore.io upload | ❌ | |
| OpenAPI document | ✅ | `/api/v1/openapi.yaml` |
| Docker image | ✅ | Docker is the only distribution |

## Beyond RemoteTerm

- Repeater **link test**: an automated, rate-limited, allowlisted diagnostic that runs clock check and sync, status before and after with deltas, neighbours before and after discovery, and traces in both directions with hash-size fallback and per-hop statistics.
- **Topology inference** with link quality, observation counts and prefix-collision warnings.
- **Path resolution** of shared hop hashes by observed links, then distance, then recency, with guesses marked.
- **Live packet animation** on the map and topology graph.
- **Network health**: relay activity and last-hop signal per repeater, and clock error per node.
- Prometheus metrics: radio state, packets by type and route, SNR/RSSI histograms, DM delivery outcomes, nodes heard per window, noise floor, airtime.
- Roles, scoped API tokens and an audit log throughout.
- Built-in **simulated mesh** (`HOPLIGHT_RADIO_TRANSPORT=sim`) for demos and testing.
