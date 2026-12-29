# Keyboard wiring in the node graphs: prototype report

**Update:** the owner approved the design as built and chose one refinement, Add Node as an option for Connect to. It is built; see the section at the end. The questions below are closed.

A working prototype: in a Class graph two nodes can be connected, and the link removed again, with the keyboard alone. Material and Particle graphs and the Animation Graph's Animation Object graph got the commands with no extra work. Nothing here should merge before the owner has said yes to the design.

## Pictures

Captures of the running editor at 1280 by 720, taken by `capture.spec.ts` in this folder.

| Picture | Shows |
| --- | --- |
| `01-node-with-keyboard-focus.png` | Print String has the keyboard's focus after Tab |
| `02-node-menu-connect-to-and-disconnect.png` | Its menu with the two new commands |
| `03-connect-to-step-one-pins-of-the-node.png` | Connect to, step one |
| `04-connect-to-step-two-compatible-pins.png` | Step two, not filtered |
| `05-connect-to-step-two-filtered-by-typing.png` | Step two after typing "delay" |
| `06-graph-after-the-connection.png` | The new link, the message, and the focus back on the node |
| `07-disconnect-list-of-the-node-links.png` | The Disconnect list |
| `08-graph-after-the-disconnection.png` | The link is gone and the focus is still on the node |
| `09-connect-to-step-two-haptic-white.png` | Step two in Haptic White, with a pin that needs a conversion |
| `10-connect-to-step-two-with-a-conversion.png` | The same list in the dark theme |

## The interaction as built

1. **Tab** goes to the first node, then through the fields inside it, then to the next node. Nodes come in reading order: rows from the top, each from the left. Links are never stops. Shift+Tab goes the other way. A node far outside the view is brought into it.
2. **Menu key or Shift+F10** opens the focused node's menu, with **Connect to…** and **Disconnect…** above Break Links. **Alt+K** opens Connect to directly.
3. **Pin to Connect** (step one): execution pins, outputs, inputs, each with its glyph, type and number of links. The focus is in the search field and the first row is highlighted. Arrow keys move, typing filters, Enter takes the row.
4. **Connect to** (step two): every pin the chosen pin may connect to, grouped by node. A pin reached through a conversion node says so with the words a dragged wire shows, such as "Convert to String". Enter connects.
5. The list closes, a message says what was connected, and the focus is back on the node the command started from. It is one undo step, conversion node included.
6. **Escape** in step two goes back to step one; in step one it closes the list and the focus returns to the node.
7. **Disconnect**: the node's links, each named by its two ends ("Then to Delay › Exec"). Enter removes one, as one undo step. Under **Break Links**, "All Links" removes them all, and a pin with several links has a row of its own.

Step two asks the same function a dragged wire asks (`isValidConnection`) about every pin and connects through the same function a released wire uses (`connectPins`, taken out of the existing connect handler). The popup is the one behind Add Node (`CatalogMenu`), which gained steps, a way back on Escape, and highlighting the first row from the start.

## Where it differs from the brief, and why

- **"Connect to…", not "Connect To…"**: the display names rule writes "to" in lower case, also as the last word.
- **Alt+K** was given to Connect to: no editor command uses it, it does nothing in a text field, and it can be rebound in Keybinds. It is matched by physical key, as the other Alt shortcuts are. Disconnect has no key.
- **Reading order is by rows**, not strictly by top edge: a node belongs to a row when it starts above the middle of that row's topmost node. By top edge alone, two nodes side by side that differ by a few pixels would read right to left.
- **Fields inside a node are still Tab stops**, as before, so Tab does not stop at nodes only.
- **Step one is skipped when exactly one pin has no link**, whatever the other pins. Escape in step two then shows step one, so a linked pin can still be chosen.
- **The node's own pins come last in step two.** The mouse allows a wire back into the same node, so they are listed, but first they would be what Enter takes.
- **Nodes with the same title are numbered** in the lists ("Print String (2)"). The number is not shown on the canvas.
- **The mouse and touch menus also show the two commands**, because the keyboard opens the same menu. Dragging, tapping and everything else are unchanged.
- **Transitions in a State Machine are still Tab stops**, as before: no list replaces them there.

There are no arrow keys between nodes today: arrow keys move the selected node. That is unchanged.

**Announcements:** the graph already has a message area with the status role, used for "Replaced the existing wire". Results of Connect to and Disconnect are shown there; no new live region was added.

## Questions for the owner

1. **Should Tab pass over the fields inside nodes?** (a) Keep them as stops, as built. (b) Stop at nodes only, and press Enter to go into a node's fields. (b) is quicker in a big graph but a new way of working.
2. **Is Alt+K right for Connect to?** (a) Yes. (b) Another key. (c) Menu only.
3. **Should the two commands show in the menu for the mouse and touch too?** (a) Yes, as built. (b) Only when the keyboard opened the menu.
4. **Should the canvas show the highlighted pin while step two is open?** (a) No, as built; the popup can cover the target. (b) Highlight the pin. (c) Highlight it and bring its node into view.
5. **How should nodes with the same title be told apart?** (a) By number, as built. (b) By number and what each is linked to. (c) By number, shown on the canvas as well while the list is open.
6. **What should Connect to do when nothing fits?** (a) Say so, as built. (b) Also offer Add Node with the pin already chosen, as dropping a wire on the empty canvas does.

## Not built

- **State Machine**: the equivalent would be "Add Transition to…" on a state, listing the other states, and "Remove Transition…", listing the state's transitions by their two states. Its transitions could then leave the Tab order too.
- **Behaviour Tree**: "Set Parent…" on a node, listing the nodes that can hold it, and "Detach from Parent". Its nodes do not take the keyboard's focus today; that comes first.
- Rewiring a link in one step (disconnect and connect again), and connecting several pins in a row without reopening the list.

## Commits

| Commit | What it holds |
| --- | --- |
| `27a9d0a0` | The pure parts: reading order, pin list, compatible pins, names of links |
| `8a6a5e47` | `CatalogMenu` can show the steps of one command |
| `456dbd7c` | The two commands, their lists, Alt+K and the Tab order |
| `714addca` | Documentation, the browser test, commands only where nodes take the focus |
| `72c6f005` | Tab and Shift+Tab keep the focus when the next node is far outside the view |
| `39f9756a` | State Machine transitions stay Tab stops |
| `5efb7d6f` | A time limit for the slowest new test |

Documentation is part of the commits: the scripting, shortcuts and gestures pages, the component catalog and the keybinds reference.

## Tests

Each group was seen to fail first, in the way the last column says. Times are local.

| Tests | Local time | Failed first |
| --- | --- | --- |
| `graph-keyboard-links.test.ts`, 25 cases | 0 to 2 ms each | Before the module existed (it could not be imported); the case for the own node's place also against the code without that order |
| `catalog-menu.test.tsx`, 2 new cases | 121 and 123 ms | Both, against the component from `main` |
| `graph-link-menu.test.tsx`, 11 cases | 39 to 405 ms, and one of 1.9 s with a limit of 60 s | 10 of 11 against the editor from `main`; the 11th says where the commands are not offered |
| `graph-tab-order.test.tsx`, 9 cases | 5 to 86 ms each | Not before the code was written. Checked afterwards: 7 of 9 fail with the handler switched off; the other two say when it must do nothing |
| `graph-editor.test.tsx`, 2 new cases | 33 and 38 ms | One against links that are always stops, the other against links that never are |
| `graph-keyboard-links.spec.ts`, wiring and unwiring | 8.2 s | Against the editor from `main`, at the first Tab |
| `graph-keyboard-links.spec.ts`, far nodes | 7.5 s | Before the fix in `72c6f005` |

The 1.9 s case compares the list with tapping every pin of the graph from three pins, so the list is held to what a pointer can really connect.

Existing expectations changed: the node menu's list of rows, and the two lists of graph shortcuts.

## Checks

| Check | Result | Commit |
| --- | --- | --- |
| Unit tests of the changed files and of the tests that use them, with the two always required | 74 files, 1780 passed | `39f9756a` |
| The two test files run again after the last commit | 20 passed | `5efb7d6f` |
| Every browser spec that touches a graph editor (54 files) | 138 passed, 9 skipped (touch tests, which the desktop project skips) | `72c6f005` |
| The specs the State Machine change can reach, and the keyboard specs (6 files) | 33 passed | `39f9756a` |
| Type checks: editor (all four programs) and editor-kit | Passed | `39f9756a` |
| Type check: graph-ui | Passed | `5efb7d6f` |
| eslint on the changed files | 0 errors, 16 warnings of kinds the files already had | `39f9756a` |
| The six policy scripts | 22 passed | `39f9756a` |
| Public hygiene | No violations | `39f9756a` |

`5efb7d6f` changes one time limit in one test, so the earlier results still hold. The pictures were taken just before `72c6f005`, which changes only how a node far outside the view takes the focus; the graph in the pictures has none. The browser was a slightly older Chromium than the one the repository's Playwright asks for. `editor-edit-profile.spec.ts` was left out: it is a performance route that the normal configuration ignores.

## Not tested

- A real screen reader: names, roles and the message are checked in the page only, not how they are spoken.
- Safari, and an iPad with a keyboard. Safari leaves some controls out of the Tab order unless a system setting is on.
- macOS, where Option+K types a character. The shortcut is matched by physical key; that was not tried on a Mac.
- Step two in a very large graph: it asks the connection rule about every pin once each time the list is built. No time was measured.
- Connect to in an extension's graph, a Material Function and a Global Event graph.

## Skills used

editor-ui-components, shadcn, writing-tests and wait-efficiently.

# Add Node in Connect to

Step two of Connect to now always ends with one row, **Add Node…**.

- It stays when the list is filtered. When no pin fits, or none matches what is typed, a line says so and the row is what Enter takes.
- It opens the Add Node menu for the chosen pin, through the same function a wire dropped on the empty canvas calls. The nodes listed, the pin wired and the single undo step are the same. A test compares both results.
- The new node takes the focus, and the message says what was added and connected: "Added Branch. Connected Delay › Then to Branch › Exec."
- Escape in the Add Node menu goes back to step two.

| Picture | Shows |
| --- | --- |
| `11-step-two-ends-with-add-node.png` | Step two with pins and the new row |
| `12-step-two-where-no-pin-fits.png` | Step two where no pin fits |
| `13-add-node-for-the-chosen-pin.png` | The Add Node menu it opens, for an input pin |
| `14-graph-after-a-node-was-added.png` | The graph after a node was added this way |

The earlier pictures were taken again, since step two has changed.

**Placement differs from a dropped wire in one way.** A dropped wire puts the node where the pointer let go. Here there is no such point, so the node goes beside the pin: right of the node for an output, left for an input, level with the pin, and moved up or down when another node is in the way.

**In a list longer than the popup**, the row is at the end and is reached by scrolling, by the arrow keys or by typing. It is not pinned to the bottom of the popup.

Like a dropped wire, Add Node never adds a conversion node: it lists only nodes whose pins fit.

| Commit | What it holds |
| --- | --- |
| `7b3ec907` | The row, the way back, the tests and the documentation |

| Tests | Local time | Failed first |
| --- | --- | --- |
| `graph-link-menu.test.tsx`, 5 new cases | 213 to 604 ms | 4 of 5 against the code before; the fifth says where the row is not shown |
| `graph-editor.test.tsx`, the comparison with a dropped wire | 460 ms | Yes |
| `graph-keyboard-links.spec.ts`, adding a node by keyboard | 14 s with another test beside it | Yes |

| Check, all on `7b3ec907` | Result |
| --- | --- |
| Unit tests of the changed files and their users, with the two always required | 74 files, 1786 passed |
| Every browser spec that touches a graph editor | 139 passed, 9 skipped (touch tests the desktop project skips) |
| Type checks of graph-ui, editor-kit and the editor | Passed |
| eslint on the changed files | 0 errors, 15 warnings |
| The six policy tests, public hygiene | 22 passed, no violations |

The limits in "Not tested" above still apply.
