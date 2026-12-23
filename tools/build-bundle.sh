#!/bin/sh
# Concatenate inject/src into dist/inject.js (+ dist/vimcal-unofficial.user.js). POSIX sh only.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SRC="$ROOT/inject/src"
OUT="${1:-$ROOT/dist}"
VERSION=$(tr -d ' \t\r\n' < "$ROOT/inject/VERSION")
MIN_SHELL_API=$(tr -d ' \t\r\n' < "$ROOT/inject/MIN_SHELL_API")
case "$VERSION" in ''|*[!0-9]*) echo "inject/VERSION must be an integer" >&2; exit 1;; esac
case "$MIN_SHELL_API" in ''|*[!0-9]*) echo "inject/MIN_SHELL_API must be an integer" >&2; exit 1;; esac

mkdir -p "$OUT"
TMP="$OUT/.inject.js.tmp"

# A CSS file as a JS single-quoted string literal (escape \ and ', join lines with \n).
css_literal() {
  printf "'"
  sed -e 's/\\/\\\\/g' -e "s/'/\\\\'/g" "$1" | awk 'BEGIN { ORS = "" } { if (NR > 1) print "\\n"; print }'
  printf "'"
}

{
  echo "/* vimcal-android-unofficial inject bundle v$VERSION (minShellApi $MIN_SHELL_API) */"
  echo "/* Unofficial; not affiliated with Vimcal. https://github.com/azoff/vimcal-android-unofficial */"
  echo "(function () {"
  echo "  'use strict';"
  echo "  if (window.__vau || location.origin !== 'https://calendar.vimcal.com' || window.top !== window) return;"
  echo "  const VAU = window.__vau = { version: $VERSION, minShellApi: $MIN_SHELL_API, modules: {}, boot: window.__VAU_BOOT || {} };"
  printf "  VAU.css = { layout: "
  css_literal "$SRC/layout.css"
  echo " };"
  for f in "$SRC"/[0-9][0-9]-*.js; do
    echo
    echo "/* ---- $(basename "$f") ---- */"
    cat "$f"
  done
  echo
  echo "VAU.start();"
  echo "})();"
} > "$TMP"
mv "$TMP" "$OUT/inject.js"

{
  echo "// ==UserScript=="
  echo "// @name         Vimcal Unofficial phone fixes"
  echo "// @namespace    https://github.com/azoff/vimcal-android-unofficial"
  echo "// @version      $VERSION"
  echo "// @description  Unofficial phone layout fixes for Vimcal (not affiliated with Vimcal)"
  echo "// @match        https://calendar.vimcal.com/*"
  echo "// @run-at       document-start"
  echo "// @grant        none"
  echo "// ==/UserScript=="
  cat "$OUT/inject.js"
} > "$OUT/vimcal-unofficial.user.js"

echo "built $OUT/inject.js (v$VERSION, $(wc -c < "$OUT/inject.js") bytes)"
