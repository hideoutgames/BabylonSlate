---
node: transform.getLocation
---

# Get Actor Location

Returns an actor's location as a vector.

## Inputs

| Pin | Type |
| --- | --- |
| Target | Actor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- For an attached actor, the location is relative to its parent. [Get Actor World Location](get-actor-world-location.md) returns where it is in the world.
- An actor of a [streamed Scene](../../scenes/streaming.md) is attached to its Scene Streaming actor unless it has a parent of its own in that Scene, so its location is relative to that actor. [Spawn Actor](spawn-actor.md) and [Spawn Particles at Location](spawn-particles-at-location.md) take their place in the same space there.
- For a Scene Layer actor that sits directly on its layer, this is its place on the layer's canvas, the place Set Actor Location writes, even while its anchors move it for the screen. [Get Canvas Position](get-canvas-position.md) reads where it is on screen, and [Canvas to Drawn Location](canvas-to-drawn-location.md) turns the location into the drawn place that traces and distances use. See [Canvas and anchors](../../scenes/scene-layers.md#canvas-and-anchors).
- For a moving physics body or Movement character, this is where it is drawn this frame, between its last two physics steps. Traces find the body where the last step left it, up to one physics step away. See [Physics steps and frames](../../physics/index.md#physics-steps-and-frames).
- Returns zero, and logs an error, when the reference is empty.
