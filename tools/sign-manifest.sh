#!/bin/sh
# Sign a release manifest with the APK signing key (SPEC §8.2, §10.2) and self-check the result.
# Usage: tools/sign-manifest.sh <keystore> <manifest.json> <out.sig> [<apk>]
# Env: SIGNING_KEYSTORE_PASSWORD, SIGNING_KEY_ALIAS, SIGNING_KEY_PASSWORD; APKSIGNER (path, needed with <apk>).
# Writes base64(signature of the exact manifest bytes). Temporary key material is shredded.
set -eu
[ $# -ge 3 ] || { echo "usage: $0 <keystore> <manifest.json> <out.sig> [<apk>]" >&2; exit 2; }
KS=$1 MANIFEST=$2 OUT=$3 APK=${4:-}
umask 077
TMP=$(mktemp -d)
cleanup() { find "$TMP" -type f -exec shred -u {} + 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT INT TERM

# keytool normalises JKS or PKCS12 input into a PKCS12 file OpenSSL 3 can read.
keytool -importkeystore -noprompt \
  -srckeystore "$KS" -srcstorepass:env SIGNING_KEYSTORE_PASSWORD \
  -srcalias "$SIGNING_KEY_ALIAS" -srckeypass:env SIGNING_KEY_PASSWORD \
  -destkeystore "$TMP/key.p12" -deststoretype PKCS12 -deststorepass:env SIGNING_KEY_PASSWORD >/dev/null 2>&1
openssl pkcs12 -in "$TMP/key.p12" -nocerts -nodes -passin env:SIGNING_KEY_PASSWORD -out "$TMP/key.pem"
keytool -exportcert -rfc -keystore "$KS" -storepass:env SIGNING_KEYSTORE_PASSWORD \
  -alias "$SIGNING_KEY_ALIAS" > "$TMP/cert.pem"

openssl dgst -sha256 -sign "$TMP/key.pem" -out "$TMP/sig.bin" "$MANIFEST"
openssl x509 -in "$TMP/cert.pem" -pubkey -noout > "$TMP/pub.pem"
openssl dgst -sha256 -verify "$TMP/pub.pem" -signature "$TMP/sig.bin" "$MANIFEST" >/dev/null
base64 -w0 "$TMP/sig.bin" > "$OUT"

if [ -n "$APK" ]; then
  # The app verifies manifests against its own signing certificate: they must be the same.
  want=$(openssl x509 -in "$TMP/cert.pem" -outform DER | sha256sum | cut -d' ' -f1)
  got=$("${APKSIGNER:?set APKSIGNER}" verify --print-certs "$APK" | grep 'certificate SHA-256 digest:' | head -n1 | sed 's/.*digest: *//' | tr -d '[:space:]')
  if [ "$want" != "$got" ]; then
    echo "error: APK signer ($got) is not the keystore certificate ($want)" >&2
    exit 1
  fi
fi
echo "manifest signed and verified (cert sha256 $(openssl x509 -in "$TMP/cert.pem" -outform DER | sha256sum | cut -c1-16)…)" >&2
