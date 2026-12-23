# Global Search

Search the whole project for assets, actors, components, functions, variables, graph nodes and classes, then jump straight to the result.

## Open Search Project

Choose the search button in the toolbar, or press <kbd>Mod</kbd>+<kbd>K</kbd>. On a phone, choose **More Tools > Search Project**.

When the window opens, Haptic reads the project and shows **Indexing Project** for a moment. The index includes unsaved changes in open documents.

## Search

Type part of a name. Matching is not case-sensitive, and exact and starting matches come first.

Results are grouped:

| Group | What matches | Choosing a result |
| --- | --- | --- |
| Assets | Asset names, types (such as `material instance`) and paths; each result shows its type and path | Opens the asset, or selects it in the Content Browser if it has no editor. |
| Actors | Actor names and classes in every scene and Scene Layer | Opens the scene or Scene Layer and selects the actor. |
| Components | Components on actors, and their short text settings | Opens the scene or Scene Layer and selects the actor. |
| Functions | The functions of a Class, Scene Script or Scene Layer Script | Opens the function's graph. |
| Variables | The variables of a Class, Scene Script or Scene Layer Script; a local variable also shows its function | Opens the script and selects the variable. A local variable opens its function's graph. |
| Event Dispatchers | The Event Dispatchers of a Class, Scene Script or Scene Layer Script | Opens the script and selects the dispatcher. |
| Graph Nodes | Nodes in the Event Graph and functions of a Class, Scene Script or Scene Layer Script, by the title on the node (such as **Get Lives** or **Event Fade Flash**), its type or its short text; a node in a function also shows the function's name | Opens the script, and the function the node is in, and focuses the node. |
| Classes | Your Classes and the engine's built-in classes | Opens your Class. Built-in classes are listed for reference. |

A result in a Scene Script or Scene Layer Script opens its Scene or Scene Layer in [Script mode](../scripting/scene-scripts.md).

Search shows up to 80 results. If what you want is missing, type more of its name.

## Keyboard

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> <kbd>↓</kbd> | Move through results. |
| <kbd>Enter</kbd> | Open the highlighted result. |
| <kbd>Esc</kbd> | Close the window. |

## Notes

- Content in disabled plugins is not searched. Enabled plugin content is, even when **Show Plugin Content** is off.
- Search looks at names and short text, not inside textures, models, sounds or code. The nodes of materials, particle systems, Animation Graphs and Behaviour Trees are not listed.
- To filter the Content Browser grid instead, use its own search field (<kbd>Mod</kbd>+<kbd>F</kbd> while it has focus).
