---
node: sprite.getTint
---

# Get Sprite Tint

Returns the Tint a Sprite component's image is multiplied by.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | SpriteComponent Reference | The Sprite component, or a Sprite actor. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Tint | Color | White for a Target without a Sprite component. |

## Notes

- A **Target** actor without a Sprite component reads white: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
