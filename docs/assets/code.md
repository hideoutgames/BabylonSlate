# Code

A class written in TypeScript (or plain JavaScript) instead of a graph. A Code asset works wherever a [Class](class.md) does: you place it in a Scene, spawn it, pick it in class settings, add it to actors as a component, and graph Classes can extend it. How to write one is in [Classes in Code](../scripting/code.md).

## Create

1. In the **Content Browser**, choose **New Asset > Class > Code**. Like every new asset, it is unsaved until you choose **Save All** or auto-save runs.
2. Enter a **Class Name**. It is the asset's name and the class's name in the code, so it must start with a letter or `_` and hold only letters, digits and `_`.
3. Choose a **Parent**: any engine base a [Class](class.md) can extend (an Actor, an Actor Component, an Object, the Game Instance, a subsystem, a Function Library, a Debug Command, an Editor Utility, a Behaviour Tree task, decorator, service or composite, a Rich Text 2D class or a Custom Easing Curve), or another Code asset.
4. Select **Create**. The new asset opens with the methods that Parent gives a class, each calling its parent's ([what each parent gives you](../scripting/code.md#what-each-parent-gives-you)).

To extend a Code asset, right-click or long-press it and choose **Create Child Code**, or **Create Child Class** for a graph Class.

## Editor

Double-tap the asset to open it.

- **Code** holds the source. Edits apply when you pause typing, when you leave the editor and when you save; each is one Undo step. Problems in the source show in a list under the code, with their line and column; tap one to go to its line. An error stops the class running in **Play**; a warning does not. A warning that `extends` names another class than the Parent has an **Update** button that writes the Parent's name.
- **Inspector** holds the settings the code does not.

## Settings

| Setting | Description |
| --- | --- |
| Class Name | The default class's name in the source. Changing it renames the class in the code; the asset keeps its own name. |
| Parent | What the class extends. Changing it also changes the `extends` in the code and nothing else: methods stay as they are, and ones the new Parent never calls show as problems ([after changing the Parent](../scripting/code.md#after-changing-the-parent)). |
| Tick Enabled | Whether `tick` runs. Default on. |
| Tick Interval | Seconds of game time between ticks; 0 ticks every frame. Each tick runs on the first frame at or past its interval, with `deltaSeconds` the time since the last one. |
| Defaults | One row per class field with a starting value. A value set here replaces the one in the code; **Reset** returns to the code's value. |

## Notes

- A Code asset's class is identified by the asset, not by the name in the code. Renaming the asset does not change its own source, but it updates the `extends` of Code assets that extend it.
- A Code asset cannot extend a graph Class; a graph Class can extend a Code asset.
- Code runs only in a [trusted project](../scripting/code.md#trusted-projects), and importing one lists its source first ([Importing Assets](../editor/importing.md#assets-with-scripts)).
- Packaged games carry the compiled JavaScript, never TypeScript, and download no code.

## Related

- [Classes in Code](../scripting/code.md)
- [Code Component](../components/code-component.md)
- [Class](class.md)
