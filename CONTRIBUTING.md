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

- Every change comes with tests: a bug fix with a test that fails without the fix, a feature with tests for its behaviour. If a change cannot be tested automatically, say why in the pull request.
- Describe in the pull request how you tested the change: which checks you ran, and what you tried by hand (for example against the simulator).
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

## Releasing

Maintainers only. A release is a tag; CI does the rest.

1. In `CHANGELOG.md`, rename `## Unreleased` to `## <version> - <date>` (for example `## 0.1.0-alpha.1 - 2026-01-31`, without the `v`) and add a fresh empty `## Unreleased` above it. Merge that through a pull request.
2. Tag the merge commit on `main` and push the tag:

   ```sh
   git tag -a v0.1.0-alpha.1 -m "v0.1.0-alpha.1"
   git push origin v0.1.0-alpha.1
   ```

3. CI then publishes, with no further steps:
   - `release.yml`: a GitHub release with binaries for Linux (amd64, arm64, armv7), macOS (amd64, arm64) and Windows (amd64), a checksums file, and notes taken from the matching `CHANGELOG.md` section (`.github/scripts/release-notes.sh`). It fails if the section is missing or empty.
   - `ci.yml`: the container image on `ghcr.io/vavallee/hoplight` for linux/amd64 and linux/arm64, tagged with the version, and for a final release also `major.minor` and `latest`.

A version with a hyphen (`-alpha.1`, `-beta.1`, `-rc.1`) is a prerelease: the GitHub release is marked as one, and the image gets only its full version tag, never `latest`. There is no separate switch; the version in the tag decides.

To check the binaries locally without publishing, run `goreleaser release --snapshot --clean --skip=publish`.
