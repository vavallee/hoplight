<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/vavallee/hoplight/main/.github/assets/logo-dark.png">
    <img src="https://raw.githubusercontent.com/vavallee/hoplight/main/.github/assets/logo-light.png" alt="HopLight" width="300">
  </picture>
</h1>

<p align="center">
  <strong>See your MeshCore mesh, message over it, and find out why a packet did not make it. One container.</strong><br>
  HopLight connects to a MeshCore companion radio over WiFi or USB, shows what it hears, and gives you the tools to manage and troubleshoot the mesh around it from a browser.
</p>

<p align="center">
  <a href="https://github.com/vavallee/hoplight/actions/workflows/ci.yml"><img src="https://github.com/vavallee/hoplight/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/vavallee/hoplight/pkgs/container/hoplight"><img src="https://img.shields.io/badge/image-ghcr.io-2496ED?logo=docker&logoColor=white" alt="Container image" /></a>
  <a href="https://github.com/vavallee/hoplight/blob/main/LICENSE"><img src="https://img.shields.io/github/license/vavallee/hoplight" alt="License: GPL v3" /></a>
</p>

> **Alpha.** The first release is [0.1.0-alpha.1](https://github.com/vavallee/hoplight/releases/tag/v0.1.0-alpha.1). Expect rough edges and breaking changes between alphas, and back up the `/data` volume before you upgrade. Images are published for amd64 and arm64, and the release has binaries for Linux (amd64, arm64, armv7), macOS and Windows.

---

<p align="center">
  <img src="docs/screenshots/tour.gif" alt="HopLight: a repeater workbench with its direct neighbours, the Experiment and Manage views, then network health, messages, the map and the topology graph" width="1200">
</p>

## Why HopLight

A mesh that mostly works is hard to debug: a message fails and you cannot tell which repeater, which direction or which hop. HopLight is built around that question, with the radio's everyday jobs alongside it.

- **See where packets go.** Packets move along their relay path on a live map and a topology graph, and you can replay the last hour. Hops that had to be guessed are drawn dashed.
- **Read a message's route in the chat.** Every copy your radio heard, with its relays and signal.
- **Test a link instead of guessing.** Traces with per-hop signal-to-noise ratio (SNR), path discovery in both directions, zero-hop neighbour discovery, repeated traces and a guided repeater link test.
- **Manage repeaters in one place.** A Repeater management section holds every repeater, and each has a workbench that opens on a connection header (is it answering, the route through each relay with link margins, transmit pacing). Its Links view shows every direct neighbour on a two-sided margin gauge that names who hears whom, the routes that cross relays, and a timeline you can replay. Its Experiment view marks an antenna move or a reboot, then compares before and after with overlaid charts, a change per neighbour and by-hour heatmaps, with an aiming view for live signal while you move an antenna. Its Manage view holds login, status, settings, clock, access list and the command line. The time range and the neighbour sort are remembered in your browser.
- **Watch the mesh's health.** How often each repeater relays, how well you hear it directly, and which nodes have wrong clocks.
- **See what your radio hears.** When each copy of a message arrived and by which relays, how far you hear in each direction, links that are weaker one way than the other, and repeaters that share a path hash.
- **Share it safely.** Single sign-on through OpenID Connect (OIDC), roles, an audit log, scoped API tokens, and stored secrets encrypted at rest.
- **Use it from a phone.** The pages fit a narrow screen.

<p align="center">
  <img src="docs/screenshots/messages.png" alt="A channel conversation with one message's relay path expanded" width="1200">
</p>

<p align="center">
  <img src="docs/screenshots/workbench-links.png" alt="A repeater's Links view: each direct neighbour on a two-sided gauge that names who hears whom, with one neighbour's history and signal distribution open beside the list" width="1200">
</p>

<p align="center">
  <img src="docs/screenshots/workbench-experiment.png" alt="A repeater's Experiment view: the two windows either side of an antenna move overlaid per neighbour, with noise floor, receive error share and airtime" width="1200">
</p>

## Quick start

Try it without hardware, using the built-in simulated mesh (this runs the `0.1.0-alpha.1` release):

```sh
curl -O https://raw.githubusercontent.com/vavallee/hoplight/main/deploy/compose/docker-compose.demo.yml
docker compose -f docker-compose.demo.yml up
# open http://localhost:8080, sign in as admin / hoplight-demo-admin
```

With a real radio:

```sh
mkdir hoplight && cd hoplight
curl -O https://raw.githubusercontent.com/vavallee/hoplight/main/deploy/compose/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/vavallee/hoplight/main/deploy/compose/.env.example
$EDITOR .env      # radio address, base URL, admin password or OIDC
docker compose up -d
```

> **One client per radio.** The companion firmware's TCP interface accepts one client. When HopLight connects, any other app using that radio over WiFi is disconnected, and vice versa. To run something else briefly, use **My radio → Disconnect**; HopLight then releases the radio until you click Reconnect.

Kubernetes users: see [deploy/k8s/hoplight.yaml](deploy/k8s/hoplight.yaml). The image is built for amd64 and arm64, runs as a non-root user and has no shell.

### Coming from RemoteTerm

Copy the RemoteTerm database file to the machine that runs HopLight, then stop HopLight so nothing else writes to its database:

```sh
docker compose stop hoplight    # or: docker stop hoplight
docker volume ls                # find the data volume
```

Compose prefixes the volume with the project name (by default the directory name), for example `compose_hoplight-data`. Run the import with that name:

```sh
docker run --rm -v <volume-name>:/data -v "$PWD/meshcore.db:/import.db:ro" \
  ghcr.io/vavallee/hoplight:0.1.0-alpha.1 import-remoteterm /import.db
docker compose start hoplight
```

On Kubernetes, scale the HopLight deployment to zero, then run the same import command as a one-off Job that mounts the HopLight volume. To fetch the file from a RemoteTerm pod (placeholder namespace and pod):

```sh
kubectl -n <namespace> cp <remoteterm-pod>:/app/data/meshcore.db ./meshcore.db
```

This imports contacts (with favourites and blocks), channels, message history with its paths, and advert paths. It is safe to run again.

## How HopLight fits

Two good projects sit next to this one. The table summarises what each says about itself in its own README, as of December 2026. If something here is wrong or unfair, please [open an issue](https://github.com/vavallee/hoplight/issues).

| | What it is | Gets data from | Pick it when |
|---|---|---|---|
| **HopLight** | Console for one companion radio: messaging, repeater administration, diagnostics | A companion radio over TCP or serial | You want to troubleshoot links, administer repeaters, or give others access with single sign-on |
| [Remote Terminal for MeshCore](https://github.com/jkingsman/Remote-Terminal-for-MeshCore) | Web client for a companion radio, with bots and integrations | A companion radio over serial, TCP or Bluetooth | You want Python bots, Bluetooth, or server-side decryption with no contact limit |
| [CoreScope](https://github.com/Kpa-clawbot/CoreScope) | Analyser for a whole mesh | Packets sent by observers over MQTT | You run several observers and want mesh-wide analytics and replay |

### What HopLight does not do yet

- Bluetooth radios: use WiFi or USB.
- Decrypting stored packets after you add a channel.
- Browser push notifications: use [Apprise](https://github.com/caronc/apprise) meanwhile.
- Regions and transport codes.
- Periodic adverts.
- Installing as a phone app, or serving under a sub-path.

The full comparison with RemoteTerm is in [docs/parity.md](docs/parity.md).

## Features

<details open>
<summary><strong>Network view</strong></summary>

- Live map and topology graph, built from advert paths, repeater neighbour tables and traces.
- Packet animation on both, with a one-hour replay.
- Network health: relay activity and last-hop signal per repeater, and node clock error.
- Per-node link history.
- Echoes: every heard copy of a flood packet on a time axis, one row per relay path, also in the packet view.
- Antenna: nodes heard with no relay, by bearing and distance.
- Links: the signal-to-noise ratio measured in each direction, from traces, neighbour tables and adverts.
- Hashes: repeaters sharing a 1, 2 or 3 byte path hash, and how many received hops were ambiguous.
- Repeaters often share a one-byte hash. HopLight picks one by observed links, then distance, then how recently it was heard, and marks guesses.

</details>

<details>
<summary><strong>Troubleshooting</strong></summary>

- Traces with per-hop SNR, with 4, 2 and 1-byte hash fallback.
- Path discovery in both directions, and zero-hop neighbour discovery showing both link directions.
- Repeated traces with minimum, median and maximum.
- A guided repeater link test: status, neighbours and traces with before and after differences.
- A packet inspector that dissects and decrypts captured traffic, groups copies and filters by node, hop count and SNR.

</details>

<details>
<summary><strong>Messaging and management</strong></summary>

- Direct and channel messaging with delivery tracking, every heard copy and its path, reply, search and resend.
- Contacts and channels.
- Repeater and room server administration: login, status, telemetry, neighbours, access list, owner info, remote command line.
- A Repeater management section in the navigation: all repeaters, a direct entry for each favourite or saved repeater, Health and Diagnostics.
- Repeater performance at the foot of each repeater's Links view: noise floor, flood packets heard, receive error share, neighbour SNR, trace replies, airtime, battery, uptime and reboots, each against the period before. A neighbour links table shows trace replies and median SNR in each direction, with the change.
- Charts from six hours to all history, from every reply to daily points. Drag across a chart to zoom all of them, hover for one crosshair across every chart, click a legend entry to hide a series, with reboots marked and a table view of each chart.
- Auto refresh in a repeater's workbench action bar, which can also ask the repeater for status at intervals of five minutes or more.
- Full companion radio configuration.

</details>

<details>
<summary><strong>Make it yours</strong></summary>

- Map tiles: point `HOPLIGHT_MAP_TILE_URL` at any tile server; the Content-Security-Policy follows the host.
- Community feed: choose the topic root and use any region name that is a valid MQTT topic level.
- Distance limits for resolving path hashes and dropping bad positions are settings, not constants.
- Radio presets for the regions in the MeshCore app's suggested settings.
- Metric or imperial units, kept per browser.

Every setting is in [docs/configuration.md](docs/configuration.md).

</details>

<details>
<summary><strong>Security and integrations</strong></summary>

- OIDC (Authentik and other providers), local accounts, or identity headers from a trusted proxy.
- Role-based permissions, audit log, stored secrets encrypted at rest.
- Everything the interface does goes through a versioned REST API (`/api/v1`, OpenAPI at `/api/v1/openapi.yaml`) plus a WebSocket event stream.
- Signed webhooks, Apprise, MQTT and Prometheus metrics.
- Metrics export to InfluxDB (1, 2 or 3) and PostgreSQL or TimescaleDB: your radio, every packet, messages, traces (tagged with path and target), the SNR each favourite repeater reports for each neighbour, and repeater status and telemetry, optionally polled on a schedule.
- Community packet feed: act as a MeshCore observer for CoreScope, LetsMesh and similar sites, with the login signed on the radio.
- No code execution inside the app.

</details>

<p align="center">
  <img src="docs/screenshots/health.png" alt="Network health: one card per repeater with relay counts and signal" width="1200">
</p>

<p align="center">
  <img src="docs/screenshots/mobile-messages.png" alt="Messages on a phone" width="250">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-map.png" alt="Map on a phone" width="250">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-health.png" alt="Network health on a phone" width="250">
</p>

<sub>All screenshots show the built-in simulator, with 14 days of generated repeater history on the repeater workbench.</sub>

## Documentation

| Topic | Where |
|-------|-------|
| **Configuration**: every `HOPLIGHT_*` variable | [docs/configuration.md](docs/configuration.md) |
| **Single sign-on** with Authentik and other OIDC providers | [docs/authentik.md](docs/authentik.md) |
| **Security model** | [docs/security.md](docs/security.md) |
| **API** | [docs/api.md](docs/api.md) |
| **MCP server** for AI agents (`hoplight mcp`) | [docs/mcp.md](docs/mcp.md) |
| **RemoteTerm parity** | [docs/parity.md](docs/parity.md) |
| **Changelog** | [CHANGELOG.md](CHANGELOG.md) |

## Community

- **[Issues](https://github.com/vavallee/hoplight/issues)** for bugs and feature requests.
- **[Discussions](https://github.com/vavallee/hoplight/discussions)** for questions and setups.

Report security problems privately: see [SECURITY.md](SECURITY.md).

## Building

```sh
cd web && npm ci && npm run build && cd ..   # writes internal/webui/dist
go build ./cmd/hoplight
HOPLIGHT_RADIO_TRANSPORT=sim HOPLIGHT_DATA_DIR=./data \
HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD=dev-password-123 ./hoplight
```

Requires Go 1.26 and Node 26. `go test ./...` runs the protocol and packet vectors and an end-to-end radio session against the simulator. [CONTRIBUTING.md](CONTRIBUTING.md) covers the checks a change has to pass.

## License

Copyright (C) 2026 vavallee

HopLight is free software: you can redistribute it and modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY. See [LICENSE](LICENSE).

The licences of the bundled third-party components are in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md), also at `/THIRD_PARTY_LICENSES.md` in the container image. Versions up to commit `49d0217` were released under the MIT licence.

## Disclaimer

HopLight is an independent project, not affiliated with or endorsed by MeshCore, Remote Terminal for MeshCore or CoreScope. It controls a radio transmitter: following the rules for your band and region is up to you.

## Acknowledgments

- [MeshCore](https://github.com/meshcore-dev/MeshCore) for the protocol and firmware.
- [Remote Terminal for MeshCore](https://github.com/jkingsman/Remote-Terminal-for-MeshCore), the feature reference HopLight started from.
- [CoreScope](https://github.com/Kpa-clawbot/CoreScope) for the ideas behind the packet animation and health views.
