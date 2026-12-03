#!/usr/bin/env bash
#
# Build the Soroban contracts and refuse to go on if any of them is too big to deploy.
#
# The 64KB limit is a hard ledger rule, not a guideline, and a contract that clears it today can
# stop clearing it after one added branch. Checking here means that shows up as a failed build
# rather than as a failed upload after a fee has been paid.
#
# Usage: script/stellar/build.sh
source "$(dirname "$0")/lib.sh"
require_tools

# The ledger's own ceiling on a contract's wasm.
LIMIT=$((64 * 1024))
# Anything past this gets a warning. Two thirds of the ceiling is where a contract stops having
# room for the next feature, which is worth knowing before the build that fails.
WARN=$((LIMIT * 2 / 3))

output_dir=$(mktemp -d)
trap 'rm -rf -- "$output_dir"' EXIT
target_dir=$(
  cd "$SOROBAN_DIR"
  cargo metadata --no-deps --locked --format-version 1 \
    | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).target_directory'
)
wasm_dir="$target_dir/wasm32v1-none/release"
note "building"
(cd "$SOROBAN_DIR" && stellar contract build --locked --out-dir "$output_dir")

note "sizes"
problems=0
for contract in router adapter_cctp adapter_axelar adapter_allbridge; do
  name="hyperion_${contract}.wasm"
  [ -s "$output_dir/$name" ] || die "missing or empty build artifact: $name"
done
for wasm in "$output_dir"/hyperion_*.wasm; do
  size=$(stat -c%s "$wasm")
  name=$(basename "$wasm")
  remaining=$((LIMIT - size))
  if [ "$size" -gt "$LIMIT" ]; then
    printf '   \033[31m%-40s %6d bytes (%d over the %d-byte limit)\033[0m\n' "$name" "$size" "$((-remaining))" "$LIMIT"
    problems=$((problems + 1))
  elif [ "$size" -gt "$WARN" ]; then
    printf '   \033[33m%-40s %6d bytes (%d bytes remaining)\033[0m\n' "$name" "$size" "$remaining"
  else
    printf '   %-40s %6d bytes (%d bytes remaining)\n' "$name" "$size" "$remaining"
  fi
done
mkdir -p "$wasm_dir"
cp -- "$output_dir"/hyperion_*.wasm "$wasm_dir/"

[ "$problems" -eq 0 ] || die "$problems contract(s) exceed the 64KB ledger limit"
printf '\n\033[32mAll contracts fit.\033[0m\n'
