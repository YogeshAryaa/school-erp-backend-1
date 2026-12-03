#!/usr/bin/env bash
# Type-check using the stub shims (no native deps needed). Real builds use tsconfig.json with @types/react.
cd "$(dirname "$0")/.." && tsc -p tsconfig.check.json
