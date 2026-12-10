# Security policy

HopLight holds channel keys and repeater passwords and controls a radio transmitter, so reports are taken seriously.

## Supported versions

Only the latest build of `main` (the `edge` image) and the latest release receive fixes.

## Reporting a vulnerability

**Do not open a public issue.** Report it privately through [GitHub security advisories](https://github.com/vavallee/hoplight/security/advisories/new). Include what the problem allows, steps to reproduce, the commit or image tag, and the relevant configuration with secrets removed.

Expect an acknowledgement within 7 days and an assessment within 14. Reporters are credited unless they ask not to be. There is no bug bounty.

## Scope

In scope: authentication or authorisation bypass, server-side request forgery, injection, cross-site scripting or request forgery, secrets disclosed through the API, logs or image, and supply-chain problems in the published image.

Out of scope: attacks that need a compromised host or reverse proxy, and weaknesses in the MeshCore protocol itself (report those to MeshCore).

The design is described in [docs/security.md](docs/security.md).
