#!/bin/bash
# bash handoff/gltf-textures/tools/checks.sh   the checks run on every head of this branch, from the repository root.
# Run `pnpm install` first, also after merging main: a patched dependency can change. Do not edit files while it runs.
set -u
for p in assets render exporter shader-graph; do (cd packages/$p && npx tsc --noEmit -p .) || echo "FAILED tsc $p"; done
(cd apps/editor && node scripts/typecheck.mjs) || echo "FAILED tsc editor"
npx eslint $(git diff --name-only --diff-filter=d origin/main...HEAD -- packages apps e2e | grep -E "\.(ts|tsx)$") || echo "FAILED eslint"
node --test scripts/check-public-hygiene.test.mjs scripts/dot-separators.test.mjs scripts/workflow-runner-policy.test.mjs scripts/css-has-policy.test.mjs scripts/verification-policy.test.mjs || echo "FAILED policy"
pnpm test packages/render packages/assets packages/exporter packages/shader-graph || echo "FAILED packages"
pnpm test apps/docs/src apps/editor/src/lib apps/editor/src/context apps/editor/src/services/project-service.feature-test.test.ts apps/editor/src/services/project-model-files.test.ts apps/editor/src/services/export-game apps/editor/src/components/texture-editor.test.tsx apps/editor/src/components/content-browser-workspace.grid.test.tsx apps/player/src apps/player/package-side-effects.test.ts playwright.config.test.ts || echo "FAILED editor, player, docs"
pnpm test:e2e model-flat-normals model-source-files import-progress fbx-import p9-content uv-orientation material world-tangent instancing-parity instance-parameters unlit-parity haptic-lights skybox-creator pooled-lod texture nearest-textures play-texture-handover environment-texture skybox-environment asset-thumbnails scene-modes --trace off || echo "FAILED browser specs"
