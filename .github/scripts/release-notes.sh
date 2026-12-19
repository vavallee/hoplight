#!/usr/bin/env bash
# Print the CHANGELOG.md section for a release tag, without its heading.
# Usage: release-notes.sh <tag> [changelog]   (tag such as v0.1.0-alpha.1)
# Fails when the section is missing or empty, so a release is never published
# with blank notes.
set -euo pipefail

tag=${1:?usage: release-notes.sh <tag> [changelog]}
changelog=${2:-CHANGELOG.md}
version=${tag#v}

case $version in
  [0-9]*) ;;
  *) echo "$tag is not a version tag" >&2; exit 1 ;;
esac

notes=$(awk -v version="$version" '
  /^## / {
    if (found) exit
    heading = substr($0, 4)
    sub(/^\[/, "", heading)
    if (index(heading, version) == 1) {
      rest = substr(heading, length(version) + 1)
      found = (rest == "" || rest ~ /^[] ]/)
    }
    next
  }
  found { print }
' "$changelog")

notes=$(printf '%s\n' "$notes" | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}')

if [ -z "$notes" ]; then
  echo "no release notes for $version in $changelog" >&2
  exit 1
fi
printf '%s\n' "$notes"
