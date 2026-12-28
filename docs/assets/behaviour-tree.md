---
asset: BehaviourTree
---

# Behaviour Tree

An AI tree of composites, tasks and decorators that decides what an actor does next.

## Create

In the **Content Browser**, choose **New Asset > AI > Behaviour Tree**. A new tree starts with a **Selector** root, one **Sequence** and a **Succeed** task.

## Editor

Double-tap a Behaviour Tree to open it.

- **Graph**: the tree. Select a composite and choose **Add Node** to add a child. Children run left to right; drag a node sideways to reorder. Long-press a node for **Add Decorator**, **Wrap in Sequence**, **Duplicate** and **Delete**. **Duplicate** copies every selected node with its children when the node is part of the selection.
- **Blackboard**: the tree's Blackboard asset and a read-only list of its keys. While a Simulation runs it also shows the live values of the actor you watch.
- **Inspector**: settings for the selected node. Changing a node's **Class** gives it the new Class's settings: those that both have, such as Accept Radius or a key of a type the new Class takes, keep their value, and the rest start at their defaults. With several nodes selected, it shows the settings they all have, such as **Accept Radius** for a **Move to** and a **Move to Blackboard Key**, with **Mixed Values** where they differ. An edit changes every selected node, and typing a sum such as `Mixed Values+4` changes each from its own value ([multi-selection](../start/editor-tour.md#scene-panels)). Decorators and services are edited one node at a time.
- **Compiler Results**, once you [compile](../scripting/index.md#compile-and-play) the tree: problems such as an empty composite, a missing Blackboard key or a Set Blackboard with no key, named by node title. Play checks the trees the game uses the same way and lists their problems under each tree; an error stops Play as a graph error does. Tap a row to select and frame the node, or double-tap it to also bring **Graph** forward. Right-click or hold a row to copy it.

## Watch the tree run

Start a Simulation with the tree open and pick an actor in **Debug Instance**. The nodes the tree works on light up, and each node shows **Running**, **Success** or **Failure**. See [Watch a graph run](../debugging/index.md#behaviour-trees).

To stop the game when a node starts or fails, choose **Add Breakpoint** from the node's menu. **Edit Breakpoint…** makes it stop only on a given hit. See [Breakpoints](../debugging/index.md#breakpoints).

## Settings

| Setting | Description |
| --- | --- |
| Blackboard | The [Blackboard](blackboard.md) the tree reads and writes. Set it in the **Blackboard** window. |
| Class | The selected node's type, such as a composite or a task. |

With a decorator or service selected, **Move Up**, **Move Down**, **Duplicate** (a copy with the same settings, right after it) and **Remove** act on it. Its menu also has **Open Class**, which opens its Class or Code asset when it is one of yours:

| Setting | Description |
| --- | --- |
| Decorator | The condition's type. |
| Abort Mode | **None**, **Self**, **Lower Priority** or **Both**. Decides what happens when the condition changes. |
| Observed Keys | Blackboard keys that trigger the check again: tick any of the linked Blackboard's keys. A key the Blackboard no longer has stays listed as **Not in Blackboard** until you untick it. |
| Service | The service's type. |
| Interval | How often the service runs. |
| Random Deviation | Random offset added to the interval. |

Tasks and decorators add their own settings. See the [node reference](../scripting/behaviour-tree/index.md).

## Notes

- Add a [Behaviour Tree component](../components/behaviour-tree.md) to an actor to run the tree.
- Movement tasks also need a Nav Agent and a baked NavMesh.

## Related

- [Behaviour Trees](../ai/behaviour-trees.md)
- [Blackboard](blackboard.md)
- [Navigation](../ai/navigation.md)
- [Class](class.md)
