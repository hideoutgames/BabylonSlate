# Undo and Saving

Each document keeps its own Undo history. Save All writes every change, new assets included, and auto-save does the same for you every 2 minutes.

## Undo and Redo

| Action | Toolbar | Keyboard |
| --- | --- | --- |
| Undo | **Undo** | <kbd>Mod</kbd>+<kbd>Z</kbd> |
| Redo | **Redo** | <kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Mod</kbd>+<kbd>Y</kbd> |

- Undo and Redo act on the active document only. Switching tabs switches history.
- Dragging a gizmo, even across several selected actors, is one Undo step.
- Dragging a slider or a number field's handle in the **Inspector** or an asset editor is one Undo step, from the value where the drag began to the value where it ended. A drag that ends where it began adds no step.
- On a focused slider, each arrow key press is one Undo step, and holding a key down is one step.
- Undo history is not saved with the project.
- Edits brought back by [recovery](#recovery-after-a-crash) cannot be undone.
- A document is unsaved only while it differs from its saved file: undoing back to where you saved, or typing the saved value back in, clears its asterisk. The same goes for **Project Settings**.
- Placed instances of a Class or Prefab follow it in every open Scene and Scene Layer. Editing the Class, or undoing that edit, updates them without adding an Undo step to the Scene or marking it unsaved; Undo in the Scene leaves them in step with the Class. The Scene's file keeps the copies it was last saved with until you next save an edit of that Scene, and opening it, **Play** and export always use the Class as it is now.
- Deleting an Enum member or a Structure field that other assets use is one Undo step of the Enum's or Structure's tab, and undoing it puts the values in those assets back too ([Undo a delete](../scripting/structures-and-enums.md#undo-a-delete)).
- In a **Tilemap**, each brush stroke is one Undo step, and a layer's **Layer Name** changes once, when you press <kbd>Enter</kbd> or leave the field.

Set limits in **Engine Settings > Undo and Saving**:

| Setting | Description |
| --- | --- |
| Undo History Length | Maximum Undo steps per document. Default 50, up to 1000. A lower limit drops the oldest steps of open documents when you leave the field. |
| Undo Memory Limit (MiB) | Memory each document's history may use. Default 16, from 1 to 1024. |

An edit larger than the memory limit still applies, but a **Can't Be Undone** notice appears and that document's earlier history is cleared.

## What Undo does not cover

These actions change files or settings directly and cannot be undone:

- Content Browser operations: new assets, new folders, imports, rename, move, copy and delete. Delete asks you to confirm first. When a rename, a delete or an import changes an open document, such as clearing its reference to a deleted asset or adding an MSDF atlas to a Font, that document's earlier Undo history is cleared, so Undo can't bring the old state back. So is the history of any other document, open or recently closed, that still holds the deleted asset or the Class's old name. Unsaved edits stay.
- Choosing another **Parent Class** for a Class, removing a clip from an Audio asset, and generating, importing or removing a Font's MSDF atlas. They change the asset's file at once, and its earlier Undo history is cleared when it no longer fits.
- Changes in **Project Settings** and **Engine Settings**.
- Deleting a plugin, an extension or a preview save.

## Save All

Choose **Save All** in the toolbar or press <kbd>Mod</kbd>+<kbd>S</kbd>. It saves every changed document, every new asset not saved yet, and the project settings. A dot on the button means something is unsaved. A value you are still typing in a field is saved too, with the caret still in it: an **Inspector** row, a default on a graph node, a name you are renaming, a **Math Expression** formula or a **Data Table** cell. Nothing is left unsaved when you then click away. A value the field would refuse, such as a name already in use or text that is not a number, is not saved: the field keeps it, or gives back its last value, as it does when you click away. Closing a tab, closing the project and leaving the page also count what you are typing, so their prompts list it.

If a save fails partway, for example because the device is out of storage space, the documents saved before the failure stay saved and the rest stay unsaved; a full device says **There is not enough storage space on this device**. Free some space, then choose **Save All** again. A new asset whose file can't be written is listed in **Save Failed** with the reason; it stays in the editor, unsaved, until a later **Save All** or auto-save writes it. An asset you rename or move while **Save All** is still writing can be left out too: **Save Failed** names it, it stays unsaved in its tab, and the next **Save All** or auto-save writes it where it is now.

The status bar shows the state: **All Changes Saved**, **2 Unsaved Documents**, **1 Unsaved Asset**, **Unsaved Project Changes**, **Unrecovered Edits** or **Auto-Saving…**. A dot in front of it means something is unsaved or unrecovered. With [Source Control](../projects/source-control.md) in Integrated mode, a short **Saved** stands for **All Changes Saved**. An asterisk marks unsaved documents in the **Open Documents** menu.

## New assets are unsaved until you save

An asset you create in the [Content Browser](content-browser.md) (**New Asset**, a **Create** item in the asset menu) or with **Create New** in an asset picker opens in a tab at once and is not written to the project folder yet. A Scene made with **Create New** opens only when no other Scene is open, because it would close that one. It works everywhere in the editor straight away: edit it, pick it in other assets, play with it, rename, move, duplicate or delete it. **Save All** writes it, and so does the next auto-save.

- An asterisk (**\***) after an asset's name in the Content Browser means it is unsaved: a new asset not saved yet, or an asset with unsaved changes in an open tab.
- Source control and other apps see a new asset only once it is saved.
- Imported files and new folders are written straight away.
- Deleting an unsaved new asset removes it; nothing was ever written.

## Auto-save

Haptic saves automatically 2 minutes after your first unsaved change, so you lose at most a couple of minutes of work. Auto-save does what **Save All** does: it saves your edits and writes the new assets you have not saved yet, with their latest changes. When it finishes, the asterisks clear and the status bar shows **All Changes Saved**, as after **Save All**. Edits you make while it waits don't restart the countdown.

Auto-save is an Engine Setting: it applies to every project you open on this device. Change the wait with **Engine Settings > Undo and Saving > Auto-Save Interval** (1 to 60 minutes, default 2); a new value starts a new countdown in the open project straight away. To save only when you choose **Save All**, turn off **Auto-Save** in the same section: nothing is written on its own, new assets included, and the prompts below still list your unsaved work. Turning it on again starts a new countdown if anything is unsaved.

If an auto-save fails or pauses, the status bar shows **Auto-Save Failed — Use Save All**. Choose **Save All** to save your changes yourself and see what could not be written. A new asset that auto-save could not write stays unsaved, and the next auto-save tries it again. Auto-save skips a file someone else has locked with source control, without asking; **Save All** tells you about it ([Source Control](../projects/source-control.md#working-with-locks)).

**Compile on Save** (on by default, in **Project Settings > General**) compiles your scripts each time you save, with **Save All** or auto-save, and shows the problems of every open graph: scripts, Animation Graphs, Behaviour Trees, Materials, Particle Graphs and the graphs of extensions. A save never builds a Material's or Particle Graph's Preview; it shows what the last build found if nothing changed since. With it off, saving shows no new problems; choose **Compile** or **Play** to see them ([Compile and play](../scripting/index.md#compile-and-play)).

Auto-save pauses while the **Unsaved Documents** prompt is open, so **Discard** drops what the prompt lists. It starts a new interval when you choose **Cancel**.

When you start **Play** with unsaved changes, **Play Without Saving** runs your current edits without saving them first. Auto-save can still save them later. It waits while **Play** or **Preview Build** runs, and starts a new interval once you are back in the editor.

## Closing with unsaved changes

Closing a tab, closing the project or opening another scene while something is unsaved opens **Unsaved Documents**. When you close the project or open another one, it also lists new assets you have not saved:

- **Save All** saves, then continues. If the save fails, the window stays open and says why.
- **Discard** drops the unsaved changes and continues. Discarding when the project closes removes unsaved new assets entirely.
- **Cancel** keeps everything open.

Closing the tab of an unsaved new asset and choosing **Discard** drops only the edits in that tab: the new asset stays in the Content Browser, still unsaved, until you save it, delete it or discard it when the project closes.

Reloading or closing the browser window while anything is unsaved, new assets included, asks you to confirm first. **Play**, **Preview Build**, **Packaging** and source control actions that need your work saved list new assets with your other unsaved changes.

While a Simulation runs, or while Play is stopped at a breakpoint or error ([Stop in Play](../debugging/index.md#stop-in-play)), Scenes and documents with unsaved changes cannot close. Closing the scene a Simulation runs in ends the Simulation first. **Could Not Close Documents** says why, and the other tabs still close. Stop the session, then close them.

## Recovery after a crash

Haptic records your edits as you work. If the app closes before you save, you can get them back:

- In the Project Browser, **Recover Previous Session?** offers **Recover** and **Dismiss**.
- In the editor, **Recover Unsaved Edits?** opens before you can edit and offers **Recover Edits** and **Discard**. It lists the documents it can restore edits to, by name. Edits to saved assets are restored; assets created but never saved are not. Until you choose, nothing is saved, auto-save included; saving resumes as soon as you do.

Recovered edits are replayed onto your saved files. If a document changed after the project opened (for example, you edited it before choosing), **Replace Changes Since Opening?** lists it: **Recover Edits** replaces those changes with the recovered edits, and **Cancel** goes back to the choice. A document saved since the project opened can't be recovered, and its edits from the last session are discarded. Edits to a document whose file was deleted since, for example by a pull or another app, can't be recovered either: **Recover Edits** discards them, and you are not asked about them again.

If the edits the last session recorded can't be read, the project still opens and **Unsaved Edits Could Not Be Read** tells you they were discarded. Your saved files are unchanged.

Recovered edits are unsaved until you choose **Save All**, and they cannot be undone. A new asset that was never saved is not recovered.

If the device runs out of storage space, Haptic stops recording edits for recovery: a **Crash Recovery Paused — Use Save All** notice appears (on phones too), and the status bar keeps showing it. Edits made from then on can't be recovered after a crash. Free some space and choose **Save All**: once everything is saved, recording starts again.

## Files changed outside Haptic

When you return to Haptic after another app changed the project's files, for example after a Git pull, Haptic checks for changes:

| Prompt | When | Choices |
| --- | --- | --- |
| Reload Project | Many files or `project.json` changed | **Reload Project** or **Keep Open** |
| File Changed on Disk | A document with unsaved edits changed | **Reload From Disk** (loses your edits) or **Keep Edits** |
| Reload From Disk | Open documents without unsaved edits changed | **Reload From Disk** or **Keep Open** |

**Reload Project** reads the project and every open document without unsaved edits again. Documents with unsaved edits stay as they are; unsaved Project Settings are lost. If the file of a document with unsaved edits changed, **File Changed on Disk** asks about it next. If the project can't be read, for example because `project.json` is damaged, nothing changes and the prompt stays open with the reason: repair the file and choose **Reload Project** again.

When documents with and without unsaved edits changed together, **File Changed on Disk** asks about the unsaved ones first, then **Reload From Disk** asks about the rest. Files that change while a prompt is open are added to it.

Auto-save waits while one of these prompts is open, so it never writes over the files the prompt asks about. A new countdown starts once you answer.

Changes Haptic makes itself never prompt: saving, reparenting a Class, creating, importing (any number of files), duplicating, copying, moving or deleting assets and folders in the Content Browser, baking a Scene, and enabling, disabling, importing or deleting a plugin or extension. One exception: when you import a plugin or extension over the one the project has, **File Changed on Disk** asks about its open documents with unsaved edits. Plugins and extensions Haptic loads from outside your project folder, such as the ones that come with Haptic, are not part of this check.
