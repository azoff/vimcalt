#!/bin/sh
# Fail if tracked (or new, not ignored) files contain personal data shapes (SPEC §10.3):
# emails outside example.com/example.org/users.noreply.github.com, JWT-shaped strings,
# Google auth codes, or image files outside app/src/main/res and docs/.
set -eu
cd "$(dirname -- "$0")/.."

fail=0
report() { echo "check-no-pii: $1" >&2; fail=1; }

# Text search over tracked + untracked-but-not-ignored files; -I skips binaries.
search() { git grep -I -n --untracked -E "$@" -- . || true; }

# Every address-shaped match is checked on its own (a line may hold allowed and bad ones).
bad_emails=$(search -o '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}' \
  | grep -v -E ':[^:]*@(([A-Za-z0-9-]+\.)*example\.(com|org)|users\.noreply\.github\.com)$' || true)
[ -n "$bad_emails" ] && report "email addresses outside example.com/example.org/users.noreply.github.com:
$bad_emails"

jwts=$(search 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}')
[ -n "$jwts" ] && report "JWT-shaped strings:
$jwts"

codes=$(search 'code=4/[A-Za-z0-9_-]{10,}|code=4%2F[A-Za-z0-9_-]{10,}')
[ -n "$codes" ] && report "Google authorization codes:
$codes"

images=$( { git ls-files; git ls-files --others --exclude-standard; } \
  | grep -i -E '\.(png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$' \
  | grep -v -E '^(app/src/main/res/|docs/)' || true)
[ -n "$images" ] && report "image files outside app/src/main/res and docs/ (screenshots?):
$images"

if [ "$fail" -ne 0 ]; then
  exit 1
fi
echo "check-no-pii: ok"
