# Behaviour Trees

A Behaviour Tree decides what an actor does next, and its Blackboard holds the values the tree reads and writes.

## Create a tree and a Blackboard

1. In the **Content Browser**, choose **New Asset > AI > Blackboard**. Open it, tap **Add Key** for each value the AI needs, and set each key's **Name**, **Type** and default value. Int, Float and Vector keys can also have a **Unit**, such as **Seconds**, shown after their values.
2. Choose **New Asset > AI > Behaviour Tree**. It opens at once: a new tree starts with a **Selector** root, one **Sequence** and a **Succeed** task.
3. In the tree's **Blackboard** window, pick the Blackboard asset. Its keys are listed there for reference; edit them in the Blackboard asset. **Delete Key** on a key that a tree's node, decorator or service names first lists those trees, with how many times; choose **Delete** or **Cancel**.

The tree editor has four windows: **Graph**, **Blackboard**, the **Inspector** for the selected node, and **Compiler Results**.

## Build the tree

- Select a composite, then use **Add Node** in the Graph toolbar. The new node becomes its last child, drawn under it to the right of the others.
- Drag from the pin above a node to an empty place to add a composite over it. The new node takes that node's place under its parent.
- Children run from left to right. Drag a node sideways to change its place; the number on each node shows its order.
- Long-press a node for **Add Decorator**, **Wrap in Sequence**, **Duplicate**, **Delete** and **Refresh Node**, which draws the node again from the tree. The root cannot be duplicated or deleted.
- <kbd>Mod</kbd>+<kbd>D</kbd> duplicates the selected nodes with their children, and <kbd>Delete</kbd> or <kbd>Backspace</kbd> removes them. With a decorator or service selected, the keys act on it instead. **Delete** in a node's menu also removes the node's children; the key and the toolbar's **Delete** leave them in the graph without a parent, to wire elsewhere.
- **Duplicate** on a node that is part of a selection copies every selected node with its children, each next to its original. A selected node under another selected node goes along with that copy.
- **Format** in the Graph toolbar lays the tree out top-down: each parent centred above its children, children left to right in the order they run, subtrees packed close. With nothing selected, or the root selected, it lays out the whole tree; otherwise the branches under the selected nodes. The **Format Graph** shortcut, and **Format Whole Graph** (hold or right-click **Format**), always lay out the whole tree. The order the tree runs in never changes, nodes that are not part of the laid-out branches stay where they are, and one **Undo** reverts it.
- Select a node to edit its settings in the **Inspector**, where **Add Decorator** and **Add Service** attach extra rows to it. With a decorator or service selected, **Duplicate** adds a copy with the same settings right after it; long-pressing a decorator or service offers it too.

| Composite | Runs |
| --- | --- |
| [Selector](../scripting/behaviour-tree/selector.md) | Children in order until one succeeds. |
| [Sequence](../scripting/behaviour-tree/sequence.md) | Children in order until one fails. |
| [Parallel](../scripting/behaviour-tree/parallel.md) | All children every tick. Fails if any fails, succeeds when all succeed. |

**Tasks** are the leaves that act: [Wait](../scripting/behaviour-tree/wait.md), [Move to](../scripting/behaviour-tree/move-to.md), [Move to Blackboard Key](../scripting/behaviour-tree/move-to-blackboard-key.md), [Rotate to Face](../scripting/behaviour-tree/rotate-to-face.md), [Play Animation](../scripting/behaviour-tree/play-animation.md), [Play Sound](../scripting/behaviour-tree/play-sound.md), [Set Blackboard](../scripting/behaviour-tree/set-blackboard.md), [Succeed](../scripting/behaviour-tree/succeed.md) and [Fail](../scripting/behaviour-tree/fail.md).

**Decorators** are conditions on a node: [Blackboard Is Set](../scripting/behaviour-tree/blackboard-is-set.md), [Compare Blackboard Value](../scripting/behaviour-tree/compare-blackboard-value.md), [Cooldown](../scripting/behaviour-tree/cooldown.md), [Loop](../scripting/behaviour-tree/loop.md) and [Time Limit](../scripting/behaviour-tree/time-limit.md).

**Services** run as their node starts, then on a timer while it is active. The built-in [Set Blackboard](../scripting/behaviour-tree/set-blackboard-service.md) service writes a key every **Interval** (default 250 ms), offset by up to **Random Deviation**.

## Aborts

Each decorator's **Abort Mode** decides what happens when its result changes:

| Abort Mode | Effect |
| --- | --- |
| None | The condition is checked only when the node starts. |
| Self | Stops this node's branch when the condition becomes false. |
| Lower Priority | Interrupts a lower-priority branch (one further right under the same Selector) when the condition becomes true. |
| Both | Self and Lower Priority together. |

A decorator with an Abort Mode other than None has its condition checked on every update.

## Custom tasks, decorators and services

Create a Class whose parent is **BT Task**, **BT Decorator** or **BT Service**. It then appears in **Add Node**, **Add Decorator** or **Add Service**. Composites cannot be custom. One based on another Class of yours runs the events it inherits, as [any Class](../scripting/classes.md) does.

| Parent class | Events and nodes |
| --- | --- |
| BTTask | [Event On Activate](../scripting/class/event-on-activate.md), [Event On Tick](../scripting/class/event-on-tick.md) and [Event On Abort](../scripting/class/event-on-abort.md). Call [Finish Execute](../scripting/class/finish-execute.md) to end the task. One with neither On Activate nor On Tick, nor a [Global Event](../assets/global-event.md) that could end it, fails at once. |
| BTDecorator | [Event On Evaluate](../scripting/class/event-on-evaluate.md), answered with [Return Condition](../scripting/class/return-condition.md). |
| BTService | [Event On Tick](../scripting/class/event-on-tick.md). |

Read and write keys with [Get Blackboard](../scripting/class/get-blackboard.md) and [Set Blackboard](../scripting/class/set-blackboard.md). Double-tap a custom node or row to open its Class.

A task, decorator or service can also be written as a [Code](../scripting/code.md#what-each-parent-gives-you) asset: a task's `activate` and `tick` return `"success"` or `"failure"` to finish it, and a decorator's `evaluate` returns its condition. `this.ctx.getBlackboard(key)` and `this.ctx.setBlackboard(key, value)` read and write keys.

## Run the tree

1. Select the actor and choose **Add Component > AI > Behaviour Tree**.
2. Set **Behaviour Tree** to your tree. Leave **Blackboard** empty to use the tree's own Blackboard, or pick another to override it.
3. For movement tasks, also add a **Nav Agent** and bake a NavMesh. See [Navigation](navigation.md).

The tree starts from its root when Play begins, and restarts from the root each time it finishes.

## Feeding a tree from a Class graph

The actor's own graphs, and Scene graphs, can read and write the tree's Blackboard through its Behaviour Tree component:

- [Set Blackboard Value](../scripting/class/set-blackboard-value.md) stores a value under a key. Decorators and services see it on the tree's next update, and a decorator that observes the key aborts as when a task sets it. Values set in **Event Begin Play** are there for the tree's first update.
- [Get Blackboard Value](../scripting/class/get-blackboard-value.md) reads a key's current value and whether the Blackboard has the key.

Wire the component into **Target**, for example from a [Get Component Ref](../scripting/class/get-component-ref.md) of the actor's Behaviour Tree component, and type the key's name in **Key**. A key the Blackboard lacks, a value of another type, or a component with no tree sets nothing and warns once per actor and key.

## Debug the tree

- **Compiler Results** lists problems such as an empty composite or a missing Blackboard key, once you [compile](../scripting/index.md#compile-and-play) the tree. Tap a row to select and frame the node, or double-tap it to also bring **Graph** forward. Right-click or hold a row to copy it.
- During a Simulation, open the tree and pick an actor in **Debug Instance**. The nodes the tree works on light up in orange, each node shows its **Running**, **Success** or **Failure** status, and the **Blackboard** window shows the actor's live values ([Watch a graph run](../debugging/index.md#behaviour-trees)).
- During Play, type `behaviourtreedebug` in the [console](../debugging/console.md) to open the **Behaviour Tree Debugger**. Choose an actor to see its current node, execution stack, node results, decorators, services and live Blackboard values.
- After Play, errors from a tree node in the **Preview Session Report** open the tree at that node.

## Related

- [Behaviour Tree asset](../assets/behaviour-tree.md)
- [Blackboard asset](../assets/blackboard.md)
- [Behaviour Tree component](../components/behaviour-tree.md)
- [Behaviour Tree node reference](../scripting/behaviour-tree/index.md)
