---
asset: Class
---

# Class

A class with a parent and a logic graph: the variables, functions and events of an actor, a component, a game object or an editor tool.

## Create

1. In the **Content Browser**, choose **New Asset > Class**.
2. Enter a **Name**.
3. Pick a **Parent Class** from the list. Use **Search Classes** to filter it. Engine classes come first; your own classes sit under the class they inherit from.
4. Choose **Create**.

Classes can inherit up to 16 levels deep. A class at that depth cannot be picked as a parent.

From the **Content Browser** asset menu you can also:

- Right-click a Class and choose **Create Child Class** for a Class that inherits from it.
- Select Models, Sprites and Particle Systems, right-click one and choose **Create Actor** for an Actor Class with a component for each.

See [Create from assets](../editor/content-browser.md#create-from-assets).

## Editor

Double-tap a Class to open it.

- **Event Graph**: the class's events. Each function opens in its own tab beside it.
- **Class**: the class's **Functions**, **Variables**, **Events** and **Interfaces**. Use **+** on a section to add one. Inherited members carry an **Inherited** badge.
- **Inspector**: the selected node, member or component. With several nodes or components selected, it shows the settings and pin defaults they all have, such as **A** and **B** for an **Add** and a **Multiply**, and an edit changes each of them ([multi-selection](../start/editor-tour.md#scene-panels)).
- **Compiler Results**: errors and warnings for this class, once you [compile](../scripting/index.md#compile-and-play) it.
- **Prefab** and **Components**: for classes that descend from Actor. Build the actor's components here. A new Actor Class starts with no components, and its placed and spawned actors get exactly the components you see here: add a [Mesh](../components/mesh.md) or a [Sprite](../components/sprite.md) to make it visible. A Scene Layer Actor Class's Prefab has a **Frame** menu ([Scene Layers](../scenes/scene-layers.md#create-and-edit-a-layer)). A [2D Named Slot](../components/2d-named-slot.md) in its Prefab marks where each placed instance puts its own content; its component tree also offers **Wrap With** and **Replace With** ([Scene Layer Actor Classes](../scenes/scene-layers.md#scene-layer-actor-classes)).

A child Class lists the components it inherits with its own. Changing an inherited component's setting makes that setting the child's own; every setting you leave alone keeps following the parent, so a parent's later edits reach the child, its own children and every placed actor of them, however many levels down. In the **Inspector**, a setting that follows the parent is slightly greyed; one you changed has its full color and a **Reset** button, which brings back the parent's value. If the parent Classes remove all their components, the child and its placed actors lose them too; components you added to a placed actor stay. Changing the **Parent Class** keeps any inherited component you had changed as the child's own, and drops the rest.

Classes that do not descend from Actor, such as Actor Component and Function Library classes, open without **Prefab** and **Components**.

## Settings

The **Inspector** shows the class settings while nothing is selected, and when you select **Prefab Root** in **Components**.

| Setting | Description |
| --- | --- |
| Parent Class | The class this one extends. Only parents of the same kind are offered: an actor class takes an actor parent, a Game Instance class a Game Instance parent. |
| Scale | The [Root Scale](../scenes/prefabs.md#root-scale): scales the class's components in every placed and spawned actor, on top of each actor's own Scale. A child class uses its parent's until it sets its own. Not shown for Scene Layer Actor classes. |
| Generate Hit Events | Turn off to stop **Event On Hit** for this actor. Physics still simulates. |
| Generate Overlap Events | Turn off to stop the overlap events for this actor. |
| Event Tick | Whether the actor's [Event Tick](../scripting/class/event-tick.md) runs. Off stops it; the actor's components keep ticking. |
| Tick Interval | Seconds between the actor's **Event Ticks**. 0, the default, ticks every frame. Input events still run every frame. Available while **Event Tick** is enabled; see [Tick Interval](../scripting/class/event-tick.md#tick-interval). |
| Tick on Pause | Off by default. Turn on to keep the actor, its components, Delays, tweens, animations and sounds running while the game is paused by [Set Game Paused](../scripting/class/set-game-paused.md). |
| Begin Play on Load | On by default. Runs **Event Begin Play** when [Load Game](../scripting/class/load-game.md) makes this actor, before its saved values are put back. Off, the actor comes back with its saved values alone. The same counts for a streamed scene that comes back with [Persistent State](../scenes/streaming.md#keep-a-scene-as-it-was), but not for its first load. Not shown for Scene Layer Actor classes, which no save holds. |
| Tags | The [Tags](../scripting/tags.md#actor-tags) every actor of this class starts with. A child class inherits them until it sets its own, and a placed actor can change its own in the **Inspector**. |

Parent Class, the **Transform** with **Scale**, and Actor Defaults appear for actor classes. Some parents add their own fields, such as the Scene Layer Actor Switcher.

For a class whose parent is a Game Instance class, the **Inspector** shows **Game Instance Defaults** with **Tick on Pause** instead: off by default, it keeps the Game Instance ticking while the game is paused.

## Related

- [Classes](../scripting/classes.md)
- [Prefab](prefab.md)
- [Scripting](../scripting/index.md)
- [Spawn Actor](../scripting/class/spawn-actor.md)
- [Spawn Actor Deferred](../scripting/class/spawn-actor-deferred.md)
