---
node: output.postProcess
---

# Post-Process Output

Sets the color of each pixel in a post-process pass.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Color | Vector4 | (0, 0, 0, 1) |

## Notes

- Add the material as a pass under **Post-Process Passes** in the scene's **Inspector** to run it.
- Unconnected, it writes opaque black. Connect [**Scene Color**](scene-color.md) to keep the original image.
- In a Scene's pass the alpha of **Color** changes nothing on screen: the picture of a Scene is always opaque.
- Only in Post-Process materials.
