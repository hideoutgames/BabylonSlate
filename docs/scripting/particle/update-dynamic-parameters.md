---
node: update.dynamicParameters
---

# Update Dynamic Parameters

Sets, for every particle each frame, the four numbers the [**Dynamic Parameter**](../material/dynamic-parameter.md) node of the emitter's Material reads.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Particle | Particle |  |
| Param 1 | Float | 1 |
| Param 2 | Float | 1 |
| Param 3 | Float | 1 |
| Param 4 | Float | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Particle | Particle |

## Notes

- What each number means is up to the Material. A Material without a Dynamic Parameter node ignores them.
- It sets all four: a pin you leave alone gives its own default, not the **Default Value** of the Material.
- Connect [Normalized Age](normalized-age.md) to change a number over a particle's life, or [Random](random.md) for one it keeps.
- With several of these nodes on the chain, the last one counts.
