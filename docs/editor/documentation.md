# Documentation in the Editor

Read this documentation in a tab inside the editor, and jump from any node, component, asset, window or setting straight to its page. The documentation comes with the editor, so it works offline and matches the version you are running.

## Open the documentation

Choose **Settings > Documentation** in the toolbar. A **Documentation** tab opens at the home page, next to your other tabs. Its title names the page it shows.

The tab follows the editor's theme: light themes show the light pages and dark themes the dark ones.

The tab is not saved with the project layout. Close it like any other tab; closing it returns you to the tab you last opened a page from.

## Open the page for something

**Open Documentation** opens the page that describes what you point at:

| Where | What opens |
| --- | --- |
| A node in any graph, or a row in **Add Node** | The node's page |
| A component's card in the **Inspector**, or a row in **Add Component** | The component's page |
| An asset in the **Content Browser** | Its asset type's page |
| A row in the **Inspector** | Its component's or asset type's page, at the heading for that setting when there is one, also for a component selected in a Class's **Components**. A selected node's settings open the node's page at its **Settings**, and its **Defaults** at its **Inputs**. Other rows open the guide section that describes them: an actor's own rows (Name, transform, Visible, Locked, Tags), a Scene Layer element's Slot, Size, Order, Container and Render Transform rows, a Scene's or Scene Layer's settings, a Scene Layer Actor Switcher's, a Class's own settings, a variable's, function's, Event Dispatcher's or Script Interface's settings, and the rows of the Timeline, Play and Simulation **Inspectors** |
| A list heading in the **Inspector**, such as a function's **Inputs** | The section that describes the list |
| A window's tab | The page for that window, or for the asset type the window edits |
| A page or section heading in **Project Settings** or **Engine Settings** | The page that covers those settings |

There are three ways to use it:

- Right-click (or touch and hold) and choose **Open Documentation**. The item sits near the bottom of the menu.
- Hold <kbd>Alt</kbd> and click. Add <kbd>Shift</kbd> to open the page in another **Documentation** tab. To use different keys, change **Open Documentation** in **Engine Settings > Keybinds** (see [Keyboard Shortcuts](../start/shortcuts.md#change-a-shortcut)).
- Press <kbd>F1</kbd> (**Open Documentation for Selection**) in a graph to open the page of the first selected node, or in **Add Node** for the row under the pointer, else the highlighted row. Add <kbd>Shift</kbd> for another tab.

A dialog, popup or menu you opened the page from, such as **Settings** or **Add Node**, closes, and the **Documentation** tab takes keyboard focus.

Your own Classes, functions and components, and nodes you make yourself, have no page, so their menus have no **Open Documentation**. Neither do the settings of several selected nodes of different kinds.

## Descriptions

The tooltip of a node, its pins and its row in **Add Node** show the first lines of the node's page, and so does a function's entry in a [Code asset's](../scripting/code.md) completions. A node you make yourself shows the description you give it.

## Move around

The tab's toolbar has:

| Button | Action |
| --- | --- |
| **Back** and **Forward** | Move through the pages this tab has shown. <kbd>Alt</kbd>+<kbd>←</kbd> and <kbd>Alt</kbd>+<kbd>→</kbd> do the same. |
| **Home** | Show the home page. |
| **Open in New Tab** | Show this page in another **Documentation** tab. |
| **Open in Browser** | Open this page on the published documentation site in your browser. |

**Open Documentation** shows its page in the **Documentation** tab you used last. Links to other sites, such as source files on GitHub, open in your browser. A <kbd>Mod</kbd>+click or middle-click on a link opens it in another tab. Editor shortcuts, such as Save All, keep working while you read, but <kbd>Mod</kbd>+<kbd>K</kbd> searches the documentation there.
