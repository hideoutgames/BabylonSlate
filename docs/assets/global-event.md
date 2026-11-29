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
| Fields | The values the event carries. Choose **Add Field**, then set each field's name and type, including containers, Enums, Structures and object, Class or asset references. Reorder or remove fields with the row buttons. |

Field names are unique: a repeated or empty name gets a free one, such as `Points_1`.

## Use it in graphs

In any Class graph, Scene or Scene Layer script, or an Animation Graph's Animation Object, open **Add Node** and look under **Global Events**, or search for the event's name or "global":

- **Call Global \<Name\>** runs the event. It has an input for each field.
- **Add Global \<Name\>** adds the **Global \<Name\>** event node, with an output for each field. Add it once per graph, in the Event Graph.

When you change the fields or the name, open graphs update their nodes. A node whose Global Event was deleted keeps its pins and reports an error in **Compiler Results** until you delete or replace it.

## How a call runs

- Every object in play whose class has the event node receives it: Actors, Actor Components, Objects, the Game Instance and its subsystems, Scene and Scene Layer scripts, Animation Objects and running Behaviour Tree Tasks, in every loaded Scene and Scene Layer.
- An object receives events from just before its **Begin Play** or **On Init** until it is destroyed. Receivers run in that order, the order they began, and the caller receives the event too if it listens.
- The call runs every receiver, then continues. A receiver that calls another Global Event, or the same one, runs it at once. An object that begins during a call waits for the next one; one destroyed during a call is skipped.
- Every receiver gets the same values. Arrays and Maps are shared without copying, and a receiver that changes one changes its own copy. Object references point to the same objects.
- A receiver that waits (a Delay) continues on its own, as a bound event does.

## Related

- [Global Events, Event Dispatchers and Script Interfaces](../scripting/event-dispatchers.md#global-events-event-dispatchers-and-script-interfaces): which one to use.
- [Call Global Event](../scripting/class/call-global-event.md)
- [Global Event](../scripting/class/global-event.md)
