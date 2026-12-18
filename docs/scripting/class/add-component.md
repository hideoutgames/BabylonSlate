---
node: component.add
---

# Add Component

Adds a new component of a chosen type to an actor and returns it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Actor | Actor Reference | The actor that receives the component. Left unconnected the pin shows **Self** and is the actor running the graph. |
| Class ID | ActorComponent Class | The Component Class to add. Required: with none chosen, **Compiler Results** shows an error. A wired Class that is None when the node runs adds nothing, leaves **Out** None and is reported once in the **Output Log**. |
| Transform | Transform | Starting transform of the new component. When not connected, it has no offset, no rotation and a scale of 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Out | ActorComponent Reference | The new component, typed as the picked Class, or as the Class connected to **Class ID**. |

## Notes

- Returns an empty reference when nothing is added, for example when **Class ID** is empty or the component type does not suit the actor.
- A component that works only in a Scene Layer, added to a world actor, or one a Scene Layer cannot hold, added to a Scene Layer actor, is not added: Play warns, naming the component and the actor, in the **Output Log** and the **Preview Session Report**, where selecting it opens the graph at this node.
- If **Actor** is connected to a reference that is empty when the node runs, nothing is added, the result is empty and an error is logged.
