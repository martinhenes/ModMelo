#!/usr/bin/env bash
# Fetches the pinned upstream sources of all native players and encoders into native/src.
# A git repository is pinned to a tag or commit; a .tar.gz release (no git upstream) to its sha256.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p src
grep -v '^#' pins.txt | while read -r name url ref; do
  [ -z "$name" ] && continue
  if [[ "$url" == *.tar.gz ]]; then
    if [ ! -d "src/$name" ]; then
      tmp="$(mktemp)"
      curl -fsSL -o "$tmp" "$url"
      echo "$ref  $tmp" | shasum -a 256 -c - >/dev/null || { echo "$name: sha256 mismatch" >&2; rm -f "$tmp"; exit 1; }
      mkdir -p "src/$name" && tar -xzf "$tmp" -C "src/$name" --strip-components 1 && rm -f "$tmp"
    fi
    printf '%-16s %s\n' "$name" "$(basename "$url")"
    continue
  fi
  if [ ! -d "src/$name/.git" ]; then git clone -q "$url" "src/$name"; fi
  git -C "src/$name" fetch -q --depth 1 origin "$ref" 2>/dev/null || git -C "src/$name" fetch -q origin
  git -C "src/$name" -c advice.detachedHead=false checkout -q "$ref" 2>/dev/null || git -C "src/$name" checkout -q FETCH_HEAD
  git -C "src/$name" submodule update -q --init --recursive --depth 1 2>/dev/null || true
  printf '%-16s %s\n' "$name" "$(git -C "src/$name" describe --tags --always)"
done
