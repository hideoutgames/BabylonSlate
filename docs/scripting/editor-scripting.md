# Editor Scripting

Editor Utility Objects and Editor Function Libraries are classes that run inside the editor, so you can build your own tools with visual scripting. They never run in Play or in exported games.

## Create an Editor Utility Object

1. Create a Class with **Editor Utility Object** as its parent. See [Classes](classes.md). Its graph starts with the editor events below.
2. Build the tool's logic.
3. In **Project Settings > General**, find **Editor Utility Objects**, choose **Add Class** and pick your class.

The editor starts every listed class when the project opens, as one object of that class. All its events run on that object, so its variables start at their defaults and keep what an event sets them to until the tools stop. Only listed classes start: a parent class you did not list runs only through the listed class that extends it, where that class's events call the parent's (**Call Parent**, or `super` in Code). Changing the list shuts the running tools down and starts the new list, with fresh variables. A listed class that is missing or does not compile does not start, and the **Output Log** names it. [Plugins](../projects/plugins.md) can bring their own Editor Utility Objects, which start when the plugin is enabled. A class with errors does not start, and the **Output Log** names them.

A running tool keeps running as it started while you edit it. **Restart Tools** appears in the main toolbar once what a tool would run has changed since it started: its class, a class it extends, a Function Library or a type it uses, or a listed class that did not compile and now does. Choose it to shut all the tools down and start them again with your edits, saved or not, and fresh variables. The new code is compiled first: a tool that no longer compiles, or whose graph has errors in **Compiler Results**, is left running as it was, and the **Output Log** says why. Undo the change and the button goes away. While a game runs in the editor the button is hidden; it comes back when the game stops.

Editor Utility Objects run code in the editor, so they start only in a project this computer trusts: turn on **Trust This Project** beside the list. In a project you have not trusted, nothing starts and the **Output Log** says why. Projects you create from scratch are trusted. See [Trust project extensions](../projects/extensions.md#trust-project-extensions).

## Editor events

| Event | When it runs |
| --- | --- |
| [Event On Editor Begin Play](class/event-on-editor-begin-play.md) | First, when the editor loads the class. |
| [Event On Editor Startup](class/event-on-editor-startup.md) | Next, when the project's editor tools start. |
| [Event On Scene Open](class/event-on-scene-open.md) | When a scene is opened. Also runs at startup if a scene is already open. |
| [Event On Scene Saved](class/event-on-scene-saved.md) | When a scene is saved. |
| [Event On Editor Shutdown](class/event-on-editor-shutdown.md) | When the project closes or the tools restart: with **Restart Tools**, or when their list changes. |

Editor Utility Objects have no **Event Begin Play** or **Event Tick**.

An Editor Utility Object can also be written as a [Code](code.md#what-each-parent-gives-you) asset, with one method per editor event (`editorBeginPlay()`, `editorStartup()`, `sceneOpen()`, `sceneSaved()` and `editorShutdown()`), and an Editor Function Library as a Code asset whose methods are its functions, which editor graphs call and other editor Code calls through the library's name ([Function Libraries](code.md#function-libraries)). Both run in the editor only, in a trusted project, as the graph versions do. The editor-only nodes below have no function in Code: a Code tool that reads or edits Data Trees calls an Editor Function Library graph that uses them.

## Editor function libraries

An **Editor Function Library** is a [Function Library](functions.md#function-libraries) for editor tools. Its functions appear in **Add Node** only in Editor Utility Object and Editor Function Library graphs.

## Editor-only nodes

Some nodes exist only in editor tool graphs and show a striped **Editor Only** footer. They include nodes that create and edit [Data Trees](data.md):

- [Create Data Tree](class/create-data-tree.md) and [List Data Trees](class/list-data-trees.md).
- [Add Data Entry](class/add-data-entry.md), [Update Data Entry](class/update-data-entry.md), [Move Data Subtree](class/move-data-subtree.md), [Remove Data Subtree](class/remove-data-subtree.md) and [Reorder Data Children](class/reorder-data-children.md).
- [Read Editable Data Tree](class/read-editable-data-tree.md) and [Read Editable Data Entry](class/read-editable-data-entry.md).

These nodes wait until the change finishes, then run **Completed** or **Failed**, with an **Error** message on failure. Entry edits can be undone like any other edit; a new Data Tree is saved as a file straight away.

## Nodes that need a game

Editor tools run without a game, so **Add Node** and paste leave out the nodes that need one, and one already in the graph is an error in **Compiler Results**:

- **Actors, components and Scenes**, with everything that acts on them: transforms, spawning, physics, navigation, audio, particles, animation, Timelines, Behaviour Trees, sprites, tilemaps, lights, cameras, materials and Scene Layers.
- **The members of other classes**, and Casts to them: a tool reaches only itself, the classes it extends and Function Libraries. An Editor Function Library also reaches every Editor Utility Object, as a tool can pass itself to it.
- **Input**, the mouse cursor and the viewport.
- **Game time**: [Get Delta Seconds](class/get-delta-seconds.md), the frame count, the game and real time, time dilation, timers, tweens, [Delay One Tick](class/delay-one-tick.md) and [Retriggerable Delay](class/retriggerable-delay.md). A [Delay](class/delay.md) works and counts real time.
- **The running session**: [Get Game Instance](class/get-game-instance.md), the subsystem Get nodes, Save Games, scalability, pausing and quitting, console commands, [Create Object](class/create-object.md), Script Interface calls, Global Events and loading assets.
- **Color palettes, curve assets and Global Parameters**, which are given only to a running game. **Draw Debug** nodes have no view to draw in.

Everything else works: math, text, Arrays, Maps, Structures, Enums, flow control, variables, functions, custom events, Event Dispatchers, random values, dates and times of day, device and project information, **Print**, and the [Data](data.md) and Asset Registry nodes, such as [Get Assets by Type](class/get-assets-by-type.md).

A tool can call any [Function Library](functions.md#function-libraries), also one your game uses. When the function uses a node that needs a game, the call shows a warning and still runs, but that node does not work. In a [Code](code.md) tool, a call of an engine function that needs a game shows a warning.

## Notes

- Editor tool classes are left out of exported games.
- For tools written in JavaScript or TypeScript with access to project files, see [Extensions](../projects/extensions.md).
