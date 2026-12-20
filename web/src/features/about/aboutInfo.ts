// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

export const REPO_URL = 'https://github.com/vavallee/hoplight'

// A version the release pipeline stamps from a git tag: major.minor.patch,
// with an optional pre-release suffix such as -alpha.1.
const TAGGED = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

/** What kind of build a version string names. `edge` is the image CI builds
 * from main, `dev` is the default of a build made without a version. */
export function buildChannel(version: string): string {
  if (TAGGED.test(version)) return version.includes('-') ? 'Pre-release' : 'Release'
  if (version === 'edge') return 'Rolling build of main'
  if (version === 'dev') return 'Local build'
  return 'Unknown'
}

/** GitHub release for a tagged version; the tag carries a leading v that the
 * stamped version does not. */
export function releaseUrl(version: string): string | null {
  return TAGGED.test(version) ? `${REPO_URL}/releases/tag/v${version}` : null
}
