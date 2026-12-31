---
asset: RenderTarget
---

# Render Target

The image a scene capture renders into: what it records and how many pixels it has.

## Create

In the **Content Browser**, choose **New Asset > Rendering > Render Target**. Then pick it in the **Render Target** field of a [Render Target Capture](../components/render-target-capture.md) component. To show the result on a mesh, add a [Render Target Texture](render-target-texture.md) for it.

## Editor

Double-tap the asset to open it. **Preview** shows the image's proportions with its size and what it records; **Inspector** holds the settings below.

## Settings

| Setting | Description |
| --- | --- |
| Render Mode | **Scene Color** (default) captures the lit scene. **Depth Pass** stores depth along the capture's view, evenly from its **Near Clip** (0) to its **Far Clip** (1): lower Far Clip for more contrast. **World Normal** stores surface directions, each axis from -1 to 1 as a color from 0 to 1. |
| Width, Height | Size in pixels, from 1 to 4096. Default 512 by 512. |

Depth Pass and World Normal skip scene lighting and post-processing.

## Notes

- Large or many Render Targets use GPU memory. Keep sizes as small as the effect allows.

## Related

- [Render Targets](../graphics/render-targets.md)
- [Render Target Capture](../components/render-target-capture.md)
- [Render Target Texture](render-target-texture.md)
