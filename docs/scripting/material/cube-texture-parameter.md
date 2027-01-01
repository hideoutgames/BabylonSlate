---
node: param.textureCube
---

# Cube Texture Parameter

Outputs a named cube Texture that can be changed at runtime or overridden per Material Instance.

In Unreal Engine this is a Texture Object Parameter with a cube texture. Use it when Material Instances reflect different places, or when a script changes what a surface reflects.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Cube Texture |

## Settings

| Setting | Description |
| --- | --- |
| Parameter Name | The unique name used to set the parameter from a Node Graph or a Material Instance. Also renamed by double-clicking the node's title or with **Rename** in its menu. A taken name gets **_1**, **_2** and so on. |
| Type | **Float**, **Vector2**, **Vector3**, **Vector4**, **Color**, **Texture** or **Cube Texture**. Changing it turns the node into that parameter, resizing the default. |
| Texture | The default cube Texture. Only cube Textures are offered: an imported `.env` or `.dds` cube, or a `.hdr` panorama, which becomes one. |

## Notes

- Connect it to the **Texture** input of [**Cube Texture Sample**](cube-texture-sample.md). Cube wires and Texture wires do not fit each other.
- Without a cube Texture it is white in every direction.
- A [Material Instance](../../assets/material-instance.md) picks another cube Texture for it. In a Node Graph, use [**Set Material Texture Parameter**](../class/set-material-texture-parameter.md), the same node as for a Texture Parameter. It takes cube Textures only: any other Texture is refused with a script error, and the material keeps the one it has.
- To use it inside a [Material Function](../../assets/material-function.md), give the function an input of the type **Cube Texture**.
