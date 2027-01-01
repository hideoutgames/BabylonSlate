---
node: logic.staticSwitch
---

# Static Switch

Chooses between True and False while the material compiles, so the input it does not take costs nothing.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| True | Any | 0 |
| False | Any | 0 |
| Value | Float | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Takes **True** when **Value** is greater than 0.5, and **False** otherwise.
- The nodes behind the input it does not take are not in the shader: they take no time, and their textures are never sent to the graphics card. A packaged game still contains those textures. [**Select**](select.md) and [**If**](if.md) usually work out every input and then choose.
- **Value** has to be a fixed number: typed on the pin, a [**Float**](float.md), another Static Switch, or a Function Input that is given one. So a Material Function can turn a part of itself on for one caller and off for another. A parameter or anything else that can change gives an error, as the choice is already made when the game runs.
- To let each Material Instance choose, use [**Static Switch Parameter**](static-switch-parameter.md).
- It switches numbers, vectors and colors, or whole surfaces on [**Material Attributes**](make-material-attributes.md) wires. It does not switch textures: put the [**Texture Sample**](texture-sample.md) nodes before it.
