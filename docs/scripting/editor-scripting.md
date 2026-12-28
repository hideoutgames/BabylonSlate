# Editor Scripting

Editor Utility Objects and Editor Function Libraries are classes that run inside the editor, so you can build your own tools with visual scripting. They never run in Play or in exported games.

## Create an Editor Utility Object

1. Create a Class with **EditorUtilityObject** as its parent. See [Classes](classes.md). Its graph starts with the editor events below.
2. Build the tool's logic.
3. In **Project Settings > General**, find **Editor Utility Objects**, choose **Add Class** and pick your class.

The editor starts every listed class when the project opens, as one object of that class. All its events run on that object, so its variables start at their defaults and keep what an event sets them to until the tools stop. Only listed classes start: a parent class you did not list runs only through the listed class that extends it, where that class's events call the parent's (**Call Parent**, or `super` in Code). Changing the list shuts the running tools down and starts the new list, with fresh variables. [Plugins](../projects/plugins.md) can bring their own Editor Utility Objects, which start when the plugin is enabled.

Editor Utility Objects run code in the editor, so they start only in a project this computer trusts: turn on **Trust This Project** beside the list. In a project you have not trusted, nothing starts and the **Output Log** says why. Projects you create from scratch are trusted. See [Trust project extensions](../projects/extensions.md#trust-project-extensions).

## Editor events

| Event | When it runs |
| --- | --- |
| [Event On Editor Begin Play](class/event-on-editor-begin-play.md) | First, when the editor loads the class. |
| [Event On Editor Startup](class/event-on-editor-startup.md) | Next, when the project's editor tools start. |
| [Event On Scene Open](class/event-on-scene-open.md) | When a scene is opened. Also runs at startup if a scene is already open. |
| [Event On Scene Saved](class/event-on-scene-saved.md) | When a scene is saved. |
| [Event On Editor Shutdown](class/event-on-editor-shutdown.md) | When the project closes or the tools restart. |

Editor Utility Objects have no **Event Begin Play** or **Event Tick**.

An Editor Utility Object can also be written as a [Code](code.md#what-each-parent-gives-you) asset, with one method per editor event (`editorBeginPlay()`, `editorStartup()`, `sceneOpen()`, `sceneSaved()` and `editorShutdown()`), and an Editor Function Library as a Code asset whose methods are its functions, which editor graphs call and other editor Code calls through the library's name ([Function Libraries](code.md#function-libraries)). Both run in the editor only, in a trusted project, as the graph versions do. The editor-only nodes below have no function in Code: a Code tool that reads or edits Data Trees calls an Editor Function Library graph that uses them.

## Editor function libraries

An **EditorFunctionLibrary** is a [Function Library](functions.md#function-libraries) for editor tools. Its functions appear in **Add Node** only in Editor Utility Object and Editor Function Library graphs.

## Editor-only nodes

Some nodes exist only in editor tool graphs and show a striped **Editor Only** footer. They include nodes that create and edit [Data Trees](data.md):

- [Create Data Tree](class/create-data-tree.md) and [List Data Trees](class/list-data-trees.md).
- [Add Data Entry](class/add-data-entry.md), [Update Data Entry](class/update-data-entry.md), [Move Data Subtree](class/move-data-subtree.md), [Remove Data Subtree](class/remove-data-subtree.md) and [Reorder Data Children](class/reorder-data-children.md).
- [Read Editable Data Tree](class/read-editable-data-tree.md) and [Read Editable Data Entry](class/read-editable-data-entry.md).

These nodes wait until the change finishes, then run **Completed** or **Failed**, with an **Error** message on failure. Entry edits can be undone like any other edit; a new Data Tree is saved as a file straight away.

## Notes

- Editor tools run without a game, so their graphs' **Add Node** leaves out the nodes that act on one: input, cameras, lights, materials, sprites, Scenes, Scene Layers and loading assets, and the variables, functions and events of engine components and actors. The Asset Registry nodes, such as [Get Assets by Type](class/get-assets-by-type.md), do work in them.
- Editor tools cannot use [Get Game Instance](class/get-game-instance.md) or the subsystem Get nodes, because no game is running.
- Editor tool classes are left out of exported games.
- For tools written in JavaScript or TypeScript with access to project files, see [Extensions](../projects/extensions.md).
