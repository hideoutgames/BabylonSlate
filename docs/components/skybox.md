---
component: SkyboxComponent
---

# Skybox

A cubemap sky that surrounds the scene.

## Add it

Select an actor, then choose **Add Component > Rendering > Skybox**. You can also place a ready-made actor from **Place Actors > Environment > Skybox**. A **Basic 3D** project's scene already contains a locked Skybox actor that shows the engine's default sky.

## Settings

| Setting | Description |
| --- | --- |
| Size | Edge length of the sky cube, in centimetres, 100 to 1,000,000. Default 100,000 (1 km). |
| Positive X, Positive Y, Positive Z | The Texture for each positive cube face. Empty shows the default sky's face. |
| Negative X, Negative Y, Negative Z | The Texture for each negative cube face. Empty shows the default sky's face. |

## Notes

- World scenes only.
- The Skybox follows its actor's position, rotation and scale. Rotate the actor to turn the sky.
- It always draws behind the scene, even beyond the camera's Far Clip.
- It cannot be picked in the viewport. Select it in the **Outliner**. The default Skybox is locked, so unlock it first.
- It does not cast shadows or receive fog. When the scene's **Environment Source** is **Skybox** (as in a **Basic 3D** project's scene), it also provides [environment lighting](../graphics/lighting.md#environment-lighting).
- To cut six face Textures from a single image, use [Skybox Creator](../assets/skybox-creator.md).

## Related

- [Sky and fog](../graphics/sky-and-fog.md)
- [Lighting](../graphics/lighting.md#environment-lighting)
- [Texture](../assets/texture.md)
