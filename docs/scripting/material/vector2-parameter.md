---
node: param.vec2
---

# Vector2 Parameter

Outputs a named Vector2 that can be changed at runtime or overridden per Material Instance.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector2 |

## Settings

| Setting | Description |
| --- | --- |
| Parameter Name | The unique name used to set the parameter from a Node Graph or a Material Instance. Also renamed by double-clicking the node's title or with **Rename** in its menu. A taken name gets **_1**, **_2** and so on. |
| Type | **Float**, **Vector2**, **Vector3**, **Vector4**, **Color**, **Texture** or **Cube Texture**. Changing it turns the node into that parameter, resizing the default. |
| Value | The default value. |

## Notes

- Set it from a Node Graph with [**Set Material Vector2 Parameter**](../class/set-material-vector2-parameter.md).
- Names are unique across all parameters in the material, whatever their type. A new, copied or pasted parameter gets a free name.
- The value is used as authored, without color conversion.
