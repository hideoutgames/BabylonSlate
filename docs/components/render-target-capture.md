---
component: RenderTargetCaptureComponent
---

# Render Target Capture

A lens that renders the scene into a Render Target, for monitors, mirrors and minimaps.

## Add it

Select an actor, then choose **Add Component > Camera > Render Target Capture**. You can also place a ready-made actor from **Place Actors > Environment > Render Target Capture**.

## Settings

| Setting | Description |
| --- | --- |
| Render Target | The [Render Target](../assets/render-target.md) to fill. |
| Quality | **Fast** draws a lightweight pass, without Decals, water refraction or screen effects. **High Quality** renders like a camera at the capture, including its own sun shadows, water refraction, ambient occlusion and outlines, and leaves tone mapping, bloom and the other screen effects to the camera that shows the image, so a monitor matches the scene around it. **Full Quality** also applies the screen effects and post-processing, as a camera's own image does. Both cost about a second camera. Scene Color targets only. Default Fast. |
| Enabled | Turns capturing on or off. Default on. |
| Capture Every Frame | Captures each frame in which something shows the image. Turn off to capture only when a script asks. Default on. |
| Update Rate | How often Capture Every Frame captures in Play: **Every Frame**, **Every 2nd Frame** or **Every 4th Frame**. See [Update rate](#update-rate). Default Every Frame. |
| Capture Only Actors | Captures only the actors in **Capture Actors**. Default off. |
| Capture Actors | The actors to capture. Shown when Capture Only Actors is on. An empty list captures nothing. On a component in a Class, pick the actors from the **Source Scene** shown above the list: it follows the open Scene until you pick one. |
| Field of View | Lens angle in degrees, 1 to 179. Default 60. |
| Near Clip | Nothing closer is captured, in centimetres, 0.1 or more. Default 10. |
| Far Clip | Nothing farther is captured, in centimetres, 0.2 or more. Default 100,000 (1 km). |

## Update rate

**Update Rate** lets a capture with **Capture Every Frame** on draw less often, for a monitor or minimap that doesn't need every frame.

- On the frames it skips, the capture keeps its last image and costs nothing.
- Captures and [Mirrors](mirror.md#update-rate) on the same rate take turns: two of them at Every 2nd Frame draw on different frames.
- A capture still draws at once, whatever its rate, for its first image, when its Render Target or Quality changes, and when a script changes one of its settings. Moving the capture doesn't make it draw early.
- A capture whose turn comes while nothing shows its image draws in the frame the image comes into view.
- The rate applies in Play and in exported games. The editor viewport captures every frame, so edits show at once.
- To capture only when a script asks, turn **Capture Every Frame** off instead.

## Notes

- World scenes only.
- One Render Target Capture per actor: only the first captures. For another view, put the second on a child actor. Compiler Results warns about a second one.
- The capture looks along its actor's forward (+Z) axis. It never becomes the player's camera.
- A Render Target Texture asset lets a Material show the captured image.
- For a flat mirror that reflects from the player's own view, use a [Mirror](mirror.md) instead.
- Capturing every frame draws the scene a second time each frame. A capture skips the frames in which nothing shows its image: no mesh that uses its Render Target Texture is in the camera view, in a reflection or in another shown capture. It keeps its last image meanwhile and draws again in the frame the image comes into view. For images that rarely change, turn Capture Every Frame off and call [Capture Render Target](../scripting/class/capture-render-target.md).
- A device can take the graphics away from the app and give them back, as an iPad does under memory pressure. Every image is then captured again and shows the scene as it is at that moment. In a paused game, that happens when it resumes.
- High and Full Quality also draw their own sun shadow maps, water and effects for the capture and keep their own GPU images: keep their Render Target at 512 × 512 or smaller. See [Render targets](../graphics/render-targets.md#quality) for what each quality draws and which to choose.

## Related

- [Render targets](../graphics/render-targets.md)
- [Render Target Texture](../assets/render-target-texture.md)
- [Camera](camera.md)
