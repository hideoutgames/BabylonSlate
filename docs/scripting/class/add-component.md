---
node: component.add
---

# Add Component

Adds a new component of a chosen type to an actor and returns it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | The actor that receives the component. Left unconnected the pin shows **Self** and is the actor running the graph. |
| Class | ActorComponent Class | The Component Class to add. Required: with none chosen, **Compiler Results** shows an error. A wired Class that is None when the node runs adds nothing, leaves **Out** None and is reported once in the **Output Log**. |
| Transform | Transform | Starting transform of the new component. When not connected, it has no offset, no rotation and a scale of 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Out | ActorComponent Reference | The new component, typed as the picked Class, or as the Class connected to **Class**. |

## Notes

- Each variable of the new component reads its default until something sets it, such as a **Mass** of 1 on a [Rigid Body](../../components/rigid-body.md): the default its page gives, as a component added in the editor has. A size of a [2D Size Box](../../components/2d-size-box.md) or the **Wrap Size** of a [2D Wrap Box](../../components/2d-wrap-box.md) that is off reads -1, and an aspect ratio 0.
- Returns an empty reference when nothing is added, for example when **Class** is empty or the component type does not suit the actor.
- A component that works only in a Scene Layer, added to a world actor, or one a Scene Layer cannot hold, added to a Scene Layer actor, is not added: Play warns, naming the component and the actor, in the **Output Log** and the **Preview Session Report**, where selecting it opens the graph at this node.
- If **Target** is connected to a reference that is empty when the node runs, nothing is added, the result is empty and an error is logged.
