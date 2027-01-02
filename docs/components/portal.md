---
component: PortalComponent
---

# Portal

An opening that shows, and leads to, another Portal.

## Add it

Select an actor, then choose **Add Component > Rendering > Portal**. You can also place a ready-made actor from **Place Actors > Environment > Portal**. Place two, then choose each one's **Link to** in the **Inspector**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off hides the Portal: it draws no view and nothing goes through. Default on. |
| Link to | The Portal this one shows and leads to. **None** leads nowhere, and the surface is black. **Self** turns back out of the same opening. Default None. See [Links](#links). |
| Link Back | Shows when **Link to** names a Portal in a [streamed scene](#into-a-streamed-scene): that one leads back here while its own **Link to** is None. Default on. |
| Teleport Enabled | Lets actors through. Off, the Portal still shows its view, like a window. Default on. |
| Width | Width along local X, in centimetres, 1 or more. Default 200. |
| Height | Height along local Y, in centimetres, 1 or more. Default 250. |
| Material | A [Portal Material](#shape-the-opening) that cuts the opening's shape. Default none (the whole rectangle). |
| Max Recursion | How many Portals deep the view through this one is drawn, from 0 to 6. Deeper ones show their last image. Default 2. |
| Max View Distance | How far away the view is still drawn, in centimetres. Farther viewers see its last image. 0 is any distance. Default 0. |
| Resolution Scale | The view's resolution as a fraction of the viewer's, from 0.1 to 1. Below 1 it is softer than what is around it, and cheaper. Default 1. |

## How it works

A Portal is a flat rectangle that you move, turn and scale like any other component. It faces its local -Z, the same side a Plane mesh shows, and from behind it shows nothing. What you see through it is drawn as if you stood in front of the other Portal, with that place's lights, shadows, transparent surfaces and particles, at the same resolution and color as the rest of the picture.

Whatever goes in at the front comes out of the linked Portal's front in the same frame, with its speed, spin and heading turned to match. This works for every actor that moves, whatever moves it: [Movement](movement.md), a [Rigid Body](rigid-body.md), a [Nav Agent](nav-agent.md), a script or a tween. A running tween of its location, rotation or transform goes on from the other Portal, turned to match. Attached actors go with the one they are attached to. The actors of a [streamed scene](../scenes/streaming.md) go through in the same way, whether the Portals are in their scene, in the parent scene or one in each. A [Scene Streaming](scene-streaming.md) actor never goes through, nor does an actor it is attached to.

A [Timeline](../scenes/timeline.md) clip keeps its keyed places: an actor whose **Location** it animates across a Portal comes out of the other one for one frame, then goes on along its keys behind the first. End the track in front of the Portal, or move the actor through with a tween.

## Links

A link leads one way. **Portal 1** can link to **Portal 2** while Portal 2 links to **Portal 3**: walking into Portal 1 brings you out of Portal 2, and turning round there shows Portal 3 and leads to it. For a doorway that works both ways, link each Portal to the other.

A link to a Portal that is disabled or destroyed leads nowhere: the surface is black and nothing goes through, until that Portal is enabled again or a script links another.

### Into a streamed scene

A Portal can lead into a [streamed scene](../scenes/streaming.md#through-portals) that loads by itself:

1. Place a Portal in the scene to stream, and save it.
2. In the parent scene, turn on **Auto Load** on the Scene Streaming actor that streams it.
3. In the parent scene's Portal, open **Link to** and pick the other Portal. It's listed after the Scene Streaming actor's name, such as **Cave Stream: Door**.

The link stays as the scene unloads and loads. The streamed scene can't name a Portal of the scene around it, so **Link Back** makes its Portal lead back; turn it off for a one-way door. Instead you can link with a Portal that stands in the parent scene inside the Scene Streaming actor's box, or link by script.

The scene loads while this Portal is in view, within its **Max View Distance** and covering at least about a ten-thousandth of the picture, or the player is near it. Until it has loaded, the Portal is closed: it shows its last image, a little softer, or black before the first one, and nothing goes through. The game never waits for it.

### Self

With **Self**, a Portal shows its own surroundings turned half round, and whoever walks in walks back out of it. It is no mirror: left and right are not swapped.

### Sizes

Actor and component scale change only the opening. What goes through always keeps its own size, and so does what you see. When the two openings differ, the middles of their bottom edges line up, so the floors meet and nobody steps up or down. Whoever goes in beyond the smaller one's edge comes out beside it.

For a level walk through, place both Portals at the same height above their floors.

## Cameras

A camera follows its actor through without a cut. With a third-person camera on a [Spring Arm](spring-arm.md), the actor goes through first; the camera goes on looking at it through the Portal until it follows. **Camera Probe** and lag work across the opening too.

This works for a camera on the actor itself, or on an actor attached to it. A camera on an actor of its own is an actor that moves like any other: it goes through only when it reaches the Portal itself.

- While something stands in an opening, each side shows the part that is there.
- A character with Movement that comes out tilted, such as out of a floor, turns upright within about half a second.

A script that keeps a heading of its own, such as a camera's yaw, adds the **Yaw Change** of [Event On Portal Traveled](../scripting/class/event-on-portal-traveled.md) to it. Movement's **Input Yaw** and input turn by themselves.

## Shape the opening

Give the Portal a Material whose [Domain](../graphics/materials.md#domains-and-settings) is **Portal**. Its [Portal Output](../scripting/material/portal-output.md) has three inputs: **Mask** cuts the shape, **Emissive** adds light, such as a glowing rim, and **Offset** bends the view. [**UV**](../scripting/material/uv.md) runs from 0 to 1 across the opening, [**World Position**](../scripting/material/world-position.md) is the place on the opening itself, and [**Fresnel**](../scripting/material/fresnel.md) grows as it is seen from the side.

- **Masked** cuts sharply at **Alpha Cutoff**, with smooth edges where [anti-aliasing](../graphics/post-processing.md) is on. **Translucent** fades the view by the mask instead.
- The mask changes only the look: actors still go through the whole rectangle.

## Script it

Call these functions on the Portal component:

| Function | What it does |
| --- | --- |
| **Enable Portal**, **Disable Portal** | Set **Enabled**. |
| **Enable Teleport**, **Disable Teleport** | Set **Teleport Enabled**. |
| **Link Portal** | Sets the Target's **Link to**. Leave its own **Link to** input unconnected to unlink the Target, or connect the Target itself to make it turn back. **Success** is false, and nothing changes, when that Portal no longer exists. |

Every setting but **Link Back** is also a variable you can get and set. Changes show in the next frame. A script that sets a number outside the range in [Settings](#settings) sets the nearest one in it, so a **Width** of 0 sets 1: to close a Portal, call **Disable Portal**. A value that is not a finite number keeps the current one.

[Event On Actor Traveled](../scripting/class/event-on-actor-traveled.md) runs on a Portal's actor when something goes into it, and [Event On Portal Traveled](../scripting/class/event-on-portal-traveled.md) on the actor that went. [Teleport](../scripting/class/teleport.md) is no way through, nor is a node with its **Teleport** checkbox on, such as [Set Actor Location](../scripting/class/set-actor-location.md): an actor moved past a Portal that way stays on this side. Neither is where a script puts an actor in the frame that spawns it.

## Walls and floors

A character walks into a Portal on a solid wall, so you need no hole behind it, and the **Camera Probe** of its [Spring Arm](spring-arm.md) takes no notice of that wall either. Other physics bodies do: a crate stops at the wall unless there is an opening in its collision.

## Cost

- Each view costs about one more render of what the opening shows. Nothing is drawn for a Portal that the camera can't see: one that is out of view, seen from behind, too far, only a few pixels large, or hidden behind [occluders](../graphics/index.md#occlusion-culling).
- A viewer draws at most eight views a frame, the largest first. The others show their last image.
- A scene with a Portal in it prepares its view while it loads, so linking or enabling one later shows at once. In a scene that gets its first Portal from **Spawn Actor**, that Portal is black until its view is ready.
- [Render Target Captures](render-target-capture.md) draw views of their own, and only for the Portals they see.
- **Portals** in the [Rendering stats](../debugging/index.md#rendering) counts the views drawn, and why the others were not.

## Notes

- World scenes only, with perspective cameras.
- Light and sound don't go through a Portal. The sun shines the same way everywhere, so an actor that comes out facing another way is lit on another side.
- An actor collides only on the side its middle is on.
- Ragdolls don't go through while they simulate, nor do line traces and cursor projection.
- Seen from the side or from behind, an actor halfway through a free-standing Portal sticks out of its back. Hang the Portal on a wall or give it a frame.
- Outlines, mirrors and planar water reflections don't show what lies through a Portal: outlines are left out, and reflections show its last image.
- **Link to** offers the Portals of the same scene and of the [scenes it streams](#into-a-streamed-scene), not those of scenes streamed inside these. In the editor a Portal into a streamed scene is black.
- A [save](../scripting/save-games.md) doesn't hold a link that a script set: set it again when the game has loaded.
- With a Self link and a third-person camera, the actor walks back toward its own camera, and past it.

## Related

- [Mirror](mirror.md)
- [Render targets](../graphics/render-targets.md)
