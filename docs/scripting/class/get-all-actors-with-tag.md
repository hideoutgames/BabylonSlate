---
node: tags.getAllActorsWithTag
---

# Get All Actors With Tag

Returns every actor with Tag or, unless Exact Match is on, a child of it, in spawn order.

## Inputs

| Pin | Type |
| --- | --- |
| Tag | Tag |
| Exact Match | Bool |

## Outputs

| Pin | Type |
| --- | --- |
| Actors | Array of Actor Reference |

## Notes

- A child Tag such as `Enemy.Boss` matches its parent `Enemy` unless **Exact Match** is on.
- Actors come in the order they were spawned.
- An actor whose Scene is still loading is not in the game yet: it is left out until the Scene has loaded and its **Event Begin Play** runs. See [Scene Streaming](../../scenes/streaming.md#things-to-know).
- Checks every actor, so avoid calling it every tick in a large scene; keep the result in a variable instead.
