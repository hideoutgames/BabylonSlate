---
node: sprite.getFlip
---

# Get Sprite Flip

Returns whether a Sprite component's image is mirrored left to right and top to bottom.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | SpriteComponent Reference | The Sprite component, or a Sprite actor. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Flip X | Boolean |  |
| Flip Y | Boolean |  |

## Notes

- An Animation Graph's **Flip Frame** is not included: these are the component's own settings.
- A **Target** actor without a Sprite component reads both off: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
