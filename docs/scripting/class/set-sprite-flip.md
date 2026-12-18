---
node: sprite.setFlip
---

# Set Sprite Flip

Mirrors a Sprite component's image left to right, top to bottom, or both.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | SpriteComponent Reference | The Sprite component, or a Sprite actor. |
| Flip X | Boolean | Mirrors left to right. Defaults to off. |
| Flip Y | Boolean | Mirrors top to bottom. Defaults to off. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- It writes the Sprite's **Flip X** and **Flip Y**, as its Inspector rows do. The image mirrors about its pivot, which stays on the actor's origin.
- A Collider on the actor, child actors and child components do not change or move.
- It combines with an Animation Graph's **Flip Frame**: both on mirrors the image back.
- A **Target** actor without a Sprite component changes nothing: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
