#!/bin/sh
# Print the release manifest.json (SPEC §8.2) for a tag, APK and inject bundle.
# Usage: tools/make-manifest.sh <tag> <apk> <inject.js>   (run from anywhere)
# Signing the output is done by the caller (release.yml).
set -eu
[ $# -eq 3 ] || { echo "usage: $0 <tag> <apk> <inject.js>" >&2; exit 2; }
TAG=$1 APK=$2 BUNDLE=$3
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

prop() { sed -n "s/^$1=//p" "$ROOT/version.properties" | tr -d '[:space:]'; }
SHELL_VERSION=$(prop shellVersionName)
SHELL_API=$(prop shellApi)
MAJOR=${SHELL_VERSION%%.*}
MINOR=${SHELL_VERSION#*.}
VERSION_CODE=$((MAJOR * 1000 + MINOR))
BUNDLE_VERSION=$(tr -d '[:space:]' < "$ROOT/inject/VERSION")
MIN_SHELL_API=$(tr -d '[:space:]' < "$ROOT/inject/MIN_SHELL_API")

size() { wc -c < "$1" | tr -d '[:space:]'; }
sha() { sha256sum "$1" | cut -d' ' -f1; }

cat <<JSON
{
  "schema": 1,
  "tag": "$TAG",
  "apk": { "versionCode": $VERSION_CODE, "versionName": "$SHELL_VERSION", "shellApi": $SHELL_API,
           "asset": "$(basename "$APK")", "size": $(size "$APK"), "sha256": "$(sha "$APK")" },
  "bundle": { "version": $BUNDLE_VERSION, "minShellApi": $MIN_SHELL_API,
              "asset": "$(basename "$BUNDLE")", "size": $(size "$BUNDLE"), "sha256": "$(sha "$BUNDLE")" }
}
JSON
