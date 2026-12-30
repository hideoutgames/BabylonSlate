---
component: 2DNamedSlotComponent
---

# 2D Named Slot

Marks a place in a Scene Layer Actor Class where each placed instance puts its own content, as a Named Slot does in Unreal's UMG.

## Add it

Open a Scene Layer Actor Class and choose **Add Component > Layout > 2D Named Slot**, usually beneath a box that lays out the Class, such as a 2D Vertical Box under a title. Give it a **Slot Name** that says what goes there, such as `Content` or `Footer`.

On a plain actor in a Scene Layer it holds its children as a [2D Overlay Box](2d-overlay-box.md) does.

## Fill it on an instance

1. Place the Class in a Scene Layer.
2. Add an actor and drop it onto the instance in the **Outliner**. It goes where the Class's other children would: into the Class's box, or its rectangle.
3. In the actor's **Inspector**, under **Layout**, choose the Named Slot in the **Slot** row. The actor moves into the slot, and its other Slot rows become those of an Overlay Box.

The **Slot** row lists **Default** and each Slot Name, in the order of the Class's components. It shows only when the parent actor has at least one Named Slot. If the Class no longer has a slot of the chosen name, the row shows **Missing:** and the name, and the actor goes where Default puts it until you choose again.

Each placed instance fills its slots with its own children, so one Class can frame different content in every place you use it.

## Settings

| Setting | Description |
| --- | --- |
| Slot Name | The name a child chooses in its **Slot** row. Names are compared exactly, capitals and spaces included. An empty name takes no children. Default `Content`. |
| Content Padding | Space between the slot's edge and what it holds, in pixels. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether what runs past the slot is drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the slot and everything it holds, from 0 (invisible) to 1 (default) ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- A Named Slot is always the size of what it holds plus its Content Padding; it has no Width or Height. Empty, it is 0 × 0 and takes no room in its box. Selected in the editor, an empty one still shows a 24-pixel outline. Nothing of it draws in the game.
- What it holds overlaps in one area, each child at the slot's top-left unless its Slot rows say otherwise ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).
- Components you attach beneath the slot in the Class are its default content: an instance's children join them rather than replace them.
- If two Named Slots in a Class share a name, content for that name goes into the first one, and the Class shows a warning.
- An instance placed in another instance's Named Slot keeps its own slots, so slots nest.
- The slot's **Render Transform** moves, turns and scales what it holds with it ([Render Transform](../scenes/scene-layers.md#render-transform)).
- A Hidden or Collapsed Named Slot hides what it holds, as any container does ([Visibility](../scenes/scene-layers.md#visibility)).
- Scripts read the name with the component's **Slot Name** variable, read which slot an actor asks for with [Get Layout Slot](../scripting/class/get-layout-slot.md), and move an actor, including one spawned while the game runs, with [Set Slot Name](../scripting/class/set-slot-name.md).
- **Wrap With** and **Replace With** do not offer Named Slot.

## Related

- [Scene Layers](../scenes/scene-layers.md#scene-layer-actor-classes)
- [2D Overlay Box](2d-overlay-box.md)
- [2D Vertical Box](2d-vertical-box.md)
