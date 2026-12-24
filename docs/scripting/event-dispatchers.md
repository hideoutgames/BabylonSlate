# Event Dispatchers

An Event Dispatcher lets an object announce that something happened without knowing who is listening. Other objects bind their custom events to it, and one **Call** runs every bound event. It works like Unreal Engine's Event Dispatchers.

For example, an **Enemy** class declares **On Damaged** with a **Damage** input. A health bar binds its own custom event to the enemy's **On Damaged** in **Event Begin Play**. Whenever the enemy calls **On Damaged**, the health bar's event runs with the damage, and the enemy never names the health bar.

## Add an Event Dispatcher

1. In the **Class** window, tap **+** next to **Event Dispatchers**. A new dispatcher, **NewEventDispatcher**, appears with its name ready to edit.
2. Type a name, such as **On Damaged**, and press <kbd>Enter</kbd>.
3. With the dispatcher selected, add **Inputs** in the **Inspector** for the values it passes to the bound events.

| Setting | Description |
| --- | --- |
| Name | The dispatcher's name, shown on its nodes. Renaming it updates every node that uses it, in any class. |
| Category | Groups dispatchers into folders in the **Class** window. |
| Copy Signature From | Copies the inputs of a function, a custom event or another Event Dispatcher. The copy is made once; later changes to the source do not follow. |
| Inputs | The values each Call passes. Int, Float and Vector inputs can have a **Unit**. |

Changing the inputs updates every Call, Bind and Unbind node for the dispatcher in this class, and the custom events bound to them. Deleting the dispatcher removes those nodes; if any of its nodes exist, here or in another asset, you are asked to confirm first ([Delete a member that is in use](classes.md#select-copy-and-paste-members)).

Child classes inherit their parents' dispatchers. A child cannot declare a dispatcher with a name its parents already use. Function Libraries have no Event Dispatchers, and [Scene scripts](scene-scripts.md) can bind to other objects' dispatchers but not declare their own.

Some engine objects have events of their own: a [Timeline Clip](../scenes/timeline.md#bind-to-a-clips-events) has **On Finished**, **On Looped** and one event per Custom Event Track, and a [default actor](../scenes/actors.md#default-actors) has its component's events, such as a 2D Button Actor's **On Click**. Scripts bind them with the same nodes; only the engine calls them, so they have no **Call** node.

## Add its nodes

Drag a dispatcher from the **Class** window onto the graph, then choose one of these in the small window that opens where you let go:

| Choice | Adds |
| --- | --- |
| **Call** | [Call Event Dispatcher](class/call-event-dispatcher.md), which runs every bound event. |
| **Bind** | [Bind Event to Event Dispatcher](class/bind-event-to-event-dispatcher.md), which adds an event. |
| **Unbind** | [Unbind Event From Event Dispatcher](class/unbind-event-from-event-dispatcher.md), which removes an event. |
| **Unbind All** | [Unbind All Events From Event Dispatcher](class/unbind-all-events-from-event-dispatcher.md), which removes every event. |
| **Event** | A custom event that takes the dispatcher's inputs, named after it: **Event On Damaged**, or **Event On Damaged_1** when the class already has an event of that name. |
| **Assign** | A Bind node and such a custom event, already wired together. |

You can also open the dispatcher's menu in the **Class** window: **Call Event** adds the **Call** node and **Bind Event** the **Bind** node, in the graph that is open (the Event Graph, or the function you are editing), in the middle of the graph view at the nearest free spot, as **Get** and **Set** do for a variable. An inherited dispatcher's nodes call the parent class's dispatcher.

**Event** and **Assign** add a custom event, so they are offered only in the Event Graph. **Add Node** lists the same nodes under **Event Dispatchers**, named after the dispatcher, such as **Call On Damaged** and **Assign On Damaged**. To use another object's dispatcher, drag from a pin that holds that object; the nodes get a **Target** pin. For a dispatcher of this class, **Target** shows **Self** while it is unconnected.

## Bind a custom event

Every custom event has a square **Output Delegate** pin at the right end of its title bar. Connect it to the **Event** input of a Bind or Unbind node.

- A custom event with no outputs takes the dispatcher's inputs when you connect it, names included.
- A custom event whose outputs do not match the dispatcher cannot be connected. The wire shows why, for example **Delegate (Float, String) does not connect to Delegate (Float)**.
- While it is connected, the event's **Outputs** in the **Inspector** cannot be edited, and the **Inspector** shows **Signature From: On Damaged (Enemy)**. Disconnect it to edit them again.

To bind a function, or an event of another object, use [Create Event](class/create-event.md) instead. Dragging from a Bind node's **Event** input offers **Add Custom Event for On Damaged**, which adds **Event On Damaged** named like the **Event** choice, and **Create Event for On Damaged**, both connected on release. A function offers only **Create Event for On Damaged**, since custom events belong to the event graph. With **Context Sensitive** on, these rows appear only when you drag from a matching **Event** pin, not from an object.

## Delegate values

A delegate pin is a square. While it is unconnected it is dark red inside a light red border; once connected the colors swap, light red inside a dark red border.

**Delegate** is also a type you can pick for variables, local variables, function inputs and outputs, custom event outputs, Event Dispatcher inputs, Script Interface pins and Execute Script pins. After picking it, choose its **Signature**: an Event Dispatcher whose inputs it takes, or **No Inputs**. A function can then take a listener as an input and bind it itself. See [Pin Types](pin-types.md).

## How a Call runs

- Each bound event runs in the order it was bound, straight away, and then **Out** continues. Latent nodes inside a bound event do not hold up the Call.
- Each bound event receives the Call's values in order, under its own input names.
- Binding the same event of the same object twice keeps one binding. Unbind removes it whichever node bound it.
- A Call with nothing bound does nothing.
- A bound event of an object that has been destroyed is skipped and removed. A destroyed object's own dispatchers lose their bindings, after its **Event On Actor Destroyed** has run.
- A bound event runs on every Call, even while an earlier run still waits on a latent node such as [Delay](class/delay.md). Each run waits on its own.
- Events bound or unbound during a Call take effect from the next Call, except that an event unbound during a Call is not run later in that Call.
- A dispatcher called again from its own bound events stops after 64 levels and reports an error in the **Output Log**.
- An empty **Target** or **Event** does nothing and reports an error such as `Health Bar: "Target" on Bind Event to On Damaged is empty, so the node did nothing.`.
- Bindings last until the object is destroyed or Play stops. They are not saved in [Save Games](save-games.md). The Game Instance and subsystems keep theirs across scene changes.

## In Code

A [Code](code.md#event-dispatchers) class declares an Event Dispatcher as a field, `died = new EventDispatcher<[killer: Actor, score: number]>()`, which graphs see as one of the class's Event Dispatchers, named **Died**. Code calls, binds and unbinds it, and any graph Class's or engine object's dispatcher, with `call`, `bind`, `unbind` and `unbindAll`; graph and Code listeners run together, in the order they were bound.

## Global Events, Event Dispatchers and Script Interfaces

All three let one graph run logic in another. They differ in who decides which objects take part.

| | [Global Event](../assets/global-event.md) | Event Dispatcher | [Script Interface](interfaces.md) |
| --- | --- | --- | --- |
| Defined in | Its own asset | A Class | Its own asset |
| Call needs | Nothing: no Target | The object that owns the dispatcher | The object to call |
| Who runs | Every object in play whose class has the event node | The events bound to that dispatcher | That one object, if its class implements the method |
| Listeners join by | Having the event node, from when they load (possibly before their Begin Play) | Binding at run time | Implementing the method |
| Returns values | No | No | Yes |
| Works in | Any graph: Classes of every kind, Scene and Scene Layer scripts, Animation Objects | Classes; Scene and Scene Layer scripts bind only | Classes |

- Use a **Global Event** for game-wide news that many unrelated objects react to, such as a score change, a level finishing or a setting changing, when the caller should not need to know who listens.
- Use an **Event Dispatcher** when listeners care about one object, such as one enemy's health, or need to start and stop listening at run time.
- Use a **Script Interface** to ask one object to do something, or to read an answer back, whatever its class.
- A Global Event reaches a Global Event node in a running Behaviour Tree Task, but not in Behaviour Tree Decorators, Services or Composites, Function Libraries, Debug Commands, or Rich Text and easing classes, which have no object in play to receive it. Editor Utility graphs can neither call nor receive one.
