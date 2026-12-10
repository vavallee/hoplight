# Contributing

Bug reports, ideas and pull requests are welcome. For anything substantial, open an issue first so we can agree on the shape.

## Setup

Go 1.26 and Node 26. No radio is needed: `HOPLIGHT_RADIO_TRANSPORT=sim` runs a simulated mesh (see Building in the [README](README.md)). For web work, `npm run dev` in `web/` serves the interface with reload.

## Checks

```sh
gofmt -l cmd internal tools
go vet ./...
go test -race ./...
golangci-lint run
cd web && npm run typecheck && npm run lint && npm test && npm run build
```

- Add or update tests with the change.
- Document new environment variables in `docs/configuration.md` and new routes in `internal/api/openapi.yaml`.
- Database changes are new files in `internal/store/migrations/`; never edit a released one.
- Check the layout at a phone width (390 px) for interface changes.

## Licensing

HopLight is licensed under GPL-3.0-or-later. By contributing you agree that your contribution is released under the same licence, and that you have the right to submit it.

- New source files start with:

  ```
  // Copyright (C) 2026 vavallee
  // SPDX-License-Identifier: GPL-3.0-or-later
  ```

- A new dependency must have a GPL-3.0-compatible licence. After changing dependencies, run `go run ./tools/licensegen` and commit `THIRD_PARTY_LICENSES.md`.
- Do not copy code from projects whose licence you have not checked.

## Privacy

Never post channel keys, passwords, tokens, your radio's private key or unredacted packet captures in an issue, a test or a screenshot. Use the simulator for examples.
