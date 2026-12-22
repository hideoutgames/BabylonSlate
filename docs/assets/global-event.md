---
asset: GlobalEvent
---

# Global Event

An event with typed fields that any graph can call. Every object listening for it in the running game receives it, with no target and no binding.

## Create

In the **Content Browser**, choose **New Asset > Scripting > Global Event**.

## Editor

Double-tap the asset to open it. The window has **Graph** and **Inspector**.

- **Graph** shows the event's node, **Global \<Name\>**, with one output for each field, as graphs show it. You can pan and zoom; it cannot be edited there.
- The **Inspector** edits the event's **Name** and **Fields**. Each edit can be undone and is saved with **Save All**.

## Settings

| Setting | Description |
| --- | --- |
| Name | The event's name, shown in its node titles. It starts as the asset's name. |
| Fields | The values the event carries. Choose **Add Field**, then set each field's name and type, including containers, Enums, Structures and object, Class or asset references. Reorder or remove fields with the row buttons; **Duplicate** copies the selected field. |

Field names are unique: a repeated or empty name gets a free one, such as `Points_1`. Graphs follow each field, not its name or place, so renaming or reordering fields keeps every wire and value. Removing a field that graphs use first shows a **Delete** dialog that lists the assets using it, as removing a Structure field does.

## Use it in graphs

In any Class graph, Scene or Scene Layer script, or an Animation Graph's Animation Object, open **Add Node** and look under **Global Events**, or search for the event's name or "global":

- **Call Global \<Name\>** runs the event. It has an input for each field.
- **Add Global \<Name\>** adds the **Global \<Name\>** event node, with an output for each field. Add it once per graph, in the Event Graph.

Some graphs can call a Global Event but not receive one, so they list no **Add Global** entry: Function Libraries, Debug Commands, Behaviour Tree decorators, services and composites, Rich Text 2D classes and Custom Easing Curves. Editor Utility Objects and Editor Function Libraries list neither, because no game runs there.

When you change the fields or the name, open graphs update their nodes, and Play and **Compile** use the new fields in every graph, saved or not:

- A new field takes its default value at existing **Call Global** nodes.
- A removed field's wires are dropped.
- A field whose new type no longer fits a wire reports a type mismatch in **Compiler Results**.

A node whose Global Event was deleted keeps its pins and reports an error in **Compiler Results** until you delete or replace it.

## Use it in code

A [Code](../scripting/code.md#global-events-in-code) class calls and receives a Global Event with `Engine.GlobalEvents.call` and `Engine.GlobalEvents.bind`, using the reference **Copy Asset Reference** gives. Code and graphs share one list of receivers.

## How a call runs

**A receiver can run before its own Begin Play.** An object listens from the moment it loads, so it can receive a Global Event before its own **Begin Play** has run; its Begin Play still runs once, afterwards. If the event depends on setup the object does in Begin Play, do that setup in the receiving graph too, or check a variable that Begin Play sets.

- Every object in play whose class has the event node receives it: Actors, Actor Components, Objects, the Game Instance and its subsystems, Scene and Scene Layer scripts, Animation Objects and running Behaviour Tree Tasks, in every loaded Scene and Scene Layer.
- An object receives events from the moment it is loaded into the game until it is destroyed. Everything a load brings in together (a Scene with its actors, a streamed Scene, a Scene Layer, a spawned actor with its components, the Game Instance and its subsystems at start) is listening before the first **Begin Play** or **On Init** of that load runs. So a call from any Begin Play, the Scene script's included, reaches every receiver in the Scene. An Animation Graph's Animation Object listens once its graph first runs, and a Behaviour Tree Task only while it runs.
- Receivers run in the order they were loaded, and the caller receives the event too if it listens.
- The call runs every receiver, then continues. A receiver that calls another Global Event, or the same one, runs it at once. An object loaded during a call waits for the next one; one destroyed during a call is skipped.
- Every receiver gets the same values. Arrays and Maps are shared without copying, and a receiver that changes one changes its own copy. Object references point to the same objects.
- A receiver that waits (a Delay) continues on its own, as a bound event does.

## Related

- [Global Events in code](../scripting/code.md#global-events-in-code)
- [Global Events, Event Dispatchers and Script Interfaces](../scripting/event-dispatchers.md#global-events-event-dispatchers-and-script-interfaces): which one to use.
- [Call Global Event](../scripting/class/call-global-event.md)
- [Global Event](../scripting/class/global-event.md)
