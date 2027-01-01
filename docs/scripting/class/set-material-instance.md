---
node: material.setMaterialInstance
---

# Set Material Instance

Assigns a Material Instance to a mesh component and returns its Material Object.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | ActorComponent Reference | A Mesh or Dynamic Runtime Mesh component. |
| Instance | MaterialInstance Asset | Leave it empty to clear the component's Material, as clearing **Material** in the **Inspector** does. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Material | MaterialObject Reference | The Material Object for the new assignment. Use it with the Material Parameter nodes. |

## Notes

- Waits until the instance is ready, and the current material stays visible until then.
- Setting the component's Material again while it waits, with this node or **Set Material**, replaces it: the new one counts. The graph that waited ends there, with the loop around it and, when it waited in a function, what called that.
- Works on Mesh and Dynamic Runtime Mesh components; for any other target **Material** is empty.
- Setting the instance that is already assigned keeps its runtime parameter values.
- Latent: the node finishes later without pausing the rest of the game.
