---
component: SkyboxComponent
---

# Skybox

The sky around the scene: a daylight atmosphere lit by the scene's sun, or a cubemap of six pictures.

## Add it

Select an actor, then choose **Add Component > Rendering > Skybox**. You can also place a ready-made actor from **Place Actors > Environment > Skybox**. A **Basic 3D** project's scene already contains a locked Skybox actor.

## Settings

| Setting | Description |
| --- | --- |
| Sky | **Atmosphere** (the default) computes the sky from the scene's sun light: its height, color and brightness. **Cubemap** shows six pictures. |
| Haze | Atmosphere only. Dust and moisture in the air, 0 to 10. 1 is a clear day; higher values whiten the horizon and widen the glow around the sun. Default 1. |
| Clouds | Atmosphere only. How much of the engine's cloud pictures shows, 0 (a clear sky) to 1. Default 1. |
| Ground Color | Atmosphere only. The color below the horizon. It also tints the light the ground bounces back up. Default a bluish grey, like hazy ground far below. Distance fog covers it in the view. |
| Size | Cubemap only. Edge length of the sky cube, in centimetres, 100 to 1,000,000. Default 100,000 (1 km). |
| Positive X, Positive Y, Positive Z | Cubemap only. The Texture for each positive cube face. Empty shows the engine's sky picture for that face. |
| Negative X, Negative Y, Negative Z | Cubemap only. The Texture for each negative cube face. Empty shows the engine's sky picture for that face. |

## Notes

- World scenes only.
- An **Atmosphere** follows the scene's first **Directional Light** that is on: its direction, color and **Intensity**. Rotate that light to change the time of day. As the sun nears the horizon the sky reddens and so does its light on surfaces, and below the horizon it gives none. Without a directional light the sky looks as it does under the sun of a **Basic 3D** project. A hidden Atmosphere changes neither the sunlight nor the fog.
- A **Cubemap** follows its actor's position, rotation and scale: rotate the actor to turn the sky. An Atmosphere surrounds the camera and ignores its actor's transform.
- It always draws behind the scene, even beyond the camera's Far Clip.
- It cannot be picked in the viewport. Select it in the **Outliner**. The default Skybox is locked, so unlock it first.
- It does not cast shadows. When the scene's **Environment Source** is **Skybox** (as in a new 3D scene), it also provides [environment lighting](../graphics/lighting.md#environment-lighting). **Environment Intensity** scales the light a Cubemap gives, not the pictures themselves, which always show as bright as they are, in a [Mirror](mirror.md) too.
- [Distance fog](../graphics/sky-and-fog.md#distance-fog) with **Match Sky** on takes an Atmosphere's horizon color. Whichever color the fog has, an Atmosphere fades into it at the horizon, so far objects and the sea end without a line. The haze lies over the sky you see, not over the light it gives. A Cubemap receives no fog.
- Scripts can change **Haze**, **Clouds** and **Ground Color** while the game runs. The sky's light is worked out again after a change, so animate them slowly.
- To cut six face Textures from a single image, use [Skybox Creator](../assets/skybox-creator.md).

## Related

- [Sky and fog](../graphics/sky-and-fog.md)
- [Lighting](../graphics/lighting.md#environment-lighting)
- [Texture](../assets/texture.md)
