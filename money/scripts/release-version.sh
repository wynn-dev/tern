#!/bin/sh
# Prints the version the next release from main gets: 0.MINOR.PATCH, where
# MINOR comes from package.json (bumped by hand) and PATCH is one past the
# newest v0.MINOR.* tag, or package.json's own patch when that is higher (so
# setting 0.6.0 by hand releases 0.6.0). Needs the repository's tags.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
base=$(sed -n 's/^  "version": "\([0-9]*\.[0-9]*\.[0-9]*\)",$/\1/p' "$root/package.json")
[ -n "$base" ] || {
  echo "release-version: can't read an x.y.z version from package.json" >&2
  exit 1
}
line=${base%.*}
patch=${base##*.}
last=$(git -C "$root" tag -l "v$line.*" | sed -n "s/^v$line\.\([0-9][0-9]*\)\$/\1/p" | sort -n | tail -n 1)
if [ -n "$last" ] && [ "$last" -ge "$patch" ]; then
  patch=$((last + 1))
fi
echo "$line.$patch"
