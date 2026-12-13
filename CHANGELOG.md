# Changelog

Notable changes to HopLight. The format loosely follows [Keep a Changelog](https://keepachangelog.com).

## Unreleased

### Added

- Live packet animation on the map and topology graph, with a one-hour replay.
- Messages show every heard copy with its relays and signal; reply, conversation search, resend and copy.
- Network health page: repeater activity, last-hop signal and node clock error.
- Packet grouping, and filters by node, hop count and SNR.
- Community packet feed (`community` integration) and the `add-integration` command.
- New logo.
- Metrics export to InfluxDB (1, 2, 3) and PostgreSQL or TimescaleDB (`influxdb` and `postgres` integrations), and `HOPLIGHT_REPEATER_POLL` to request status and telemetry from favourite repeaters on a schedule. Repeater status and telemetry also appear on `/metrics`.
- Repeaters page listing repeaters and room servers, each with a link to its controls.
- Network health tabs: Echoes (copies of a flood packet over time, also in the packet view), Antenna (nodes heard with no relay, by bearing and distance), Links (signal in each direction) and Hashes (shared path hashes). API: `/api/v1/network/echoes`, `coverage`, `links` and `collisions`.
- Repeater history on the Manage tab: every status figure charted at once (noise floor, battery, airtime, packets and receive errors per hour, last packet signal, uptime, transmit queue) plus each telemetry sensor, over 24 hours, 7 days or 30 days.

### Changed

- Licence changed from MIT to GPL-3.0-or-later.
- Shared hop hashes are resolved by observed links, distance and recency.
- Pages fit a phone screen.
- A repeater or room server opens on its Manage tab for users with `repeater:admin`. The Radio page is now My radio, and signal figures say whether they were measured at your radio or reported by the repeater.

### Fixed

- Last heard did not move when a node answered a request (status, telemetry, login and the rest) or forwarded an answered trace. A trace hash shared by several known relays moves none of them.
- Signal readings and hop counts of relayed adverts were credited to the sender. The upgrade clears stored readings not known to be direct.

## Initial release

First public version, under the MIT licence.
