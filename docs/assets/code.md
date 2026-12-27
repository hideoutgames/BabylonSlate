---
asset: Code
---

# Code

A class written in TypeScript (or plain JavaScript, with `override` on each method that replaces a parent's) instead of a graph. A Code asset works wherever a [Class](class.md) does: you place it in a Scene, spawn it, pick it in class settings, add it to actors as a component, and graph Classes can extend it. How to write one is in [Classes in Code](../scripting/code.md).

## Create

1. In the **Content Browser**, choose **New Asset > Class > Code**. Like every new asset, it is unsaved until you choose **Save All** or auto-save runs.
2. Enter a **Class Name**. It is the asset's name. The class in the new code is named after the asset's file name ([Asset names](../editor/content-browser.md#asset-names)): `Sliding Door` declares `Sliding_Door`, a name that starts with a digit gets a leading `_`, so `2D Door` declares `_2D_Door`, and a name with letters outside plain letters gets its class name from its plain part and a short code, so `勇者 Door` declares `Door_4a3e6b`.
3. Choose a **Parent**: an engine base a [Class](class.md) can extend (an Actor or a default actor class, a Scene Layer Actor, an Actor Component, an Object, the Game Instance, a subsystem, a Function Library, a Debug Command, an Editor Utility Object or Editor Function Library, a Behaviour Tree task, decorator, service or composite, a Rich Text 2D class or a Custom Easing Curve), or another Code asset. The 2D default actor classes, such as **2D Text Actor**, are for Class assets only.
4. Select **Create**. The new asset opens with a constructor and the methods that Parent gives a class, each calling its parent's ([what each parent gives you](../scripting/code.md#what-each-parent-gives-you)).

The Class Name and Parent you choose here are only written into the new code. After that, the code is the class: its name is the name after `class`, and its parent is whatever `extends` names.

To extend a Code asset, right-click or long-press it and choose **Create Child Code**, or **Create Child Class** for a graph Class.

## Files

A Code asset is two files side by side in its folder, shown as one asset everywhere in the editor:

- `<Name>.code.hasset` identifies the asset. You never edit it: Haptic keeps in it what other assets need to know about the class, such as its parent, read from the code each time you save.
- `<Name>.ts` holds the source, and nothing else. It is the only copy of the code: you can open it in any code editor.

Renaming, moving, duplicating and deleting the asset does the same to both files, and **Source Control** treats them as one asset. Phones, tablets and computers open the same files, so a project edited on one works on the others.

If the `.ts` file is missing, the asset shows **Compile Error** in the **Content Browser**, **Play** reports it, and the Code tab says which file is missing, with **Create From Template**, which writes a new `.ts` from the template at once. Until then, **Show References** and packaging keep the assets the code loaded when it was last saved. A `.ts` file without a `.code.hasset` beside it is not an asset and is left alone.

## External editing

You can edit the `.ts` in any code editor while Haptic is open ([Edit in an external editor](../scripting/code.md#edit-in-an-external-editor)).

- The assets the code loads are always the ones the file names now: **Show References**, **Play** and packaging follow your editor's saves, also when you rename, move, duplicate or copy the asset, or move its folder, before Haptic has looked at the change. Packaging also takes the classes and Script Interfaces the code names from the file; after an edit in another editor, save the asset in Haptic for **Show References** and **Play** to follow those too.
- Haptic never writes over a save from your editor. If your editor saves the file while Haptic is saving the asset, Haptic keeps your editor's file, the Code tab keeps your edits unsaved, and Haptic asks whether to **Reload From Disk** or **Keep Edits**. The other assets in the same **Save All** still save.

## Editor

Double-tap the asset to open it. The tab is the code editor itself: it has no windows to arrange and no Inspector, because everything about the class is in its code.

- Edits apply when you pause typing, when you leave the editor and when you save; each is one Undo step.
- Problems in the source show in a list under the code, with their line and column; tap one to go to its line. An error stops the class running in **Play**; a warning does not.
- The code is colored like JetBrains Rider's default schemes: Rider Dark on dark themes and Rider Light on light ones. Keywords, strings, escapes, numbers, comments, types, functions and properties each have a color; `Engine`, its categories and `Math` take the type color. The bracket next to the cursor and its partner are highlighted. Change the colors in the **Code** group of the editor [theme](../editor/settings.md#theme).
- Typing a name suggests `Engine` and `Math` along with the keywords and names in the code; after `Engine.` come its categories.
- In the desktop app, **Open in External Editor** at the top right of the tab opens the `.ts` file in your computer's default editor for it; the asset's context menu in the **Content Browser** has it too. See [Edit in an external editor](../scripting/code.md#edit-in-an-external-editor).

## In the code

| What | Where |
| --- | --- |
| Class name | `export default class Name`. Other Code classes extend it by this name. |
| Parent | `extends Parent`: an engine base, or another Code class by its class name. Changing it reparents the class when you save ([after changing the Parent](../scripting/code.md#after-changing-the-parent)). |
| Tick | `this.tickEnabled` and `this.tickInterval`, and `this.tickOnPause` for an actor or the Game Instance, set in the constructor ([Tick](../scripting/code.md#tick)). |
| Overridden methods | Marked `override`, as in `override beginPlay() { super.beginPlay(); }`; the constructor is not ([override](../scripting/code.md#override)). |
| Starting values | Each field's initialiser. A placed actor or a [Code Component](../components/code-component.md) can override a value for itself in the scene's **Inspector**; **Reset** returns to the code's value. |

## Notes

- Renaming the asset file changes neither its code nor the code of classes that extend it: they name its class, not its file.
- Two Code classes with the same class name cannot be used as a parent: `extends` naming one is an error that lists both. A class cannot be named like an engine class.
- A Code asset cannot extend a graph Class; a graph Class can extend a Code asset.
- Code runs only in a [trusted project](../scripting/code.md#trusted-projects), and importing one lists its source first ([Importing Assets](../editor/importing.md#assets-with-scripts)).
- Packaged games carry the compiled JavaScript, never TypeScript, and download no code.

## Related

- [Classes in Code](../scripting/code.md)
- [Code Component](../components/code-component.md)
- [Class](class.md)
