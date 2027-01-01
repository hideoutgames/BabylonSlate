# Global Search

Search the whole project for assets, actors, components, functions, variables, graph nodes and classes, then jump straight to the result.

## Open Search Project

Choose the search button in the toolbar, or press <kbd>Mod</kbd>+<kbd>K</kbd>. On a phone, choose **More Tools > Search Project**.

When the window opens, Haptic reads the project and shows **Indexing Project** for a moment. The index includes unsaved changes in open documents.

## Search

Type part of a name. Matching is not case-sensitive, and exact and starting matches come first. Several words of a name match in any order, so **health get** finds **Get Health**; they come after every name, description or type that holds the text as you typed it.

Results are grouped:

| Group | What matches | Choosing a result |
| --- | --- | --- |
| Assets | Asset names, types (such as `material instance`) and paths; each result shows its type and path | Opens the asset, or selects it in the Content Browser if it has no editor. |
| Actors | Actor names and classes in every scene and Scene Layer | Opens the scene or Scene Layer and selects the actor. |
| Components | Components on actors and in Classes: the component's name, its type (such as `2D Text`) and its short text settings | Opens the scene or Scene Layer and selects the actor, or opens the Class and selects the component. |
| Functions | Functions of a Class, of a scene's or Scene Layer's Script, and of a [Script Interface](../scripting/interfaces.md), and the methods a [Code](../assets/code.md) class adds, by their name in the source or in graphs | Opens the function, the Script Interface, or the Code asset at the method. |
| Variables | Variables, local variables and Event Dispatchers of a Class or of a scene's or Scene Layer's Script | Opens the Class or Script and selects the variable; a local variable opens its function. |
| Graph Nodes | Nodes by the title their graph shows, such as **Get Health**, in the Event Graph and every function, or by their type or short text | Opens the graph the node is in and focuses the node. |
| Classes | Your Classes, and the engine's built-in classes by the name the editor shows (**Save Game Component**) or by the one code uses (`SaveGameComponent`) | Opens your Class. Built-in classes are listed for reference. |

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
- A component a Class inherits is listed under the Class that has it, and an engine event a Code class overrides, such as `beginPlay`, is not listed.
- Search looks at names and short text, not inside textures, models, sounds or code. The nodes of materials, particle systems, Animation Graphs and Behaviour Trees are not listed.
- To filter the Content Browser grid instead, use its own search field (<kbd>Mod</kbd>+<kbd>F</kbd> while it has focus).
