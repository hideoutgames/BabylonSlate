---
component: CableComponent
---

# Cable

A simulated rope or wire that hangs between two points as a tube, with optional collision.

## Add it

Select an actor, then choose **Add Component > Physics > Cable**. You can also place a ready-made actor from **Place Actors > Environment > Cable**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Simulates and draws the cable. Default on. |
| Material | The Material for the tube. |
| Cable Length | Rest length in world units. A length longer than the gap between the ends makes the cable sag. 1 to 1,000,000. Default 400. |
| Segments | Simulation segments, 1 to 64. More segments cost more. Default 16. |
| Cable Width | Tube diameter in world units, 0.1 to 1,000. Default 5. |
| Sides | Sides around the tube, 3 to 12. Default 6. |
| Tile Material | Texture repeats along the cable, 0.01 to 1,000. Default 1. |
| Attach Start | Pins the start to this component. Default on. |
| Attach End | Pins the end to End Position. Default on. |
| Target Actor | The actor the end attaches to. **Self** uses the cable's own frame. |
| Target Component | A component on the target actor to attach to. When the actor has no such component, for example after a script removed it, the end is measured from the actor itself, also with **Self**. |
| End Position | Offset of the end in the target's space. Default 300, 0, 0. |
| Gravity Scale, Cable Force | Gravity multiplier, -100 to 100, and an extra world-space push, in units per second squared. Defaults 1 and 0, 0, 0. |
| Damping | Velocity lost over time, 0 to 1. Default 0.03. |
| Enable Stiffness | Resists bending. Costs more. Default off. |
| Enable Collision | Collides with the scene in Play. Default off. |
| Collision Friction | Grip on surfaces, 0 to 1. Default 0.2. |

These trade accuracy against cost: **Solver Iterations** (1 to 16, default 6), **Substep Time** (1/120 to 1/15 of a second, default 1/60), **Max Substeps** (1 to 8, default 4), **Sleep Threshold** (0 to 100 units per second, default 1; 0 never sleeps) and **Sleep Delay** (0 to 10 seconds, default 0.5).

## Notes

- World scenes only.
- The editor shows a gentle simulation without collision. Collision applies only in Play.
- Collision is one-way. The cable stops on scene colliders, but it does not push them or pull the actors it is attached to.
- When its Target Actor is destroyed, the end stays attached: it jumps to End Position measured from the cable itself. To let it drop instead, call **Set Attach End to** with nothing connected.
- A cable at rest sleeps and costs almost nothing. Moving an end wakes it.

## Use it in scripts

Get the Cable component in a graph, then call:

- **Set Attach End to**: attaches the end to an **Actor**, or to a **Component** of it, and turns **Attach End** on. **End Position** is the offset from there, 0 by default. A Component alone is enough, its actor follows from it. With neither connected, the end lets go and hangs: **Attach End** turns off. To pin it to a place of the cable's own, connect the Cable itself as Component.
- **Get Attached Actor** and **Get Attached Component**: what the end is attached to. Both give None while the end hangs, and when it has no target.

Set Attach End to keeps the end where it is, with a warning, when the actor or component is destroyed, when the component belongs to another actor than **Actor**, or when the actor is on a Scene Layer. A save does not hold what the end is attached to: attach it again after a load, from [Event On Game Loaded](../scripting/class/event-on-game-loaded.md) ([what a save leaves out](../scripting/save-games.md#save-actors)).

The other settings are variables of the component. **Target Actor ID** and **Target Component ID** hold the same target as text.

## Related

- [Geometry](../graphics/geometry.md)
- [Physics](../physics/index.md)
