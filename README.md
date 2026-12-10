# HopLight

A self-hosted network console for [MeshCore](https://github.com/meshcore-dev/MeshCore) LoRa meshes.

HopLight connects to a MeshCore **companion radio** over TCP (WiFi firmware) or USB serial. It shows what your node hears and lets you manage, visualise and troubleshoot the mesh around it from a browser. It covers what [Remote Terminal for MeshCore](https://github.com/jkingsman/Remote-Terminal-for-MeshCore) does, rebuilt around network operations: where the links are, how good they are, and why a message didn't make it.

- **Network view:** a live map, a topology graph inferred from advert paths, repeater neighbour tables and traces, and per-node link history.
- **Troubleshooting:**
  - traces with per-hop SNR, with 4/2/1-byte hash fallback
  - path discovery in both directions
  - zero-hop neighbour discovery (both link directions)
  - repeated traces with min/median/max
  - a guided **repeater link test** that runs status, neighbours and traces with before/after deltas
  - a packet inspector that dissects and decrypts captured traffic
- **Management:**
  - contacts and channels
  - direct and channel messaging with delivery tracking
  - repeater and room-server administration: login, status, telemetry, neighbours, ACL, owner info, remote CLI
  - full companion radio configuration
- **API-first:** everything the UI does goes through a versioned REST API (`/api/v1`, OpenAPI at `/api/v1/openapi.yaml`) plus a WebSocket event stream. Personal API tokens are scoped and capped by the owner's role.
- **Security-first:**
  - OIDC sign-in (Authentik and any compliant IdP), local accounts or trusted forward-auth headers
  - role-based permissions and an audit log
  - stored secrets encrypted at rest
  - SSRF-guarded integrations
  - no in-process code execution (see [docs/security.md](docs/security.md))
- **Integrations:** signed webhooks, Apprise, MQTT and Prometheus metrics.
- **Docker-only distribution:** one static binary in a distroless, non-root image.

## Quick start

Try it without hardware, using the built-in simulated mesh:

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

> **One client per radio.** The companion firmware's TCP interface accepts one client. When HopLight connects, any other app using that radio over WiFi is disconnected, and vice versa. To run something else briefly, use **Radio → Disconnect**; HopLight then releases the radio until you click Reconnect.

Kubernetes users: see [deploy/k8s/hoplight.yaml](deploy/k8s/hoplight.yaml).

Moving from RemoteTerm:

```sh
kubectl -n meshcore cp <remoteterm-pod>:/app/data/meshcore.db ./meshcore.db
docker run --rm -v hoplight-data:/data -v $PWD/meshcore.db:/import.db:ro \
  ghcr.io/vavallee/hoplight:edge import-remoteterm /import.db
```

This imports contacts (with favourites and blocks), channels, message history and advert paths. It is idempotent.

## Documentation

- [Configuration](docs/configuration.md): every `HOPLIGHT_*` variable
- [Authentik / OIDC setup](docs/authentik.md)
- [Security model](docs/security.md)
- [API](docs/api.md)
- [RemoteTerm parity](docs/parity.md)

## Building

```sh
cd web && npm ci && npm run build && cd ..   # writes internal/webui/dist
go build ./cmd/hoplight
HOPLIGHT_RADIO_TRANSPORT=sim HOPLIGHT_DATA_DIR=./data \
HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD=dev-password-123 ./hoplight
```

Requires Go 1.26 and Node 26. `go test ./...` runs the protocol and packet vectors and an end-to-end radio session against the simulator.

## License

MIT. MeshCore is © its authors; HopLight is an independent project and is not affiliated with it.
