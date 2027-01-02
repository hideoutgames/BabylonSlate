# Save Games

A Save Game stores a player's progress, such as coins or the last checkpoint, in local save slots and restores it later.

## Set up a Save Game

1. In the **Content Browser**, choose **New Asset > Scripting > Save Game**. It opens at once.
2. In **Fields**, choose **Add Field**, pick the field's type, then type its name.
3. In the **Inspector**, set its **Container** (**Single**, **Array** or **Map**) and **Default Value**. You can change its **Type** there too.
4. Under **Save Setup**, choose **Use as Project Default**. You can also pick it in **Project Settings > Save Games > Default Definition**.
5. Optionally change **Default Slot** and **Default Profile**. Use profiles to keep several players' saves apart, and slots for manual saves. Keep the names short and not empty: **Project Settings > Save Games** marks a **Default Slot** or **Default Profile** that a save cannot store.

Fields can be Bool, Int, Float, String, Tag, TagContainer, Enum, Vector2, Vector3, Vector4, Rotator, Quaternion, Color, Palette Color, Transform, Actor Reference, Class Reference, Asset Reference or Structure, as one value, an Array or a Map. A Map field's **Get Save** node returns a Map, and **Set Save** takes one. A Structure field holds any Structure without object references, such as an **Int Range** or a **Float Curve** ([Curves and ranges](curves-and-ranges.md)), Map fields included; choose it under **Structure**. An Enum field holds one member of the Enum you choose under **Enum**. To keep the fields in one place, a Save Game can take them from a [Data Definition](../assets/save-game.md#fields-from-a-data-definition). Renaming a field keeps existing saves working. When an older save loads, fields it does not have get their default value.

## Save and load

When a Save Game is the project default, **Add Node** lists a **Get Save** and **Set Save** node for each of its fields, such as **Get Save Coins**. These nodes follow their field: renaming it renames them, and changing its type or container changes their pin. A node whose field you delete shows an error in **Compiler Results** until you delete or replace it, and export stops while one remains.

A typical setup, in your [Game Instance](game-instance.md) class:

1. Connect [Event On First Scene Loaded](class/event-on-first-scene-loaded.md) to [Load Game](class/load-game.md).
2. On **Failed**, check **Error Code**. `missing` means there is no save yet: call [New Game](class/new-game.md). Any other code means the save cannot be used: show **Error Message**.
3. During play, update fields with the **Set Save** nodes and call [Save Game](class/save-game.md) at checkpoints. Save Game stores the field values as they are when the node runs: a **Set Save** after it, even in the same frame, goes into the next save. Actors' saved state is taken at the end of that frame.
4. Read progress with the **Get Save** nodes.

A load takes a few frames, and the first scene does not wait for it: a menu that reads a **Get Save** node in its Event Begin Play can still show the default value. Set what the menu shows from [Event On Game Loaded](class/event-on-game-loaded.md) in the Game Instance, or create the menu from Load Game's **Completed** and **Failed** pins.

In a class written in code, use the `Engine.SaveGame` functions instead ([Save games in code](code.md#save-games-in-code)).

Leave **Slot** and **Profile** empty to use the defaults. Other nodes: [List Saves](class/list-saves.md), [Delete Save](class/delete-save.md), [Get Save Data](class/get-save-data.md), [Get Save Field](class/get-save-field.md) and [Set Save Field](class/set-save-field.md).

Save at checkpoints after meaningful progress. You can also save in [Event On End](class/event-on-end.md), which runs when the game quits. Closing or switching away from the app is not a reliable moment to finish a save.

## Errors

| Error Code | Meaning |
| --- | --- |
| `missing` | No save exists in that slot. Offer a new game. |
| `corrupt` | The stored save is damaged. Keep it, and offer to delete it with **Delete Save**. |
| `incompatible` | This build cannot load the save: it was made by another project or Save Game, by a higher **Schema Version**, or a saved value no longer fits its field's type and no migration converts it. A missing or failed migration step gives it too. |
| `storage-full` | The device rejected the write. The previous save is kept. |
| `unavailable` | Save storage cannot be used on this device, or the Startup Scene has not finished loading yet. |
| `invalid` | The request or a field value is not valid. |
| `apply-failed` | The save was valid but could not be restored to the game. |

A failed save keeps the last valid save, and a failed load leaves the game as it was. Loading never changes a stored save: only **Save Game** (and **Import Save** in the editor) writes one.

Save Game does not replace a save this build cannot load. If a slot holds a save that gives `incompatible`, such as an older save whose values no migration converts, saving to that slot fails with `incompatible` too, and the slot keeps that save until you remove it with [Delete Save](class/delete-save.md). To let the player start over, delete the save first, then save.

A **Set Save** node given a value its field cannot hold, such as text for an Int field (possible from **Code** or a [Set Save Field](class/set-save-field.md) node typed for another field), keeps the field's value and reports an error at the node; the rest of the graph still runs.

## Save actors

To save an actor's position and selected variables, add a [Save Game](../components/save-game.md) component to it (**Add Component > General > Save Game**) and pick what to save. A moving physics body saves where its last physics step left it, not the pose drawn between steps. An actor starts at rest where a load or [New Game](class/new-game.md) puts it; its speed is not saved. Actors spawned during play are saved too, and a load creates them again. If your game spawns such an actor itself in every session, give it the same ID each time with [Register Save Actor](class/register-save-actor.md), so that a load restores that one instead of replacing it. [Event On Game Loaded](class/event-on-game-loaded.md) runs on the Game Instance and Game Subsystems after a load has restored them. An actor that the load makes runs its [Event Begin Play](class/event-begin-play.md) ([Begin Play after a load](#begin-play-after-a-load)). To let an actor that is still there react to a load, bind it to an [Event Dispatcher](event-dispatchers.md) that the Game Instance calls from On Game Loaded.

Saved actors belong to the scene that is active when you save, and a load restores them only in that scene. In any other scene it loads the fields alone ([Games with several levels](#games-with-several-levels)). Actors in Scene Layers are not saved, and actors in streamed scenes only [with the whole scene](#save-streamed-scenes). Store progress that spans scenes in Save Game fields.

A saved variable that names an actor or component destroyed since is saved as empty, and so is an Actor Reference field that names an actor destroyed since or left behind in another scene. A saved variable that names an actor spawned during play without a Save Game component, or in a streamed Scene or a Scene Layer, or a component of it, is saved as empty too: the save does not hold that actor, so no load could find it again. The same goes for the effects of [Spawn Particles at Location](class/spawn-particles-at-location.md) and [Spawn Particles Attached](class/spawn-particles-attached.md). A spawned actor whose Save Game component was removed is left out of saved variables and of Actor Reference fields alike. An actor whose parent was destroyed, or is one the save does not hold, is saved without a parent, where it stands. When a save leaves out an actor that is still there, the **Preview Session Report** warns once for each variable or field, and once for each actor saved without its parent.

A save does not hold the bone an actor is attached to ([Attach to Bone](class/attach-to-bone.md)). An actor on a bone of an actor the save does not hold is saved at the place of that actor. One whose holder is saved keeps its parent, but after a load in a new session it stands at the holder's origin until you attach it again.

A save does not hold what a script changed on one of the engine's own components either, such as a Light's **Intensity**, what a [Cable](../components/cable.md)'s **Set Attach End to** attached it to or the mesh from a [Deformer](../components/deformer.md)'s **Set Target Mesh**. On an actor that is still there, a load leaves these as they are at that moment. In a new session, and on a spawned actor that the load creates again, they start as you set them in the editor. Set them again from [Event On Game Loaded](class/event-on-game-loaded.md). A saved variable of the actor's Class can keep what you need for it, such as the actor the Cable was attached to.

Saved games keep an actor's variable values when you rename the variable in its Class. When you change the Class after saving:

- A saved value whose variable you deleted is ignored. The load succeeds and reports it once as a warning in the **Preview Session Report**.
- A saved value the variable's new type cannot hold, such as text after you change the variable to an Int, is not restored: the variable takes its default value, and the load reports it.
- A variable you add, or select after saving, keeps its current value when an older save loads.
- A Structure value in a save (a variable's or a Save Game field's) keeps loading after you change the Structure: a renamed field keeps its value, a deleted field's value is ignored and reported, a field whose new type cannot hold its saved value takes its default and is reported, and an added field takes its default.
- If you turn off a variable's checkbox in the Save Game component after saving, older saves that hold its value still load: that value is ignored, and the load reports it once, as for a deleted variable.

A save also loads after you change the level it was made in. The load restores the rest, leaves out what the Scene no longer has, and warns once for each in the **Preview Session Report**:

- The state of a saved actor that you deleted from the Scene, or whose Save Game component you removed, is ignored. An actor without the component stays as it is.
- A saved variable or an Actor Reference field that names a deleted actor is empty, and so is a saved variable that names a deleted component. In an array or a Map only that entry is empty.
- An actor that was attached to a deleted actor has no parent. It stands where it stood when that parent's place is in the save too, and otherwise where the Scene has it.
- With **Save Transform** turned off since, the saved position is ignored.
- An actor that a script had spawned is left out when the game no longer has its Class: you deleted it, or nothing in the game refers to it any more, so an [exported game](../publishing/index.md) would not contain it. **Play** counts such a Class as gone too. One warning counts the actors of each Class.
- An actor placed in the Scene keeps its current state when it is of another Class than in the save. If the game has destroyed it before the load, it stays destroyed. A saved variable of a Class that the actor no longer is becomes empty, in an array, a Map and the fields of a Structure too; one of type Actor still names it.
- An actor whose saved parent is attached to it now keeps the parent and the place it has.

Classes that have not loaded yet are no problem: **Load Game** loads what the spawned actors of the save need before it restores them. Only a Class that the game has and cannot load or spawn, for example because its code has an error, stops the load with `incompatible`. The error message names the Class and the reason. Nothing is restored then, and the game stays as it is.

## Save streamed scenes

A save holds every [streamed scene](../scenes/streaming.md) whose Scene Streaming actor has [Persistent State](../scenes/streaming.md#keep-a-scene-as-it-was) on, whether it is loaded or not: what moved or changed in it, what is gone and what was spawned there. Its actors need no Save Game component. Streamed scenes with **Persistent State** off are not saved, and a load leaves them as they are.

[Load Game](class/load-game.md) works in this order:

1. It gets the files of the streamed scenes that it is going to load. If one cannot be read, the load fails and the game stays as it was.
2. It restores the fields and the saved actors of the main scene.
3. It removes each loaded scene with **Persistent State**, without **Event On Actor Destroyed**. Then it loads them again, and the ones that were loaded when you saved, as the save has them. One that the save knows nothing of loads fresh.
4. The game stands still until they have loaded, so a player who stood in one does not fall. Then their [Event Begin Play](class/event-begin-play.md) and [Event On State Restored](class/event-on-state-restored.md) run, then [Event On Game Loaded](class/event-on-game-loaded.md) and **Completed**.

A scene that was loaded neither when you saved nor when you load stays away, and is as it was saved once the game loads it. A scene that fails to load in step 3 is reported once as a warning, and the rest of the load goes on.

- A save made in another main scene restores no streamed scenes.
- A streamed scene inside another one is saved only when both have **Persistent State** on. If only the outer one has it on, a load removes the inner one with it, and loads it again fresh if it was loaded. If only the inner one has it on, a load leaves both as they are.
- If a script turned **Persistent State** on or chose the **Target Scene**, a load sets that again for the scenes it brings back.
- The Portals of such a scene lead where they led when you saved.
- A Scene Streaming actor that you spawned needs a **Save Game** component, or its scenes are not saved.
- A saved variable of an actor in the main scene that names an actor in such a streamed scene is empty after a load. Find the actor again in **Event On Game Loaded**. A variable of an actor in the streamed scene that names one in the main scene comes back, if the save holds that one or the scene has it from the start.
- Run **Load Game** from the main scene or the Game Instance. An actor in a streamed scene that the load replaces never gets to **Completed**.

When you change such a scene after saving, the save still loads. An actor, component or variable that is gone, a variable of another type and an actor of another Class are skipped, with one warning for the scene. What had not changed when you saved is as the scene has it now.

## Begin Play after a load

Every actor that **Load Game** makes runs its [Event Begin Play](class/event-begin-play.md): a spawned actor of the save, and a placed one that your game had destroyed. An actor that is there already does not run it again. [Is Loading](class/is-loading.md) runs **True** in it.

- **The saved values are there first.** A Begin Play that picks a color by the saved **Team** sees the team of the save.
- **They are put back afterwards.** Once all of these actors have begun play, every actor of the save and every Save Game field has its saved value again, also where a Begin Play changed it. So an enemy that fills up its **Health** in Begin Play comes back with the health it was saved with, and a count that each enemy adds itself to stays right. What is not saved keeps what Begin Play made of it. Past a [Delay](class/delay.md) in Begin Play, a graph writes what it likes.
- **Event On Game Loaded** runs after that.
- To leave it out for a Class, turn **Begin Play on Load** off in its [Actor Defaults](events.md#actor-defaults). Its actors then come back with their saved values alone.

[New Game](class/new-game.md) runs no **Event Begin Play**.

## Actors that spawn others

An actor that spawns another one in its [Event Begin Play](class/event-begin-play.md) can put [Is Loading](class/is-loading.md) in between:

1. Connect **Event Begin Play** to **Is Loading**.
2. Connect its **False** output to [Spawn Actor](class/spawn-actor.md).

Then the actor spawns it in the ordinary course of the game, and not in the Begin Play that a load runs. Leave **True** empty, or use it for what has to happen after a load only.

If the spawned actor has a [Save Game](../components/save-game.md) component, a load never leaves two of them, with **Is Loading** or without: the save holds that actor, so one that a Begin Play spawned, before the load or during it, is removed without its [Event On Actor Destroyed](class/event-on-actor-destroyed.md). Save the variable that names it too, and it names the one of the save.

Without the component, the save does not know the spawned actor. An actor that the load makes spawns it again, which is what you want for a weapon that is the same each time: connect it to **True** as well, or leave **Is Loading** out. Two things to watch:

- **Leave the variable that names it out of the save.** A save cannot name such an actor, so it stores the variable as empty. After a load that empty value replaces what **Event Begin Play** set: the weapon is there, but its owner no longer knows it. Untick the variable in the owner's Save Game component, and it keeps the new one.
- **Spawn it at once.** What is spawned after a [Delay](class/delay.md), or only once its class has loaded, comes after the saved values are back. An actor with a Save Game component spawned that late stays beside the one of the save. Keep **Preload Class** on in **Spawn Actor**, and use **Is Loading** in front of a Delay.

[New Game](class/new-game.md) removes the spawned actors with the component and runs no **Event Begin Play**, so spawn them again after it if your game needs them.

## Games with several levels

[Load Game](class/load-game.md) works in every scene. The Save Game's fields always load. The saved actors are restored only when the current scene is the one the save was made in; otherwise they are skipped and the current scene's actors stay as they are. Load Game tells you which happened:

- **Actors Restored** is on when the saved actors were restored, and off when they were skipped.
- **Saved Scene** is the scene the save was made in. Wire it into [Change Scene](class/change-scene.md).

If your saves hold only fields, you need nothing more. To bring the player back to the level they saved in, with its actors, change to that scene and load again. For example, a game that starts in Level 1 and has a save made in Level 2 does this in its [Game Instance](game-instance.md), with a Bool variable named **Resuming**:

1. Connect [Event On First Scene Loaded](class/event-on-first-scene-loaded.md) to **Load Game**, and its **Completed** to a [Branch](class/branch.md) on **Actors Restored**.
2. On **False**, set **Resuming** to true, then run **Change Scene** with **Saved Scene**.
3. In [Event On Scene Finish Loading](class/event-on-scene-finish-loading.md), when **Resuming** is true, set it to false and run **Load Game** again. Level 2 is now the current scene, so its actors are restored.

[Save games in code](code.md#save-games-in-code) shows the same in a class written in code.

- An Actor Reference field names an actor of the saved scene, so it is empty after a load in another scene. The second load fills it.
- A save holds the actors of one scene. Saving in Level 1 to the same slot replaces Level 2's saved actors; to keep both, save each level to its own **Slot**.

## Change the format

Renaming a field or adding one with a default needs no extra work. A save from a lower **Schema Version** loads without a migration as long as its values still fit: fields keep their saved values, new fields take their defaults and removed fields are dropped. The stored save is not changed by the load. The next **Save Game** to that slot writes the current Schema Version and keeps the older save beside it until you delete the save.

For changes that need converted values, such as new units, raise **Advanced > Schema Version** in the Save Game's **Inspector**, then:

1. In **Event On Init**, before **Load Game**, call [Register Save Migration](class/register-save-migration.md) with **From Version** set to the old version.
2. Handle [Event On Save Migration](class/event-on-save-migration.md) and convert values with the **Get Migration** and **Set Migration** field nodes, or [Get Migration Field](class/get-migration-field.md) and [Set Migration Field](class/set-migration-field.md).
3. Register a step for every version up to the current one. Once any step is registered, a missing step stops the load with `incompatible`.

A migration sees only the Save Game's fields. It cannot read or convert the variable values that Save Game components saved on actors; renaming those variables needs no migration.

## Test saves in the editor

Play and Preview Build share a set of preview saves, separate from the saves of your exported game. Manage them in **Project Settings > Save Games**:

- **Wipe Preview Saves on Play** starts every Play session without saves.
- **Preview Saves** lists the saves of a **Profile**, each with the time it was saved, its **Schema** (the Schema Version it was saved with) and its **Generation** (how many times that slot has been written). Use **Inspect** to show a save's fields in its row, **Export Save** and **Delete Save** on a save, or name a slot in **Import Slot** and choose **Import Save** to test recovery. An imported save keeps its **Schema**, so an older one goes through your [migration](#change-the-format) when the game loads it. **Refresh Saves** shows saves written since the list was loaded, such as during Play.
- **Reset Preview Saves** removes all preview saves.
- **Request Persistent Storage** asks the browser not to clear saves automatically. The browser can refuse.
