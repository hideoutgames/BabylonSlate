---
asset: MaterialInstance
---

# Material Instance

Parameter values for a parent Material. It shares the parent's compiled shader, so edits and variants cost no recompile, except where it turns a switch.

## Create

In the **Content Browser**, choose **New Asset > Rendering > Material Instance**, then set its **Parent**.

## Editor

Double-tap a Material Instance to open it.

- **Preview**: the instance on a shape, with the same shape choices as a Material.
- **Inspector**: the **Parent** and one row for each parameter the parent exposes.
- **Compiler Results**: a warning for each override the instance cannot use, because the parent has no parameter of that name or its parameter is of another type (a Float override of a Color parameter, say). These are the overrides **Remove Unused** clears.

## Settings

| Setting | Description |
| --- | --- |
| Parent | A Material or another Material Instance. |
| Parameters | One row per parameter. A row that follows the parent shows its value slightly greyed. Edit it to override it: the row gets its full color and a **Reset** button. Reset it, or set it back to the parent's value, to inherit again. |
| Switches | A check box for each [Static Switch Parameter](../scripting/material/static-switch-parameter.md) of the parent. Turning one compiles a shader for the instance, which it shares with every instance that makes the same choices. |
| Remove Unused | Appears when the instance overrides parameters the parent no longer has, or has with another type. It clears those overrides. |

## Notes

- Parameter types are Float, Vector2, Vector3, Vector4, color, texture and cube texture. They come from [Float Parameter](../scripting/material/float-parameter.md), [Vector2 Parameter](../scripting/material/vector2-parameter.md), [Vector3 Parameter](../scripting/material/vector3-parameter.md), [Vector4 Parameter](../scripting/material/vector4-parameter.md), [Color Parameter](../scripting/material/color-parameter.md), [Texture Parameter](../scripting/material/texture-parameter.md) and [Cube Texture Parameter](../scripting/material/cube-texture-parameter.md) nodes in the parent Material.
- A parameter that a switch leaves out has no row. An override of it stays, and applies again once the switch brings the parameter back.
- An instance has its root Material's domain (through any parent instances), so it goes wherever the root Material goes, and every Material picker lists it there ([where each domain goes](material.md#where-each-domain-goes)).
- Change a parameter on one mesh from a script with [Set Material Float Parameter](../scripting/class/set-material-float-parameter.md), or swap a mesh to another instance with [Set Material Instance](../scripting/class/set-material-instance.md).

## Related

- [Materials](../graphics/materials.md)
- [Material](material.md)
