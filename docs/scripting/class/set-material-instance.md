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
| Material | MaterialObject Reference | The Material Object for the new assignment. Use it with the Material Parameter nodes. Empty when the assignment came to nothing ([Notes](#notes)). |

## Notes

- Waits until the instance is ready, and the current material stays visible until then.
- Setting the component's Material again while it waits, with this node or **Set Material**, replaces it: the new one counts. **Then** still runs, in the next frame and without waiting for the instance, and **Material** is empty. Check it with [Is Valid](is-valid.md) when that can happen.
- The same applies when the component is destroyed while it waits and the graph belongs to another object.
- Works on Mesh and Dynamic Runtime Mesh components; for any other target **Material** is empty.
- Setting the instance that is already assigned keeps its runtime parameter values.
- Latent: the node finishes later without pausing the rest of the game.
