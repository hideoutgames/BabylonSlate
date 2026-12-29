#!/bin/bash
# build.sh <lab.ts or fx.ts> <game.json of a packaged Feature Test> <files.json out> ; TREE is the checkout.
D=$(cd "$(dirname "$0")" && pwd); TREE=${TREE:-$(cd "$D/../../.." && pwd)}; O=$(mktemp -d)/lab.mjs; cd "$TREE/apps/editor"
"$(ls -d "$TREE"/node_modules/.pnpm/esbuild@0.28*/node_modules/esbuild | head -1)/bin/esbuild" --bundle --platform=node --format=esm --loader=ts --outfile="$O" --loader:.wasm=file --log-level=error --banner:js='import {createRequire as __c} from "node:module";const require=__c(import.meta.url);' < "$D/$1" && node "$O" "$2" "$3"
