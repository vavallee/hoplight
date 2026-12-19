# Changelog

Notable changes to HopLight. The format loosely follows [Keep a Changelog](https://keepachangelog.com).

## Unreleased

### Added

- `HOPLIGHT_MAP_TILE_URL` and `HOPLIGHT_MAP_ATTRIBUTION` choose the map tile server; the Content-Security-Policy follows the configured host. The default is unchanged.
- `HOPLIGHT_MAX_HOP_KM` (200) and `HOPLIGHT_MAX_COVERAGE_KM` (1000) replace the fixed distance limits used to resolve path hashes and to drop bad positions from the Antenna view.
- The community feed takes a `topic_root` (default `meshcore`) and accepts any region name that is a valid MQTT topic level, not only a three-letter airport code.
- Radio presets for the regions in the MeshCore app's suggested settings (Australia, Brazil, Costa Rica, Czech Republic, 433 MHz EU, Netherlands, Portugal, Thailand, Vietnam and more). The New Zealand preset is now labelled Gisborne, which is what its numbers are, and a Narrow one is added.
- Metric or imperial units for distances (map scale, Antenna view) and telemetry temperatures, chosen under Account → Display and kept per browser. The API and exports are unchanged.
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

### Changed

- Packet summaries and the packet view show a node as name and hash, for example `blackmonday (aa)`, and resolve your own radio's hash to its name.
- Status history requests may return up to 20,000 replies (was 5,000).
- Licence changed from MIT to GPL-3.0-or-later.
- Shared hop hashes are resolved by observed links, distance and recency.
- Pages fit a phone screen.
- A repeater or room server opens on its Manage tab for users with `repeater:admin`. The Radio page is now My radio, and signal figures say whether they were measured at your radio or reported by the repeater.

### Fixed

- Last heard did not move when a node answered a request (status, telemetry, login and the rest) or forwarded an answered trace. A trace hash shared by several known relays moves none of them.
- Signal readings and hop counts of relayed adverts were credited to the sender. The upgrade clears stored readings not known to be direct.

## Initial release

First public version, under the MIT licence.
