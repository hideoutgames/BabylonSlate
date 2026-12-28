---
node: input.waterFoam
---

# Water Foam

Returns the foam built-in water draws, as masks from 0 to 1: whitecaps, shorelines and foam around objects.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Foam | Float | All of the foam below together, as built-in water combines it. |
| Crest Foam | Float | Whitecaps on breaking crests, from the [**Water Waves**](water-waves.md) node. 0 without one. |
| Shore Foam | Float | A soft line of foam where the water over terrain is shallow, by the asset's **Foam Width**. |
| Contact Foam | Float | A soft line of foam around objects crossing the surface, by the asset's **Contact Foam Width**. |

## Notes

- The asset's **Foam Amount** scales the whitecaps in Crest Foam. Shore Foam and Contact Foam keep their strength from a Foam Amount of 0.1 to 0.85 and get stronger above it. At 0 there is no foam.
- Contact Foam is 0 at Low [Water Shading Detail](../../graphics/water.md#water-quality).
- Shore Foam and Contact Foam are strongest at the waterline and fade out within their width, reach a little farther where the waves stand high, and never quite hide the water. On shores a faint line of foam also washes in.
- With a [**Water Waves**](water-waves.md) node in the graph, foam drifts slowly downwind along the asset's **Wave Direction**. It moves with the current where the water flows, with or without that node.
- Crest Foam also holds the thin foam the asset's **Surface Foam** leaves where waves broke.
- Use Foam to blend toward the [**Water Colors**](water-colors.md) Foam Color with [**Mix**](mix.md).
- On meshes that are not water, every output is 0.
- Only in Surface and Landscape materials.
