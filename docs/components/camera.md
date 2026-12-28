---
component: CameraComponent
---

# Camera

The view the player sees in Play: a perspective or orthographic camera attached to an actor.

## Add it

Select an actor, then choose **Add Component > Camera > Camera**. You can also place a ready-made actor from **Place Actors > Basic > Camera**.

## Settings

| Setting | Description |
| --- | --- |
| Projection Mode | **Perspective** or **Orthographic**. Cameras added in 2D scenes start orthographic. |
| Field of View | Perspective only. Vertical angle in degrees, 1 to 179. Default 60. |
| Orthographic Size | Orthographic only. Half the view height in world units, 10 to 5000 (10 cm to 50 m). Default 500. With Pixel-Perfect Mode and Nearest Texture Filtering, Play rounds it to the nearest whole pixel scale and the row shows the result ([pixel-matched cameras](../graphics/cameras.md#pixel-matched-cameras)). |
| Near Clip | Nothing closer is drawn, in centimetres, 0.1 or more. Default 10. Must be less than Far Clip. Hidden for an orthographic camera in a 2D scene. |
| Far Clip | Nothing farther is drawn, in centimetres, 1 or more. Default 100,000 (1 km). Must be greater than Near Clip. Hidden for an orthographic camera in a 2D scene. |
| Attempt Possess View Target | Uses this camera when Play starts if the scene has no Default Camera. Default off. |

## Notes

- World scenes only.
- A camera looks along its actor's forward (+Z) axis.
- An orthographic camera in a 2D scene draws every actor in its view, whatever its [Z-Order](../2d/index.md#draw-order) and wherever the camera sits, so it has no Near Clip or Far Clip. A perspective camera, and any camera in a 3D scene, uses its clip planes.
- Choose the scene's **Default Camera** actor in **Scene Settings**, with nothing selected in the **Inspector**. Play looks through the actor's first Camera component.
- Without a possessed camera, Play looks through the scene's [Layer Camera](../graphics/cameras.md#layer-camera).
- To follow an actor, put the camera on a [Spring Arm](spring-arm.md).
- In scripts, [Possess Camera](../scripting/class/possess-camera.md) switches the active camera, and [Get Scene Camera Manager](../scripting/class/get-scene-camera-manager.md) reports the camera in view. [Set Field of View](../scripting/class/set-field-of-view.md) and [Set Orthographic Size](../scripting/class/set-orthographic-size.md) change the zoom.

## Related

- [Cameras](../graphics/cameras.md)
- [Render Target Capture](render-target-capture.md)
- [2D](../2d/index.md)
