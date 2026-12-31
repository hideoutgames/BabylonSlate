---
component: HemisphericFillLightComponent
---

# Hemispheric Fill Light

Soft fill light with one color from above and another from below. It never casts shadows.

## Add it

Select an actor, then choose **Add Component > Rendering > Hemispheric Fill Light**. You can also place a ready-made actor from **Place Actors > Lights > Hemispheric Fill**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Turns the light on or off. Default on. |
| Color | The color of light from above. Default white. |
| Ground Color | The color of light from below. Default black. |
| Intensity | Brightness, 0 to 16 in the Inspector; a script can set more. Default 0.9. |

## Notes

- World scenes only.
- **Color** comes from the actor's up (+Y) direction: rotate the actor to turn the fill.
- Fill light lifts areas that direct lights do not reach. For lighting from a sky image, use [environment lighting](../graphics/lighting.md#environment-lighting).
- It lights without highlights in PBR and CEL. Glossy and metallic surfaces reflect the sky through [environment lighting](../graphics/lighting.md#environment-lighting) instead.
- One fill light lights a scene at a time: the first enabled one in the scene. The others add nothing. The fill does not count toward the local light budget.
- Fill lights do not light volumetric fog.

## Related

- [Lighting](../graphics/lighting.md)
- [Light](light.md)
