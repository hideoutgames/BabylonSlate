---
component: Light2DComponent
---

# 2D Light

Lights Sprites and Tilemaps in the X/Y plane: a **Point** light that fades out over its radius, optionally in a cone and with shadows cast by 2D collision shapes, or a **Global** light that lights everything evenly.

## Add it

Select an actor, then choose **Add Component > Rendering > 2D Light**. You can also place a ready-made actor from **Place Actors > 2D > 2D Point Light** or **2D Global Light**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Turns the light on or off. Default on. |
| Light Kind | **Point** or **Global**. Default **Point**. |
| Color | The light's color. Default white. |
| Intensity | Brightness, from 0. Default 1. The **Inspector** goes up to 16; a script can set more, which is brighter. |
| Radius | How far a Point light reaches, in world units (pixels at the default Pixels per Unit), 0.01 or more. Default 300. |
| Inner Radius | The distance a Point light stays at full brightness before it starts to fade, 0 to Radius. Default 0. |
| Outer Angle | The cone's full angle in degrees, 1 to 360. The cone points along the actor's up (+Y) direction; 360 lights every direction. Default 360. |
| Inner Angle | The part of the cone at full brightness, 0 to Outer Angle. The light fades between the inner and outer angle. Default 360. |
| Cast Shadows | 2D collision shapes that block light block a Point light, so what lies behind them is in shadow. Default on. |

## How 2D lighting works

- A scene draws its Sprites and Tilemaps unlit until it holds a 2D Light. Once it has one, every Sprite and Tilemap whose **Shading Mode** is **2D** is lit by the scene's 2D lights, and anything they do not reach is dark.
- Add a **Global** light to set how dark unlit areas are. Global lights add together.
- A Point light lights what lies within its radius in X and Y, whatever its Z position. Rotate the actor around Z to aim a cone.
- 2D lights only light Sprites and Tilemaps with **Shading Mode** set to **2D**. 3D surfaces, meshes and Sprites set to **3D** or **Unlit** ignore them, and 3D lights never light **2D** Sprites.
- At most 16 Point lights light the view at once: the ones nearest the camera. A light past the limit shows a yellow icon.
- In Play, a scene is 2D-lit when it holds a 2D Light or one of its Classes carries or adds one. A 2D Light that a script adds from a Class chosen at runtime does not turn 2D lighting on.
- A [streamed scene](../scenes/streaming.md) that holds a 2D Light lights the scene it streams into: while it is loaded, every Sprite and Tilemap whose **Shading Mode** is **2D** is lit by it, in the parent scene too, and what no light reaches is dark. Give one of the two scenes a **Global** light to keep the rest visible. Once it is unloaded, a parent scene without 2D Lights draws unlit again.

## Shadows

- With **Cast Shadows** on, a Point light is blocked by 2D collision shapes that block light: [Collider](collider.md) shapes, a Movement capsule and a Blocking Volume; [Sprite](../assets/sprite.md) and Sprite Animation frame shapes (Light Only always, Physics and Light only through a Sprite Collision Collider); and Tileset tile shapes on Tilemap layers with **Blocks Light** on. Physics Only shapes and triggers never cast. See [Collision shapes](../2d/index.md#collision-shapes).
- A Light Only shape needs no Rigid Body or Collider to cast. Sprite and tile shapes cast in a scene of either **Physics World**; Collider, Movement and Blocking Volume shapes cast only when it is **2D (Rapier)**. Shapes cast in the viewport and in Play, and moving actors' shadows follow them.
- A caster's own surface stays lit; the shadow starts where light leaves it. Touching shapes, such as neighbouring tiles, act as one solid block.
- A closed room of full tiles keeps the light of a lamp inside it in, and other light out. A light placed in a wall tile lights both sides of that wall.
- A collider that contains the light casts no shadow for it, so a lamp carried inside a character's collider lights around the character.
- The first 8 Point lights with **Cast Shadows** that light the view draw shadows. Shadow edges are soft and follow the light's direction in 512 steps around it.

## Notes

- World scenes only. Scene Layers are always unlit.
- Scale does not change a 2D light; use **Radius** instead.
- The **Unlit** viewport shading mode draws 2D-lit surfaces at full brightness.
- [Set Light Enabled](../scripting/class/set-light-enabled.md), [Set Light Color](../scripting/class/set-light-color.md) and [Set Light Intensity](../scripting/class/set-light-intensity.md) change a 2D Light during Play when you pass its actor.

## Related

- [Sprite](sprite.md)
- [Tilemap](tilemap.md)
- [2D](../2d/index.md#2d-lighting)
- [Lighting](../graphics/lighting.md)
