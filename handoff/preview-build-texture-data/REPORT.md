# A Preview Build packs a package's Texture data

Branch `agent/preview-build-texture-data-s9e6`, cut from `ebeba7f663`. The change is `f99feac78c`; only this file came after it. It is `6a04a19a56` taken onto main, with the option below removed.

**A Preview Build now packs compressed Textures wherever an export does.** Before, it always packed plain pixels.

## Why it is acceptable

Measured before the decision, on a tablet of the Apple A16 class, three cold starts of a Preview Build each. These numbers were given to me; nothing was timed here.

| | Package's data | Plain pixels |
| --- | --- | --- |
| Cold start | 5.5 s | 5.4 s |

The ranges overlap. All eight compressed Textures were decoded and uploaded about 2 s before the Scene was shown. The pack was 0.7 MB larger.

## `transcoderAvailable`

- **Removed** from the export call (`ExportGameArtifactOptions` and the document context's `exportGameArtifact`): the Preview Build was its only caller.
- **Kept** one level down, in the loader (`loadExportDocuments`) and `selectTextureChunk`. The export sets it from the player's files (`playerFilesHaveKtx2Transcoder`), so a player build without the transcoder's files still gets pixels, in a Preview Build and an export alike.

## Taking it onto main

One conflict, in `exporter.md`, where lines around the sentence had changed.

## Pages

- `exporter.md`: the sentence that a Preview Build never packs KTX2, for a cold start like Play's, now says what it packs, with the start times above.
- `shader-graph.md`: the same claim corrected.
- `docs/publishing/preview-build.md`: no longer says that Texture memory, loading times and distant patterns can differ from the exported game for this reason.

No other page describes the Texture data of a Preview Build.

## Test

`use-preview-build.test.tsx`, "packs the same data of a Texture as a package does" (45 ms): a project with one Texture that has pixels and compressed data goes through the Preview Build's own request and through a web export, and both packs hold the compressed bytes. With pixels chosen for a Preview Build again it fails.

## Checks

- Unit tests: 466 passed in 31 files: every export and Preview Build test, the exporter package, the Texture loader and compression, and the three always-run files.
- Browser: `p14-preview-build`, `preview-build-preparation`, `p14-export`, `texture-ktx2-orientation` and `nearest-textures`: 13 passed, in Chromium 159, older than the version the repository pins.
- Type check of the editor's four programs and ESLint on the changed files pass. Tooling tests: 283 passed. Hygiene: no violations.

The work was done directly, without sub-agents.
