---
node: object.create
---

# Create Object

Creates an object of a Class whose parent is Object, runs its **Event On Init**, and returns it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Class | Object Class | The Class to create. The list shows only Classes whose parent is Object. Required: with none chosen, **Compiler Results** shows an error. A wired Class that is None when the node runs creates nothing, leaves **Object** None and is reported once in the **Output Log**. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Object | Object Reference | The new object, typed as the picked Class. |

## Notes

- The object lives while a variable, array, map or structure holds it, or while the event that created it is still waiting on a node such as a Delay. It is collected once nothing does. See [Objects and lifetime](../object-lifetime.md).
- **Expose on Spawn**: with a Class picked on **Class**, the node shows an input for each variable of that Class, and of the Classes it inherits from, that has **Expose on Spawn** on, parents first. Each input starts at the variable's default. A value you set or connect is given to the new object before its **Event On Init** runs; an input you leave alone keeps the Class default. A Class connected to **Class** shows none. In [code](../code.md), `Engine.Object.createObject` has no exposed inputs.
- Some Classes that [extensions](../../projects/extensions.md#classes) declare, such as the [Dialogue Player](../../projects/dialogue.md), have required properties. Their inputs must be connected or set: an empty one is an error in **Compiler Results**.
- It ticks only when its Class implements the **Tickable Object** interface.
- Picking an Actor, component, Game Instance, subsystem or other engine Class is an error in **Compiler Results**. A Class of the wrong kind connected to **Class** returns an empty reference and logs an error. Use [Spawn Actor](spawn-actor.md) for actors.
