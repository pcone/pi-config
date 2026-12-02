#!/bin/sh
# Regenerate golden/report.txt from signature.json, as the selftest does. Run from the repo root.
set -e
root=docs/data/testdata/seat_burn
raw=$(mktemp)
python3 -c '
import sys
sys.path.insert(0, "docs/data")
import seat_burn
sys.exit(seat_burn.main(sys.argv[1:], signature_table=seat_burn.fixture_signature_table()))
' --sessions-dir "$root/logs" --meta-dir "$root/meta" \
  --since 2026-05-01 --until 2026-05-03 > "$raw"
sed "s|$(pwd -P)/$root/logs|<SESSIONS>|; s|$(pwd -P)/$root/meta|<META>|" "$raw" > "$root/golden/report.txt"
rm -f "$raw"
