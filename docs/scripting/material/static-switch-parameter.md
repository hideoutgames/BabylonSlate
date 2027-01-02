---
node: param.staticSwitch
---

# Static Switch Parameter

Chooses between True and False by a named setting that each Material Instance can turn on or off.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| True | Any | 0 |
| False | Any | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Settings

| Setting | Description |
| --- | --- |
| Parameter Name | The unique name the Material Instances show. Also renamed by double-clicking the node's title or with **Rename** in its menu. A taken name gets **_1**, **_2** and so on. |
| Default Value | On takes **True**, off takes **False**, unless a Material Instance sets it. |

## Use it

Make one material for a whole set of props, with a switch named Moss that leads through the moss layer or past it. The instances without moss then draw as fast as if the material had none.

## Notes

- The choice is made while the material compiles. The nodes behind the input it does not take are not in the shader, and their textures are never sent to the graphics card. A packaged game still contains those textures, also when no instance turns the switch.
- An instance that turns a switch compiles a shader of its own, in the background while the old one keeps drawing. Every instance that makes the same choices shares it.
- **Keep the number of switches low.** Each one doubles the shaders a material can need: 3 switches make up to 8, 10 make up to 1,024. Only the combinations your instances use are compiled, but each of those adds to the loading time of a scene that shows it.
- Only a Material Instance sets it. A Node Graph cannot change it while the game runs. To switch then, give the mesh another instance with [Set Material Instance](../class/set-material-instance.md), or use a [**Float Parameter**](float-parameter.md) and [**Select**](select.md).
- Inside a Material Function the instances do not list it: give the function an input that leads into a [**Static Switch**](static-switch.md) instead.
- It switches numbers, vectors and colors, or whole surfaces on [**Material Attributes**](make-material-attributes.md) wires. It does not switch textures: put the [**Texture Sample**](texture-sample.md) nodes before it.
