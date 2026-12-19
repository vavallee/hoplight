#!/usr/bin/env bash
# Tests for release-notes.sh. Run: .github/scripts/release-notes_test.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
script="$here/release-notes.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cat > "$work/CHANGELOG.md" <<'CHANGELOG'
# Changelog

## Unreleased

### Added

- Work in progress.

## 0.1.0-alpha.1 - 2026-01-02

### Added

- First alpha.

### Fixed

- Something.

## [0.0.9] - 2025-12-01

- Older.

## 0.0.90

- Not 0.0.9.

## 0.0.1

CHANGELOG

failures=0

check() {
  local name=$1 want=$2 got=$3
  if [ "$want" = "$got" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name"
    echo "--- want"; echo "$want"; echo "--- got"; echo "$got"
    failures=$((failures + 1))
  fi
}

check_fails() {
  local name=$1
  shift
  if "$@" > /dev/null 2>&1; then
    echo "FAIL $name (exited 0)"
    failures=$((failures + 1))
  else
    echo "ok   $name"
  fi
}

check "prerelease section, v prefix stripped" \
  $'### Added\n\n- First alpha.\n\n### Fixed\n\n- Something.' \
  "$("$script" v0.1.0-alpha.1 "$work/CHANGELOG.md")"

check "bracketed heading, stops at the next heading, not a prefix match" \
  "- Older." \
  "$("$script" v0.0.9 "$work/CHANGELOG.md")"

check "tag without v prefix" \
  "- Older." \
  "$("$script" 0.0.9 "$work/CHANGELOG.md")"

check_fails "missing version" "$script" v9.9.9 "$work/CHANGELOG.md"
check_fails "empty section" "$script" v0.0.1 "$work/CHANGELOG.md"
check_fails "Unreleased is not a release" "$script" vUnreleased "$work/CHANGELOG.md"
check_fails "no tag argument" "$script"
check_fails "missing changelog" "$script" v0.1.0-alpha.1 "$work/absent.md"

exit $((failures > 0))
