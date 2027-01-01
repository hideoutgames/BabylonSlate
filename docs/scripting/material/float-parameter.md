---
node: param.float
---

# Float Parameter

Outputs a named Float that can be changed at runtime or overridden per Material Instance.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Settings

| Setting | Description |
| --- | --- |
| Parameter Name | The unique name used to set the parameter from a Node Graph or a Material Instance. Also renamed by double-clicking the node's title or with **Rename** in its menu. A taken name gets **_1**, **_2** and so on. |
| Type | **Float**, **Vector2**, **Vector3**, **Vector4**, **Color**, **Texture** or **Cube Texture**. Changing it turns the node into that parameter, resizing the default. |
| Per Instance | Lets each actor drawn with the material have its own value while still drawing together with the others. |
| Value | The default value. |

## Notes

- Set it from a Node Graph with **Set Material Float Parameter**.
- Names are unique across all parameters in the material, whatever their type. A new, copied or pasted parameter gets a free name.
- With **Per Instance** on, an actor that changes only per-instance parameters keeps sharing the material, so many actors with different values still draw in one batch. Changing any other parameter on an actor gives that actor its own copy of the material.
- **Per Instance** applies to the material's own parameters, not to parameters inside a Material Function.
- The plants of a [Foliage](../../components/foliage.md) component all have the material's value. To make them differ, use [**Per Instance Random**](per-instance-random.md).
