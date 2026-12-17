---
component: CodeComponent
---

# Code Component

Runs a [Code](../assets/code.md) asset's class on an actor, as a component of that actor.

## Add it

- Select an actor, then choose **Add Component > Scripting > Code** and pick the Code asset in **Code**.
- Or choose the Code asset under **Add Component > Project**: a Code asset whose Parent is **Actor Component** is listed twice there, as a **Code Component** bound to it and as an **Actor Component** of its own class, like a graph Class component. Both run the same code.

## Settings

| Setting | Description |
| --- | --- |
| Code | The Code asset to run. The picker lists only Code assets whose class extends Actor Component; one whose Parent was changed later stays, marked with an error, until you pick another. |
| One row per class field | This component's own value for the field. **Reset** returns to the class's value. |

## Notes

- The class's `beginPlay`, `tick` and `destroyed` run for the component. In the code, `this.self` is the component and `this.owner` is the actor.
- Its [component event](../scripting/code.md#component-events) methods, such as `beginOverlap` or `textChanged`, run for the events of the actor's other components, after the actor's own; the sending component is their last parameter.
- With no Code asset, or one whose code has errors, the component does nothing.
- Works in world scenes and in Scene Layers.
- The code runs only in a [trusted project](../scripting/code.md#trusted-projects).

## Related

- [Classes in Code](../scripting/code.md)
- [Code](../assets/code.md)
