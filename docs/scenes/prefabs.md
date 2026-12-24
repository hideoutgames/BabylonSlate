# Prefabs

A prefab is a reusable set of components that you place many times. Edit the prefab once and every placed copy in your scenes follows.

Haptic has two kinds:

| Kind | Use it for |
| --- | --- |
| **Prefab** asset | Props and scenery with no logic: a lamp post, a crate, a tree. It has no graph, events, variables or tick, so it costs less than a Class. |
| Actor **Class** | Anything with behaviour. The Class's components are its prefab, and its graph runs on every copy. |

## Make a Prefab asset

1. In the **Content Browser**, choose **New Asset > World > Prefab**. A new Prefab holds one Box mesh, or nothing if the open Scene is 2D.
2. Double-tap it. The editor shows the **Prefab** viewport, the **Components** list and the **Inspector**.
3. Tap **+** in **Components** to add a part. It attaches to the selected component, or to **Prefab Root** when that is selected; the button's tooltip and the menu title name the target. Drag a component onto another to attach it.
4. Open the **…** menu on a selected row, or right-click or long-press any row, for **Add Child Component**, **Rename**, **Duplicate** and **Delete**. **Duplicate** (<kbd>Mod</kbd>+<kbd>D</kbd>) adds a copy of the selected components, with their children and every setting, right after them under the same parent, named like **Mesh_1**, and selects the copies; it is not offered for the root or for inherited components. In an Actor Class, a component that has events (a Collider's **On Begin Overlap**, for example) also lists them under **Events**: pick one to add its event node to the Event Graph and show it. An event the graph already implements is greyed; picking it shows its node. In an Actor Class, drag a component (or the selected components) out of the list onto a graph to add its **Get** node where you drop it, as dragging its variable from the Class panel does; the component keeps its place in the list. Dragging within the list still reorders and attaches. Press Delete to remove the selected components. Use the search field to find a component by name. In an Actor Class, deleting a component that a graph of the Class or of a child Class uses asks you to confirm first. That includes **Get Component Ref**, **Get Component** and **Get First Component of Type** on Self when the component is the last one of the class they ask for.
5. Select a component to edit its transform and settings in the **Inspector**, or move it with the gizmo in the viewport. Right-click or hold the component's header in the **Inspector** for **Copy** and **Paste**, which copies every setting from one component to another of the same kind; see [Actors](actors.md#add-components). A renamed component shows its type after the name, such as **Head (Mesh)**.

Prefab assets do not accept your scripted Actor Component Classes; use an Actor Class for those.

## Prefabs on a Class

A Class whose parent is **Actor** (or a child of it) opens with a **Prefab** tab beside the **Event Graph**, and a **Components** list. Build the components there the same way. A child Class shows its parent's components too; you can edit them but not remove them. See [Classes](../scripting/classes.md).

## Prefab Root and the pivot

The **Prefab Root** row is the actor's origin: the point that sits at the actor's position in a scene. Select it and drag the move or rotate gizmo to move the origin relative to the components. The components stay where they are.

On a Class, selecting **Prefab Root** also shows the **Parent Class** and **Actor Defaults** in the **Inspector**.

## Root Scale

Select **Prefab Root** to see its **Transform** in the **Inspector**, with one **Scale** row (X, Y and Z, with the usual link toggle). It scales the whole prefab about its origin: every component's position and size, in every placed copy, and in every copy [Spawn Actor](../scripting/class/spawn-actor.md) creates from a Class. Dragging the **Prefab Root** with the scale gizmo changes the same value. The **Prefab** viewport shows the components at this scale, while each component's own **Transform** in the **Inspector** keeps the values you authored.

- Each placed copy's own **Scale** multiplies on top. Root Scale is not part of the actor's Scale: **Get Actor Scale** on a copy whose Class has Root Scale 2 and whose own Scale is 1 returns 1.
- A child Class uses its parent's Root Scale until it sets its own; the nearest Class that sets one wins. Values do not multiply down the Class chain. **Reset** on the row brings back the parent's value.
- A component you scaled or moved on a placed copy keeps its own transform: Root Scale changes no longer reach it until you reset it.
- Root Scale applies to the components attached directly to **Prefab Root**; their children follow through their parents. Scaling X, Y and Z by different amounts over a component that is rotated at an angle other than a quarter turn cannot be stored exactly as a component transform, so such a component keeps its size along each of its axes and its nearest rotation instead of being skewed.
- Every axis must be a number other than 0; a negative value mirrors.
- Scene Layer Actor Classes have no Root Scale: their **Prefab Root** is fixed to the frame's pivot.

## Place a prefab

Open a scene, tap **+** in the **Outliner** and find the Prefab or Class on the **Project** page of **Place Actors**. Classes that belong in [Scene Layers](scene-layers.md) appear only when a Scene Layer is open.

## How copies stay in sync

- Editing a prefab updates every placed copy in the open scene and in every open Scene Layer straight away. It is not an edit of that scene or layer: to take it back, undo it in the prefab. Undo and Redo in the prefab, changing a Class's **Parent Class**, closing a prefab without saving (its copies return to the saved prefab) and the prefab's file changing outside the editor update them the same way.
- Removing a component from a prefab removes it from every placed copy. When you bring it back, with Undo in the prefab or by closing the prefab without saving, each copy in an open scene or layer gets its own settings of that component back. If you saved the scene in between, it shows as unsaved: save it again to keep them. A scene that was closed meanwhile still has them in its file.
- Other scenes and Scene Layers update the next time you open them. Their files keep the older copies until you next change and save them.
- **Play** and exported games always use the copies as the prefab is now, even in scenes and layers you have not opened since the prefab changed. Play uses your unsaved prefab edits; an export uses the saved prefab.
- Changing a component's setting on a placed copy makes that setting an override. Later prefab edits no longer change it. A setting that follows the prefab is slightly greyed; an override has its full color and a **Reset** button, which returns it to the prefab's value.
- A placed copy lists its components in the prefab's order, then the ones you added to it. Only those you added can be moved in the **Inspector**; to reorder the others, reorder them in the prefab.
- Components you add to a placed copy stay on that copy. Components you remove from a copy stay removed, even if the prefab still has them.
- A copy written outside the editor, whose components repeat the prefab's components with the same ids and types, is linked to the prefab when you open, play or export it, so nothing is drawn twice. Settings it gives a different value become overrides; the others follow the prefab from then on.
- A copy's name, position, rotation, scale, parent and folder always belong to the copy.
- Changing a prefab's [Root Scale](#root-scale) updates its copies like any other prefab edit.

## Prefabs in scripts

[Spawn Actor](../scripting/class/spawn-actor.md) creates actors from a Class, not from a Prefab asset. If you need to create copies during Play, build the prefab on an Actor Class.

## Related

- [Prefab](../assets/prefab.md)
- [Actors](actors.md)
- [Class](../assets/class.md)
