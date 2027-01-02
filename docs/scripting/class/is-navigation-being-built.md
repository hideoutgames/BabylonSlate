---
node: navigation.isNavigationBeingBuilt
---

# Is Navigation Being Built

Returns whether the navigation mesh is being built while the game runs.

## Outputs

| Pin | Type |
| --- | --- |
| Being Built | Bool |

## Notes

- A mesh that is built while the game runs starts with the ground around the agents and the player, and the rest follows. It is built again where the level changes. While **Being Built** is true, [**Find Path to**](find-path-to.md), [**Is Path Valid**](is-path-valid.md), [**Get Closest Navigable Point**](get-closest-navigable-point.md) and [**Get Random Point in Radius**](get-random-point-in-radius.md) answer from the ground that is there, so an empty answer can mean "not yet".
- [**Move to**](move-to.md) needs no check: it waits for the ground it needs.
- To act once the mesh is complete, use [**Event On Navigation Generation Finished**](event-on-navigation-generation-finished.md).
- Also true while actors wait for the triangles of their Model.
- Always false in a scene whose navigation mesh was baked in the editor, and in one without a mesh.
