# Collision

Control which colliders touch, react to hits and overlaps in scripts, and query the world with traces.

## Collision layers

Layers decide which colliders interact. Set them up in **Project Settings > Physics > Collision Layers**: **Add Layer** creates a named layer, up to 32. Every project starts with **Default**. To rename a layer, edit its name, then press <kbd>Enter</kbd> or leave the field. A blank name, or one another layer has, leaves the old name in place.

Each Collider, collidable Mesh, Dynamic Runtime Mesh and Ragdoll has these settings:

| Setting | Description |
| --- | --- |
| Collision Preset | A preset from Project Settings, or **Custom**. **Default** unless set. |
| Layer | The one layer this collider belongs to. Read only unless Custom. |
| Collision Responses | For every layer: **Ignore**, **Overlap** or **Block**. The column headers set every layer at once. Read only unless Custom. |

Two colliders use the weaker of their responses to each other's Layer:

| Responses | Result |
| --- | --- |
| Both Block | They block each other and raise hits. |
| Overlap and Overlap, or Overlap and Block | They pass through each other and raise overlap events, as a trigger does. |
| Either Ignore | They pass through each other and raise no events. |

A collider with **Is Trigger** on never blocks: a Block response counts as Overlap.

### Collision Presets

**Project Settings > Physics > Collision Presets** lists named presets with their Layer. Select one to edit its **Name**, **Layer** and **Collision Responses**. **Add Preset** creates one; every project keeps at least one, **Default** (Default layer, blocks everything).

A collider on a preset uses the preset's Layer and responses, so editing the preset changes every collider that uses it. Switching a collider to **Custom** starts from the preset's values. If a preset is deleted, its colliders keep the values it had when each was set to it, without later edits to the preset.

Layers are stored by position: removing or reordering a layer in the list changes which layer a preset's responses refer to, as it does for every collider's Layer.

A script that sets a component's **Layer**, **Mask** (blocked layers) or **Overlap Mask** (overlapped layers) switches it to Custom. A layer in both masks is blocked. Reading them gives what the component uses, so those of its preset while it is on one.

In scripts each layer is a number: 1 for the first in the list, 2 for the second, 4 for the third, 8 for the fourth, and so on, twice the one before. **Layer** is one of them. **Mask** and **Overlap Mask** are the sum of theirs: 5 is the first and the third layer, 0 is none and -1 is every layer. The [bitwise nodes](../scripting/class/bitwise-and.md) test and change them.

## Hits and overlaps

| Pair | Result |
| --- | --- |
| Two solid colliders | They block each other. [Event On Hit](../scripting/class/event-on-hit.md) runs on both actors for every physics step they touch, so a frame that runs several steps can run it several times, and a frame that runs none does not run it. |
| At least one collider with **Is Trigger** on | They pass through. [Event On Begin Overlap](../scripting/class/event-on-begin-overlap.md) runs when they start overlapping and [Event On End Overlap](../scripting/class/event-on-end-overlap.md) when they separate. No hit is reported. |

To handle these events, add **Event On Hit**, **Event On Begin Overlap** or **Event On End Overlap** to the actor's Class graph. On Hit gives you the other actor, the contact location and the normal.

A Kinematic body that a script moves into a Static or another Kinematic body runs On Hit on both actors too, for every step they touch, though neither stops the other.

An actor whose [Movement](../components/movement.md) moves its own capsule (no Rigid Body, or a Kinematic one) runs no On Hit when it walks into a wall or stands on the floor: Movement stops the capsule just short of every surface, so they never touch. To react when such a character reaches something, give that thing a trigger Collider slightly larger than its solid shape and use **Event On Begin Overlap**.

Each Actor class has **Generate Hit Events** and **Generate Overlap Events** under **Actor Defaults**, shown when you select the Prefab Root in the Class editor. Both are on by default. Turn one off when the actor never needs that event.

::: tip
Use a trigger for pickups, checkpoints and damage zones. Pair the trigger Collider with a Rigid Body set to Static so it stays in place. A Collider with no Rigid Body is not simulated, so it never raises an overlap. A Collider beside a collidable Mesh or a Blocking Volume does not need one.
:::

An overlap that already exists when Play starts also runs **Event On Begin Overlap**.

Each Collider has its own events. An actor with a wide and a narrow trigger runs On Begin Overlap on each as another actor enters it, and a trigger runs it once for an actor with several Colliders: as the first of them enters. On End Overlap runs when the last has left. On Hit runs on each Collider that touches, once for each physics step and other actor. It goes on for a body at rest, so many actors that lie still on several Colliders each cost time in every step: turn off **Generate Hit Events** where nothing uses them. Two actors whose Classes have none of these events raise nothing, whatever the setting.

## Traces and queries

Query nodes look into the physics world and return a result straight away, on the same execution pin.

| Node | What it does |
| --- | --- |
| [Line Trace](../scripting/class/line-trace.md) | Casts a ray between two points and reports the first hit. |
| [Sphere Shape Sweep](../scripting/class/sphere-shape-sweep.md) | Moves a sphere between two points and reports the first hit. |
| [Sphere Overlap Actors](../scripting/class/sphere-overlap-actors.md) | Lists the actors whose colliders overlap a sphere. |
| [Box Trace](../scripting/class/box-trace.md), [Capsule Trace](../scripting/class/capsule-trace.md) | Move a turned box or capsule between two points and report the first hit. |
| [Multi Line Trace](../scripting/class/multi-line-trace.md), [Multi Sphere Trace](../scripting/class/multi-sphere-trace.md) | Report every actor along the way, nearest first. |
| [Box Overlap Actors](../scripting/class/box-overlap-actors.md), [Capsule Overlap Actors](../scripting/class/capsule-overlap-actors.md) | List the actors whose colliders overlap a turned box or capsule. |
| [Project Cursor to Scene](../scripting/class/project-cursor-to-scene.md) | Casts a ray from the camera through the cursor or touch point. |

A hit returns **Hit**, **Location**, **Normal**, **Distance** and the **Actor**. A miss returns false, zeros and an empty Actor. Every trace and sweep (**Line Trace**, **Sphere Shape Sweep**, the Box, Capsule and Multi traces) takes **Actors to Ignore**, the actors it passes through, and **Ignore Self**, on by default, so a trace that starts inside the calling actor's own collider does not hit that actor. In a component's graph, Self is the component's actor.

[Set Actor Enable Collision](../scripting/class/set-actor-enable-collision.md) turns all of an actor's collision off: it then blocks and overlaps nothing, and every query passes through it.

## Collision channels

Every query has a **Channel** that limits what it can find. Channels are fixed categories, not project settings.

| Channel | Finds |
| --- | --- |
| All | Everything, including triggers. The default. |
| Static | Static bodies, including Mesh collision and Blocking Volumes. |
| Dynamic | Dynamic and kinematic bodies, including active ragdolls. |
| Character | Actors with a Movement component. |
| Solid | Everything except triggers. |
| Triggers | Only triggers. |

## Notes

- **Line Trace** draws its ray for one frame while **Draw Debug** is on (off by default). Release exports never draw it.
- A trace or sweep that starts inside a collider hits it at its start, at distance 0; a Line Trace's Normal then points back along the trace. **Ignore Self** keeps the calling actor's own colliders out of this.
- Traces and overlaps find a collider whatever it blocks: one set to Overlap or Ignore for every layer is still found, unless the query's Channel leaves it out.
- From [Event Begin Play](../scripting/class/event-begin-play.md) on, queries find every collider placed in the scene, and the actor's own body already exists, also for an actor spawned while the game runs.
- A query sees bodies as they were after the last physics step, plus any moves your scripts made since. A moving body is drawn, and read by [Get Actor Location](../scripting/class/get-actor-location.md), between its last two steps, so a trace can find it up to one physics step from the location Get Actor Location reports.
- Scripts in a Scene Layer query that layer's own physics world. In a layer without **Enable Physics**, every query misses.

## Related

- [Physics](index.md)
- [Collider](../components/collider.md)
- [Rigid Body](../components/rigid-body.md)
- [Blocking Volume](../components/blocking-volume.md)
