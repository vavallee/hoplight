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

### Changed

- Licence changed from MIT to GPL-3.0-or-later.
- Shared hop hashes are resolved by observed links, distance and recency.
- Pages fit a phone screen.

### Fixed

- Signal readings and hop counts of relayed adverts were credited to the sender. The upgrade clears stored readings not known to be direct.

## Initial release

First public version, under the MIT licence.
