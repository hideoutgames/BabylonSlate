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
| Material | MaterialObject Reference | The Material Object the component has then. Use it with the Material Parameter nodes. |

## Notes

- Waits until the instance is ready, and the current material stays visible until then.
- Setting the component's Material again while it waits, with this node or **Set Material**, replaces it: the new one counts. The node that was replaced waits for the new one instead. **Then** still runs, in the next frame after that, and **Material** is the Material Object of the new one, so the nodes that follow work on the Material the mesh really has.
- When the component is destroyed while it waits and the graph belongs to another object, **Then** runs in the next frame with an empty **Material**. A Material Parameter node on it then logs an error, as for anything of a destroyed actor. Check it with [Is Valid](is-valid.md) where that can happen.
- When the instance cannot be loaded, an error names it and the graph ends there: **Then** does not run, and the mesh keeps its Material.
- Works on Mesh and Dynamic Runtime Mesh components; for any other target **Material** is empty.
- Setting the instance that is already assigned keeps its runtime parameter values.
- Latent: the node finishes later without pausing the rest of the game.
