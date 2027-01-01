---
asset: MaterialFunction
---

# Material Function

A reusable shader subgraph for Materials.

## Create

In the **Content Browser**, choose **New Asset > Rendering > Material Function**.

## Editor

Double-tap a Material Function to open it.

- **Graph**: the subgraph. Start and end it with [Function Inputs](../scripting/material/function-inputs.md) and [Function Outputs](../scripting/material/function-outputs.md). Pins work as in a Material, **Convert Pin** included ([Pin types](material.md#pin-types)).
- **Interface**: the function's pins. Under **Inputs** and **Outputs**, add pins, name them and choose their types. Two inputs, or two outputs, cannot share a name. An input can be a Float, Vector2, Vector3, Vector4, Material Attributes (a whole surface), Texture or Cube Texture, and an output any of those but the two Textures. Select a number input to set its **Default Value**. A Texture input has none: wire a Texture into it wherever the function is called.
- **Inspector**: the function's settings, or the selected node's properties. With several nodes selected, it shows the properties and input defaults they all have, with **Mixed Values** where they differ. An edit changes every selected node, and typing a sum such as `Mixed Values+4` changes each from its own value ([multi-selection](../start/editor-tour.md#scene-panels)).
- **Compiler Results**: problems with the graph, once you [compile](../scripting/index.md#compile-and-play) it.

## Settings

| Setting | Description |
| --- | --- |
| Description | A short note about what the function does. |

## Notes

- Call the function from a Material with a [Material Function](../scripting/material/material-function.md) node.
- A function with a Material Attributes output returns a finished surface, and one with such an input too changes a surface: wet, snowed on or worn. See [Make Material Attributes](../scripting/material/make-material-attributes.md).
- Renaming a pin does not break the Materials that already call the function.
- Parameters inside a function are internal. To change a value from outside, expose it as a function input. For a picture, add a Texture input, wire it into a [Texture Sample](../scripting/material/texture-sample.md) inside the function, and wire a [Texture Parameter](../scripting/material/texture-parameter.md) or a Texture Sample's **Texture** output into it from the Material. A Material Instance can then change the Texture Parameter. A Cube Texture input does the same for a [Cube Texture Sample](../scripting/material/cube-texture-sample.md) and a [Cube Texture Parameter](../scripting/material/cube-texture-parameter.md).

## Related

- [Materials](../graphics/materials.md)
- [Material](material.md)
- [Material nodes](../scripting/material/index.md)
