---
node: color.blackBody
---

# Black Body

Returns the color something glows with at a temperature, such as embers, lava or a lamp.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Temperature | Float | 2500 | In kelvin. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- Wire it into **Emissive** of [**Material Output**](material-output.md).
- It gets brighter as it gets hotter: 0.03 at 1,000 K, 1 at 2,500 K, 16 at 5,000 K. For the color alone, [**Divide**](divide.md) by that, which is (Temperature / 2,500) to the [**Power**](power.md) of 4.
- About 1,000 K is deep red, 2,700 K a warm lamp, 6,500 K white and 10,000 K blue.
- The color is that of a glowing body from about 1,000 K to 15,000 K. Below, it stays deep red and fades to black at 0 K. Above, it stays about the same blue and only gets brighter; past about 33,000 K it is brighter than a scene can hold, so it gets no brighter on screen.
