# Self-hosted table of rectangular lights

What the light block lights with from a Rectangular Area Light (never a CDN). The editor and a game load it when a Scene
holds such a light, or a Class it loads may spawn one (`packages/render/src/area-light-table.ts`).

| File | Role |
| --- | --- |
| `areaLightsLTC.bin` | Two tables of 64 by 64 texels, interleaved, each texel four half floats |

## Provenance

Unmodified from `https://assets.babylonjs.com/core/areaLights/areaLightsLTC.bin` (BabylonJS Assets, CC BY 4.0, `LICENSE.txt`),
65,536 bytes, SHA-256 `44d531d71dc6aa7b0192a1d9f8270c3b0f1e74ea0c95df1bdd587ec37db70891`.
