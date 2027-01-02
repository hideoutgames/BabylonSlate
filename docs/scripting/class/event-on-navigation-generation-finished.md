---
node: flow.event.navigationGenerationFinished
---

# Event On Navigation Generation Finished

Runs each time a navigation mesh that is built while the game runs is complete.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Runs once after the scene starts, when the whole level has its ground, and again after each change of the level that had part of the mesh built anew. What turns in place or travels on changes nothing. In a level larger than the mesh can be, it runs when the mesh holds all it can.
- From here on [**Find Path to**](find-path-to.md) and [**Is Path Valid**](is-path-valid.md) know every way; in a level larger than the mesh can be, those on the ground that it holds. [**Is Navigation Being Built**](is-navigation-being-built.md) tells at any time whether that is so.
- [**Move to**](move-to.md) needs no such event: it waits for the ground it needs.
- Never runs in a scene whose navigation mesh was baked in the editor: that one is complete from the start.
- Available in Actor, Game Instance, Game Subsystem and Scene Subsystem classes.
