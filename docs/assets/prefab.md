---
asset: Prefab
---

# Prefab

A reusable set of components without logic. Lighter than an Actor [Class](class.md): no graph, events, variables or tick.

## Create

In the **Content Browser**, choose **New Asset > World > Prefab**. A new Prefab holds one Box mesh, or nothing if the open Scene is 2D.

Or select one or more Models, right-click one and choose **Create Prefab**: one Prefab holds a Mesh component for each Model. See [Create from assets](../editor/content-browser.md#create-from-assets).

## Editor

Double-tap a Prefab to open it.

- **Prefab**: a viewport that previews the components. Select one to move it with the gizmo.
- **Components**: the component tree, with a search field. **+** adds a part to the selected component. The **…** menu on a selected row (or right-click or long-press any row) offers **Add Child Component…**, **Rename**, **Duplicate** and **Delete** (**Delete Selected** with several selected); Duplicate and Delete act on the selected components ([details](../scenes/prefabs.md)). The **Prefab Root** row's menu offers **Add Component…**. In an Actor Class, a component with events also has **Events** ([details](../scenes/prefabs.md)). Drag a component onto another to attach it.
- **Inspector**: the selected component's transform and settings. With several components selected, it shows the settings they all have and an edit changes each of them ([multi-selection](../start/editor-tour.md#scene-panels)).

The **Prefab Root** row is the actor's origin: the point that sits at the actor's position in a Scene. Select it and drag the gizmo to move the origin relative to the components. Its **Scale** in the **Inspector**, or the scale gizmo, scales the whole Prefab in every placed copy ([Root Scale](../scenes/prefabs.md#root-scale)).

## Notes

- Place a Prefab from the **Project** page of **Place Actors**. Editing the Prefab updates every placed copy.
- Prefabs do not accept your scripted Actor Component classes. Use an Actor Class for those.
- [Spawn Actor](../scripting/class/spawn-actor.md) creates actors from a Class, not from a Prefab.

## Related

- [Prefabs](../scenes/prefabs.md)
- [Actors](../scenes/actors.md)
- [Class](class.md)
