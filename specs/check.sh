#!/usr/bin/env bash
# Model-checks the bell engine with TLC, one run per .cfg in this folder. Each .cfg says on its
# "EXPECT:" line how its run must end: "pass", or "fails <Rule>". Exits non-zero when any run ends
# in another way.
# Usage: specs/check.sh [config name or glob ...], such as: specs/check.sh 'hole-*'
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# The newest stable release. The file behind the v1.8.0 tag is rebuilt often, so no checksum fits it.
jar_version="1.7.4"
jar_sha="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
jar="${GENTA_TLA_JAR:-$HOME/.cache/genta-tla/tla2tools-$jar_version.jar}"

if ! java -version > /dev/null 2>&1; then
  echo "This check needs Java 11 or later, such as: brew install openjdk" >&2
  exit 1
fi

verify() {
  local actual
  actual="$(shasum -a 256 "$1" | cut -d' ' -f1)"
  if [[ "$actual" != "$jar_sha" ]]; then
    echo "tla2tools checksum mismatch for $1: $actual" >&2
    return 1
  fi
}

if [[ ! -f "$jar" ]]; then
  mkdir -p "$(dirname "$jar")"
  echo "Downloading tla2tools $jar_version"
  curl -fsSL -o "$jar.part" "https://github.com/tlaplus/tlaplus/releases/download/v$jar_version/tla2tools.jar"
  verify "$jar.part" || { rm -f "$jar.part"; exit 1; }
  mv "$jar.part" "$jar"
fi
verify "$jar"

# TLC writes trace and state files next to the spec, so it runs on a scratch copy.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$here"/BellEngine.tla "$work/"

[[ $# -gt 0 ]] || set -- '*'
names=()
for pattern in "$@"; do
  # The pattern is left unquoted so a glob expands.
  for cfg in "$here"/$pattern.cfg; do
    if [[ ! -f "$cfg" ]]; then
      echo "No config matches $pattern" >&2
      exit 1
    fi
    names+=("$(basename "$cfg" .cfg)")
  done
done

failures=0
total_start=$SECONDS
for name in "${names[@]}"; do
  cfg="$here/$name.cfg"
  expect="$(sed -n 's/^\\\* EXPECT: //p' "$cfg")"
  out="$work/$name.out"
  start=$SECONDS
  (cd "$work" && java -Xmx1g -XX:+UseParallelGC -cp "$jar" tlc2.TLC \
    -workers 2 -metadir "$work/meta-$name" -config "$cfg" BellEngine.tla) > "$out" 2>&1 || true
  took=$((SECONDS - start))
  rm -rf "$work/meta-$name"
  states="$(grep -Eo '[0-9]+ distinct states found' "$out" | tail -1 | cut -d' ' -f1 || true)"

  if grep -q '^Model checking completed. No error has been found.' "$out"; then
    got="pass"
  elif grep -Eq '^Error: Invariant [A-Za-z]+ is violated' "$out"; then
    got="fails $(sed -nE 's/^Error: Invariant ([A-Za-z]+) is violated.*/\1/p' "$out" | head -1)"
  else
    got="error"
  fi

  if [[ -n "$expect" && "$got" == "$expect" ]]; then
    printf 'ok    %-31s %-31s %8s states %3ss\n' "$name" "$got" "${states:-?}" "$took"
  else
    printf 'FAIL  %-31s expected "%s", got "%s"\n' "$name" "$expect" "$got"
    tail -150 "$out"
    failures=$((failures + 1))
  fi
done

echo "$((${#names[@]} - failures))/${#names[@]} as expected in $((SECONDS - total_start))s"
[[ $failures -eq 0 ]]
