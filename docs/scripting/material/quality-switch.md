---
node: logic.qualitySwitch
---

# Quality Switch

Gives another input at each quality level, so that one material can be cheap on a phone and detailed on a desktop.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Default | Any | 0 |
| Low | Any | |
| Medium | Any | |
| High | Any | |
| Ultra | Any | |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Use it

Wire the full look into **Default** and a version with fewer textures into **Low**.

## Notes

- It follows the **Materials** group of [Scalability](../../graphics/index.md#scalability): that group's **Quality Switch** setting, which each level sets to itself. Other groups, such as **Textures**, do not change it. On a [Scene Layer](../../scenes/scene-layers.md), which always draws at full quality, it takes **Ultra**.
- A level with neither a wire nor a value of its own takes **Default**.
- The choice is made while the material compiles. The nodes behind the other inputs are not in the shader, and their textures are never sent to the graphics card. A packaged game contains the textures of all levels, since each device can choose its own.
- When the quality changes while the game runs, each material compiles again in the background. Until it is ready everything keeps drawing as it did, so nothing flickers or disappears. Values your Node Graphs set on it stay.
- A Post-Process material that reads **Scene Depth** or **Scene Normal** at one level and not at the other is the exception: the picture stands still for a moment while the view is set up anew. Read it at both levels to avoid that.
- The Material preview and the Scene Viewport show the level of this device. Thumbnails and the particle previews always show **Medium**. Choose another **Materials Quality** in **Engine Settings > Scalability** to see the others, or type `quality materials low` in the console during Play.
- It switches numbers, vectors and colors, or whole surfaces on [**Material Attributes**](make-material-attributes.md) wires. It does not switch textures: put the [**Texture Sample**](texture-sample.md) nodes before it.
