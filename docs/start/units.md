# Units and Scale

Every position, size, speed and distance in Haptic is measured in world units. One world unit is one centimetre in 3D and one pixel in 2D, so a character, a sprite and a layer button all use the same scale.

| Where | One unit is | Example |
| --- | --- | --- |
| 3D scenes | 1 centimetre | A 1.8 m tall character is 180 units tall. |
| 2D scenes | 1 pixel of a Sprite or Tilemap at the default **Pixels per Unit** of 1 | A 32-pixel tile is 32 units wide. |
| Scene Layers | 1 design pixel | A button at X 100 is 100 pixels from the layer's origin. |

The **Inspector** shows world lengths and speeds, such as a **Position**, a light's **Range** or a collider's **Radius**, as plain numbers in world units, with no unit after them. Scene Layer pixel fields, such as a layer actor's **Position** or a box's **Size**, show **px**.

## Axes

+Y is up, +X is right and +Z is forward. An actor faces along its own +Z ([Get Actor Forward Vector](../scripting/class/get-actor-forward-vector.md)), with +X to its right and +Y above it. Seen from above, with +Z away from you, +X points right.

## Physics and movement

- Gravity is 981 units per second squared (9.81 m/s²) by default.
- Speeds are units per second: a walk speed of 600 is 6 m/s.
- Mass stays in kilograms, so forces are kg·cm/s² and impulses kg·cm/s. To push a 1 kg box at 5 m/s, add an impulse of 500.
- Water density stays kg/m³, and a **Water Buoyancy** component's **Volume** stays in cubic metres.

## Primitives and imported models

- Engine primitives are 1.5 m across (150 units), except the **Cylinder**, which is 1.5 m tall and 1 m (100 units) across, and the **Ground**, which is 10 m (1000 units) square.
- Imported models are scaled from metres to centimetres, so a model authored in metres keeps its real size.
- A new camera's clip planes are 10 cm and 1 km (10 and 100,000 units).

## 2D and Pixels per Unit

**Pixels per Unit** (**Project Settings > Game > 2D**) is texture pixels per world unit. At the default of 1, one texel of a Sprite or Tilemap is one unit, the same scale as Scene Layers. New Sprites take the project's value; each Sprite can override it.

## UV coordinates

Texture coordinates (UV) start at the top left of every surface, as in glTF and most other engines: U grows to the right and V grows downward, from 0 to 1 across the surface. An image a Material samples with a surface's plain UV is upright.

- Engine primitives, 2D Scene Layer elements and imported models all follow it. On a **Ground**, seen from above with +Z away from you, V = 0 is the far edge. A **Landscape** is upright in the same way, but its UVs start at its centre and repeat every 8 metres.
- [Screen UV](../scripting/material/screen-uv.md) and [User Interface Input](../scripting/material/user-interface-input.md) positions start at the top left too.
- Nodes that move UV act in these coordinates: a positive Y speed in [Panner](../scripting/material/panner.md) moves the UV down, and [Flipbook](../scripting/material/flipbook.md) frames run left to right, then down.
