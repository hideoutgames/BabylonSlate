# Units and Scale

Every position, size, speed and distance in Haptic is measured in world units. One world unit is one centimetre in 3D and one pixel in 2D, so a character, a sprite and a layer button all use the same scale.

| Where | One unit is | Example |
| --- | --- | --- |
| 3D scenes | 1 centimetre | A 1.8 m tall character is 180 units tall. |
| 2D scenes | 1 pixel of a Sprite or Tilemap at the default **Pixels Per Unit** of 1 | A 32-pixel tile is 32 units wide. |
| Scene Layers | 1 design pixel | A button at X 100 is 100 pixels from the layer's origin. |

The **Inspector** shows **cm** after 3D lengths, such as a **Position**, a light's **Range** or a collider's **Radius**, and **cm/s** after 3D speeds. A Scene Layer's **Position** shows **px**; lengths in a 2D scene show no unit, because their pixels follow **Pixels Per Unit**.

## Physics and movement

- Gravity is 981 units per second squared (9.81 m/s²) by default.
- Speeds are units per second: a walk speed of 600 is 6 m/s.
- Mass stays in kilograms, so forces are kg·cm/s² and impulses kg·cm/s. To push a 1 kg box at 5 m/s, add an impulse of 500.
- Water density stays kg/m³, and a **Water Buoyancy** component's **Volume** stays in cubic metres.

## Primitives and imported models

- Engine primitives are 1.5 m across (150 units), and the **Ground** is 10 m (1000 units) square.
- Imported models are scaled from metres to centimetres, so a model authored in metres keeps its real size.
- A new camera's clip planes are 10 cm and 1 km (10 and 100,000 units).

## 2D and Pixels Per Unit

**Pixels Per Unit** (**Project Settings > Game > 2D**) is texture pixels per world unit. At the default of 1, one texel of a Sprite or Tilemap is one unit, the same scale as Scene Layers. New Sprites take the project's value; each Sprite can override it.
