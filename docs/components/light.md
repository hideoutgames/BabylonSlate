---
component: LightComponent
---

# Light

A point, spot or directional light that lights and shades the scene.

## Add it

Select an actor, then choose **Add Component > Rendering > Light**. You can also place a ready-made actor from **Place Actors > Lights**: **Point Light**, **Directional Light** or **Spot Light**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Turns the light on or off. Default on. |
| Color | The light color. Default white. |
| Intensity | Brightness. Default 1. The slider goes from 0 to 16, the limit for Directional. For Point and Spot, type or drag the number up to 100000. |
| Light Kind | **Point**, **Spot** or **Directional**. Default Point. |
| Cast Shadows | Casts shadows. Default off. |
| Shadow Priority | Which lights keep their shadows when the shadow budget is full. Default 0. |
| Range | Distance the light reaches, in centimetres. 1 or more. Not for Directional. Default 1000 (10 m). |
| Inner Angle | Spot only. Full-strength cone, in degrees, 0 to 179. Default 30. |
| Outer Angle | Spot only. Edge of the cone, in degrees, 1 to 179. Default 45. |

## Notes

- World scenes only.
- Spot and directional lights shine along the actor's forward (+Z) axis. Rotate the actor to aim them.
- Only the first enabled directional light in a scene lights it. Others stay off.
- A hidden actor's lights are off, in the viewport and in Play.
- The viewport icon shows the state. White works as set, yellow is limited, and red is disabled or not lighting.
- Scripts can use [Set Light Enabled](../scripting/class/set-light-enabled.md), [Set Light Color](../scripting/class/set-light-color.md) and [Set Light Intensity](../scripting/class/set-light-intensity.md).

## Related

- [Lighting](../graphics/lighting.md)
- [Shadows](../graphics/shadows.md)
- [Hemispheric Fill Light](hemispheric-fill-light.md)
