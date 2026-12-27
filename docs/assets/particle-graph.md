---
asset: ParticleGraph
---

# Particle Graph

A particle emitter built as a node graph, for custom per-particle behaviour. It always runs on the CPU.

## Create

In the **Content Browser**, choose **New Asset > Visual Effects > Particle Graph**. Like a [Basic Particle Emitter](particle-emitter.md), its look comes from a [Material](material.md) with the **Particle** domain.

## Editor

Double-tap the asset to open it. The window has **Graph**, **Preview**, **Inspector** and **Compiler Results**.

- In **Graph**, wire a chain that starts at [Create Particle](../scripting/particle/create-particle.md), passes through shape and update nodes, and ends at [Emitter Output](../scripting/particle/emitter-output.md). See the [particle node reference](../scripting/particle/index.md).
- **Format** in the graph toolbar lays out what feeds **Emitter Output** from the left, the Particle wires level from Create Particle to the output ([Format](../scripting/index.md#format)).
- Double-click a wire, or double-tap it, to add a [Reroute](../scripting/particle/reroute.md) knot there, then drag the knot to tidy the wire. A knot carries one type at a time: the type of what is wired to it. Knots are removed when the graph builds, so they cost nothing while the emitter runs.
- **Preview** plays the emitter, with **Restart**, **Loop Preview** and **Play** or **Pause** at the top. **Loop Preview** (on by default) replays a **Once** run about half a second after it ends, and applies to every particle preview. While the graph has errors it shows **Graph Has Errors** and keeps the last valid result.
- **Compiler Results** lists errors to fix, once you [compile](../scripting/index.md#compile-and-play) the graph. **Compile** waits up to 3 seconds for the **Preview** to finish building, and says so when it takes longer. A save does not wait: it shows a problem of the build only when the **Preview** has already built your latest edits. Tap one to jump to its node, or double-tap it to also bring **Graph** forward. Right-click or hold one to copy it.
- Select **Emitter Output**, or nothing, to edit the emitter settings in the **Inspector**.
- Select several nodes to edit what they all have, such as **A** and **B** for a **Condition** and a **Multiply**. A field whose values differ shows **Mixed Values**. An edit changes every selected node, and typing a sum such as `Mixed Values+4` changes each from its own value ([multi-selection](../start/editor-tour.md#scene-panels)).

## Settings

| Setting | Description |
| --- | --- |
| Material | The particle Material that draws the particles. |
| Capacity | The most particles alive at once, from 16 to 4096. Above 512 costs more on iPad. |
| Loop | **Infinite** or **Once**. |
| Duration | One loop for Infinite, or how long a Once emitter spawns, in seconds. |
| Pre Warm | Infinite only. Starts the emitter as if it had already run for this many seconds. |
| Blend Mode | How particles blend with the scene. |
| Billboard | How particles face the camera. |

**Emit Rate** is set on the Emitter Output node.

## Parameters

A parameter is a value gameplay can set while the emitter runs. Each parameter has one [Parameter](../scripting/particle/parameter.md) node, titled with the parameter's name.

- **Add Node** lists **Float Parameter**, **Vector2 Parameter**, **Vector3 Parameter** and **Color Parameter** under **Parameter**. Each adds a node with a new parameter of that type.
- Right-click a [Float](../scripting/particle/float.md), [Vector2](../scripting/particle/vector2.md), [Vector3](../scripting/particle/vector3.md) or [Color](../scripting/particle/color.md) node, or long-press it, and choose **Convert to Parameter**. The node becomes a Parameter node of a new parameter whose default is the constant's value. Its wires stay.
- On a Parameter node, **Convert to Constant** does the reverse: the node becomes a constant holding the parameter's default.

To rename a parameter on the graph, double-click or double-tap its Parameter node's title, or right-click or long-press the node and choose **Rename**. Type the name and press Enter; Escape keeps the old name. Undo reverts the rename in one step.

Select a Parameter node to edit its parameter in the **Inspector**. With several Parameter nodes selected, the **Inspector** shows their **Type** and **Default**, but not **Name**, which each parameter keeps.

| Setting | Description |
| --- | --- |
| Name | The name gameplay sets it by, up to 64 characters. Names are unique in the graph: a name that is already taken gets **_1**, **_2** and so on. |
| Type | **Float**, **Vector2**, **Vector3** or **Color**. Changing it resizes the default. |
| Default | The value used when nothing sets it. |

- Copying, duplicating or pasting a Parameter node makes a new parameter with the same type and default, named like the original with **_1**, **_2** and so on when the name is taken.
- Deleting or converting the node removes its parameter. Undo brings it back.

## Related

- [Particles](../graphics/particles.md)
- [Particle System](particle-system.md)
