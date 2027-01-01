---
node: input.perInstanceRandom
---

# Per Instance Random

Returns a random number from 0 to 1 that is different for each object drawn with the material, and stays the same for its life.

Use it to make a forest, a pile of crates or a row of houses look less alike with one material: a little lighter or darker, another row of a texture atlas, or a sway that does not start at the same time everywhere.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Random | Float | From 0 up to, but not including, 1. |

## Notes

- Each component has a number of its own, and so does each plant of a [Foliage](../../components/foliage.md) component. All parts of a model share one.
- The number does not change when the object moves, when its model changes or when the game runs again. The viewport, Play and the exported game show the same. An actor that is spawned while the game runs gets a new one each time.
- A duplicated or pasted actor is another object, with a number of its own.
- Objects with different numbers still draw together, so varying them costs no draw calls.
- For a range, use [**Mix**](mix.md): from 0.8 to 1.2 times a color, for example. For one of 4 rows of an atlas, multiply by 4 and use [**Floor**](floor.md).
- For several numbers that differ from each other, multiply by a large number and take the [**Fraction**](fraction.md): by 7.13 for a second and by 31.7 for a third.
- In Unreal Engine the number belongs to the instances of an instanced mesh and to foliage. Here every object has one.
- The material's preview shows one number.
- It can feed **World Position Offset**.
- Only in Surface and Landscape materials. A Landscape has one number for the whole component.
