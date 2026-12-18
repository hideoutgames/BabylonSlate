---
node: sprite.setTint
---

# Set Sprite Tint

Sets the colour a Sprite component's image is multiplied by, its Tint.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | SpriteComponent Reference | The Sprite component, or a Sprite actor. |
| Tint | Color | White leaves the image as it is; an alpha below 1 makes it see-through. Defaults to white. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- It writes the Sprite's **Tint**, as its Inspector row does, and the sprite draws with it in the same frame, in every Shading Mode.
- The Tint is the Sprite's colour: there is no separate colour setting.
- Size, collider and children are unchanged.
- A **Target** actor without a Sprite component changes nothing: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
