# Code Component

Runs a [Code](../assets/code.md) asset's class on an actor, as a component of that actor.

## Add it

- Select an actor, then choose **Add Component > Scripting > Code** and pick the Code asset in **Code**.
- Or drag a Code asset whose Parent is **Actor Component** onto an actor; **Add Component > Project** lists it as well.

A Code asset that extends Actor Component can also be added as a component class of its own, like a graph Class component: **Add Component > Project** lists both.

## Settings

| Setting | Description |
| --- | --- |
| Code | The Code asset to run. Its class must extend Actor Component. |
| One row per class field | This component's own value for the field. **Reset** returns to the class's value. |

## Notes

- The class's `beginPlay`, `tick` and `destroyed` run for the component. In the code, `this.self` is the component and `this.owner` is the actor.
- With no Code asset, or one whose code has errors, the component does nothing.
- Works in world scenes and in Scene Layers.
- The code runs only in a [trusted project](../scripting/code.md#trusted-projects).

## Related

- [Classes in Code](../scripting/code.md)
- [Code](../assets/code.md)
