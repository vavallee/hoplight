# Changelog

Notable changes to HopLight. The format loosely follows [Keep a Changelog](https://keepachangelog.com).

## Unreleased

### Added

- Remote routes (migration `0007`): HopLight records the route it uses to reach each node whenever the stored out path changes. `GET /api/v1/contacts/{key}/route-history` returns the routes over time with first and last use, when each was replaced, the hop count of packets heard and how many times the route changed in a range; `GET /api/v1/contacts/{key}/route-segments` returns per-hop trace readings for every hop of the route from this radio to the node (the segments before the last relay too); `GET /api/v1/contacts/{key}/reached-through` lists the nodes whose stored route or heard adverts pass through a repeater, with its position and a flag when the hash is ambiguous. The simulator's seeded history now has one route change for Cedar Gap RPT.
- Repeater workbench, Links view: a Direct links lane with one row per zero-hop neighbour (stored neighbour table merged with direct trace samples) showing a two-sided margin gauge over the decode limit, a sparkline, reply rate, and the source and age of each side; a detail drawer per neighbour (history, SNR distribution, past traces, sample table); a ringed view and a bearing-and-distance view centred on the repeater. They replace the "Neighbour links" table and the Neighbours card. The bearing plot is now a shared component used by Health and the workbench.
- Traces now record their target and route (direct, remote through named relays, or unknown for older traces). `GET /api/v1/contacts/{key}/links` returns link samples for traces routed through relays, one per segment with the repeater at one end, each with `route`, `via` (the relays), `from` and `to`; direct samples are unchanged apart from the new fields. `POST /api/v1/diag/trace` and `/diag/repeat-trace` accept optional `target` and `via`; link tests record their targets.
- Event markers: mark "antenna moved", "power changed", a firmware or config change or a note on a node's timeline. API: `GET`/`POST /api/v1/contacts/{key}/markers` and `PATCH`/`DELETE /api/v1/contacts/{key}/markers/{id}`; writes need `network:diagnose` and are audited. Markers are sent on the event stream (`marker.created`, `marker.updated`, `marker.deleted`) and exported to InfluxDB as `hoplight_marker` (tags `node`, `kind`; field `label`) so Grafana can annotate with them.
- `GET /api/v1/radio` returns `decode_limit_db`, the SNR below which the demodulator cannot decode at the radio's spreading factor, and `decode_limits`, the SF5 to SF12 table.
- `GET /api/v1/contacts/{key}/reachability` reports whether a repeater is answering (`answering`, `heard_not_answering`, `silent`, `never_replied`) by comparing its latest stored reply and last-heard time with the expected interval (twice `HOPLIGHT_REPEATER_POLL`, or one hour when not polled), with how it is reached now (direct or remote, hops, stored out path with relay names) and clock skew. `GET /api/v1/network/repeaters` carries the same state per node. Rules are in `docs/api.md`.
- Every request HopLight sends to a node is logged with whether it was answered (migration `0006`). Any answered request now counts as a reply in reachability: login (a refusal too), CLI, trace aimed at the node, owner info, access list and path discovery as well as status, telemetry and neighbours; `last_reply_kind` names it. `GET /api/v1/contacts/{key}/reachability` and the `reachability` object on `GET /api/v1/network/repeaters` gain `attempts_since_reply` and `last_attempt_at`, so a node that was asked and never answered (`never_replied`, attempts above 0) differs from one that was never asked (0). A `node.request` event is published for each request.
- `GET /api/v1/radio/tx` reports the transmit pacing a request would meet (`min_gap_ms`, `next_allowed_at`, `queued`, `estimated_wait_ms`, `busy`, and the caller's per-minute allowance) without transmitting.
- The radio's spreading factor is stored with each trace and neighbour snapshot; link samples return it as `sf` (null for older rows), so a past margin uses the factor in force then.
- Metrics export: `trace`, `trace_hop` and `repeater_neighbour` gain a `route` tag, `trace_hop` and `repeater_neighbour` a `margin_db` field where the spreading factor is known, and a new `reachability` measurement records a repeater's state changes.
- The event stream sends `neighbours.result` and `node.request`; the web client refreshes a node's markers, reachability and links from them.
- An About page under Settings shows the running version, build type and commit, with links to the release notes, source, issue tracker and API description
- The simulator (`HOPLIGHT_RADIO_TRANSPORT=sim`) has repeater scenarios for developing and demonstrating the repeater workbench: a repeater heard directly with six neighbours of varied link quality, a remote repeater behind two relays, a silent one and one never contacted, with realistic status replies (day/night noise floor, monotonic counters, reboots), neighbour tables, per-hop trace SNR with losses, a skewed clock and invented positions
- `HOPLIGHT_SIM_SEED_HISTORY` (for example `14d`) stores generated status, neighbour, trace and advert history on first start with the simulator transport, so a new development instance has charts straight away. Off by default and refused with any other transport
- The repeater page's "Manage repeater" tab is now "Workbench" (same address, `/nodes/<key>/admin`). A connection header is always first: whether the repeater is answering, how long it has been silent, the route from my radio through each relay (DIRECT, REMOTE with the relay count, or ROUTE UNKNOWN) with SNR and margin over the decode limit per segment and "unknown" where nothing was measured, a flag when the stored path and the last packet disagree, actions (Request status, Trace, Link test, Clock sync, and a More menu with the links that used to sit above the cards), transmit pacing when the server reports it, and key figures with source and age. A packet animates along the route while a request is in flight. Below it, `?view=links|experiment|manage` selects Links (performance, neighbours), Experiment (status and telemetry) or Manage (session, settings, clock, console, status, telemetry, owner, access list).
- The workbench Experiment view is the tool for deciding whether an antenna change helped. Event markers can be added, edited and deleted from it (or from a "Mark event" button), and are drawn as labelled vertical lines (tag of kind letter and id, line pattern per kind, with a legend) on every time chart of the Links and Experiment views. Two windows, around a marker or custom, are compared: per neighbour the median margin over the decode limit in each direction, the change with a seeded bootstrap interval, trace reply rate and sample counts, and noise floor, receive error share and airtime; each difference is called larger than the scatter (pooled median absolute deviation) or "within scatter", and with fewer than 8 samples "too few samples". It warns when the windows cover different hours of day and can compare the same hours only. Hour-of-day by day heatmaps show the noise floor and one neighbour's margin in each direction. The "Neighbours heard" tile no longer says better or worse.
- `GET /api/v1/diag/runs?repeater=<key>` lists the link tests of that repeater and the repeated traces that target it; the Experiment view lists them with their before and after figures and a link to each report.
- `HOPLIGHT_SIM_SEED_HISTORY` also stores one `antenna` marker at the simulated antenna move, and the spreading factor with each seeded neighbour and trace row, so a fresh simulator instance shows a before and after comparison with margins at once.
- Repeater workbench, Manage view, replaces the Login, Owner, Remote CLI and Access list cards: a session strip (role, firmware level, how long ago, "Log in again", "Forget saved password"); the login result is kept per repeater in the browser's session storage (never a password), and a saved password is used automatically before the first command that needs a login (one login at a time, never retried after a rejection); a Settings form that reads name, radio, TX power, repeat, advert and flood advert intervals, flood max hops, airtime factor, receive and transmit delays, AGC reset interval and path hash mode with `get` commands one at a time (and the regions the repeater allows or denies flood for), caches the read with its age, validates against the firmware's ranges, shows a diff and the exact `set` commands before applying, warns when a change (radio parameters, repeat off) can cut the repeater off and asks for a typed confirmation, reads every value back and records a `config` event marker; a console with history, suggestions, copy, confirmation before commands that change settings or reboot, and a height that follows its output; a Clock panel (skew at login, from adverts and from a `clock` read-back, with Sync clock); status grouped into radio, traffic and power; the latest stored telemetry with its age; the access list with permissions in words. Requests from these panels animate the route strip. No new endpoint and no new permission: everything uses `POST /contacts/{key}/cli` (`repeater:admin`).
- The simulator's repeaters answer `get`/`set` for name, radio, tx, repeat, advert.interval, flood.advert.interval, flood.max, af, rxdelay, txdelay, direct.txdelay, agc.reset.interval and path.hash.mode in the firmware's reply format and with its ranges (MeshCore repeater-v1.19.0), keep what is set, answer `region list allowed|denied`, and `clock sync` sets a slow clock right and refuses a clock that is ahead.

### Fixed

- The simulator's seeded adverts from a node with a wrong clock now carry that clock, so reachability shows Cedar Gap RPT's clock 90 minutes slow instead of in step.
- Under load the push worker could fall behind the radio and drop pushes it was told to wait for: a MSG_WAITING push (leaving queued messages unread on the radio) or a node-discover or trace result (the caller's window closed first). MSG_WAITING now evicts the oldest packet push instead of being dropped, and discover and trace results are handled before packet pushes.

### Fixed

- A link test or other diagnostic run that was in progress when HopLight restarted is now marked failed with the reason "interrupted: HopLight restarted while this run was in progress", which the run page shows. It was marked failed with no explanation.

### Fixed

- A reply from the radio that is not the expected SENT frame (a stale reply to an earlier command, for example) was reported as HTTP 500 "expected SENT reply: frame too short". It is now a 502 with code `unexpected_reply` whose message gives the reply code and length. A SENT frame that really is short is reported with its length. No firmware release, from companion-v1.0.0a to v1.19.0, sends a SENT frame shorter than 10 bytes, so the parser still requires 10.

## 0.1.0-alpha.1 - 2026-12-19

### Added

- `HOPLIGHT_MAP_TILE_URL` and `HOPLIGHT_MAP_ATTRIBUTION` choose the map tile server; the Content-Security-Policy follows the configured host. The default is unchanged.
- `HOPLIGHT_MAX_HOP_KM` (200) and `HOPLIGHT_MAX_COVERAGE_KM` (1000) replace the fixed distance limits used to resolve path hashes and to drop bad positions from the Antenna view.
- The community feed takes a `topic_root` (default `meshcore`) and accepts any region name that is a valid MQTT topic level, not only a three-letter airport code.
- Radio presets for the regions in the MeshCore app's suggested settings (Australia, Brazil, Costa Rica, Czech Republic, 433 MHz EU, Netherlands, Portugal, Thailand, Vietnam and more). The New Zealand preset is now labelled Gisborne, which is what its numbers are, and a Narrow one is added.
- Metric or imperial units for distances (map scale, Antenna view) and telemetry temperatures, chosen under Account → Display and kept per browser. The API and exports are unchanged.
- Release pipeline: a `v*` tag publishes a GitHub release with binaries for Linux (amd64, arm64, armv7), macOS (amd64, arm64) and Windows (amd64), checksums and notes from this changelog; versions with a hyphen (`-alpha.1`) are prereleases, and their container image no longer takes the `latest` or `major.minor` tags. CI smoke-tests the amd64 and arm64 images, uploads coverage to Codecov, and runs CodeQL and dependency review.
- Live packet animation on the map and topology graph, with a one-hour replay.
- Messages show every heard copy with its relays and signal; reply, conversation search, resend and copy.
- Network health page: repeater activity, last-hop signal and node clock error.
- Packet grouping, and filters by node, hop count and SNR.
- Community packet feed (`community` integration) and the `add-integration` command.
- New logo.
- Metrics export to InfluxDB (1, 2, 3) and PostgreSQL or TimescaleDB (`influxdb` and `postgres` integrations), and `HOPLIGHT_REPEATER_POLL` to request status and telemetry from favourite repeaters on a schedule. Repeater status and telemetry also appear on `/metrics`.
- Repeaters page listing repeaters and room servers, each with a link to its controls.
- Network health tabs: Echoes (copies of a flood packet over time, also in the packet view), Antenna (nodes heard with no relay, by bearing and distance), Links (signal in each direction) and Hashes (shared path hashes). API: `/api/v1/network/echoes`, `coverage`, `links` and `collisions`.
- Repeater performance on the Manage tab, replacing Repeater history. Headline figures (noise floor, flood packets heard, receive error share, neighbour SNR, neighbours heard, trace replies, transmit airtime, reboots) against the period before; a neighbour links table with trace replies and median SNR each way, now and before; charts of neighbour SNR in both directions, the link to your radio, noise, error share, traffic, airtime, battery, uptime and each telemetry sensor. Ranges from 6 hours to all history, resolution from every reply to daily, drag across any chart to zoom every chart, one crosshair across charts, legend entries hide or show a series, reboots marked, and a table view per chart. Links to a link test or trace already set up for the repeater. API: `GET /api/v1/contacts/{key}/links`.
- Auto refresh on a repeater's Manage tab: off, 1, 5, 15 or 30 minutes. It reloads stored status, telemetry, links and neighbours without transmitting, and can also ask the repeater for status at intervals of 5 minutes or more. It pauses while the browser tab is hidden and is remembered per browser.
- Repeater management section in the navigation: Repeaters, a direct entry for each repeater with a saved password or marked favourite, Health and Diagnostics.
- Metrics export: `repeater_neighbour` measurement with the SNR each favourite repeater reports for each neighbour, requested hourly by `HOPLIGHT_REPEATER_POLL`; `trace` and `trace_hop` gain `path` and `target` tags, and `trace_hop` gains `from`.
- Tests for secret storage, configuration, authentication, the store, the importer, the radio transport and client, the protocol codec and the event bus; `npm run test:coverage` in `web/` reports web coverage.

### Changed

- Packet summaries and the packet view show a node as name and hash, for example `Hilltop (aa)`, and resolve your own radio's hash to its name.
- Status history requests may return up to 20,000 replies (was 5,000).
- Licence changed from MIT to GPL-3.0-or-later.
- Shared hop hashes are resolved by observed links, distance and recency.
- Pages fit a phone screen.
- A repeater or room server opens on its Manage tab for users with `repeater:admin`. The Radio page is now My radio, and signal figures say whether they were measured at your radio or reported by the repeater.
- Documentation and deploy examples no longer assume one site: placeholder region, broker, storage class and proxy range, pinned image tags, a compose-aware RemoteTerm import, and a secret-scanning CI job.

### Fixed

- Last heard did not move when a node answered a request (status, telemetry, login and the rest) or forwarded an answered trace. A trace hash shared by several known relays moves none of them.
- Signal readings and hop counts of relayed adverts were credited to the sender. The upgrade clears stored readings not known to be direct.

## Initial release

First public version, under the MIT licence.
