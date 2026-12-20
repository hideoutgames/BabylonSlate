---
node: casting.cast
---

# Cast To Object

Tests whether an object belongs to a class and returns it as that class if so.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Object | Object Reference | The object to test. |
| Class | Object Class | The class to test for. Objects of derived classes also pass. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Success | Exec | Runs when **Object** is an instance of **Class**. |
| Failed | Exec | Runs when it is not, or when **Object** is empty or destroyed. |
| Result | Object Reference | The same object, typed as **Class**, when the cast succeeds. Empty otherwise. |

## Notes

- Exactly one of **Success** and **Failed** runs, so you need no [**Branch**](branch.md) after a cast.
- Objects of a derived class pass the test, and **Result** is empty when the cast fails.
- A destroyed object fails every cast.
- **Add Node** lists a Cast To row for each class, with **Class** already filled in. With **Context Sensitive** on, dragging from an object or a class lists only the casts to its own class, the classes it inherits from and the classes that inherit from it, and never **Cast To Object**; turn Context Sensitive off to see every class.
- **Result** is always typed as the Class you cast to, or as the Class connected to **Class**.
- Nodes that pick a Class or asset on the node already return that type, so they need no Cast To: [**Create Object**](create-object.md), the Spawn Actor nodes, [**Get Actor Of Class**](get-actor-of-class.md), [**Get All Actors Of Class**](get-all-actors-of-class.md), [**Get Component**](get-component.md), [**Add Component**](add-component.md), the component-of-type nodes and [**Create Scene Layer**](create-scene-layer.md). Cast when the object comes from somewhere typed more broadly.
- When **Class** is connected and the Class it reads is None as the node runs, **Failed** runs and the node reports it as an [empty reference](../pin-types.md#empty-references).
