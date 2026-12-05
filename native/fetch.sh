#!/usr/bin/env bash
# Fetches the pinned upstream sources of all native players into native/src.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p src
grep -v '^#' pins.txt | while read -r name url ref; do
  [ -z "$name" ] && continue
  if [ ! -d "src/$name/.git" ]; then git clone -q "$url" "src/$name"; fi
  git -C "src/$name" fetch -q --depth 1 origin "$ref" 2>/dev/null || git -C "src/$name" fetch -q origin
  git -C "src/$name" -c advice.detachedHead=false checkout -q "$ref" 2>/dev/null || git -C "src/$name" checkout -q FETCH_HEAD
  git -C "src/$name" submodule update -q --init --recursive --depth 1 2>/dev/null || true
  printf '%-16s %s\n' "$name" "$(git -C "src/$name" describe --tags --always)"
done
