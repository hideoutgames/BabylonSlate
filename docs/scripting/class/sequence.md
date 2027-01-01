---
node: flow.sequence
---

# Sequence

Starts its outputs in order, from the first to the last, without waiting for a Delay on any of them.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Then 0 | Exec |
| Then 1 | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Outputs | How many Then outputs the node has, from 1 up to 32. A new Sequence has 2. |

## Notes

- Select **+ Add Pin** below the outputs to add one, or change **Outputs** in the **Inspector** to add or remove several. Lowering it removes the last outputs and the wires leaving them.
- Right-click any pin of the node for **Add Pin**, or an output for **Remove Pin** while there are at least two: it removes that output, and the outputs after it move up one, keeping their wires.
- Each output runs its nodes in order up to the first one that waits, such as [**Delay**](delay.md). The next output then starts at once, and the nodes after the wait run when it is over. With **Print** A, **Delay** and **Print** B on **Then 0** and **Print** C on **Then 1**, A and C print at once and B after the Delay.
- To run a node after a wait, connect it behind the node that waits, on the same output.
- What comes after the whole Sequence waits for all its outputs: a loop around it starts its next pass, and a function without an **Output** node on any of them returns, once every output is over.
- An output that reaches a [**Break**](break.md), or a wire back to an earlier node such as the loop around the Sequence, does not stop the others: as in Unreal, the outputs after it still run. A loop ends, or starts again, once every output of the pass is over. When several outputs leave, the first one decides where to.
- A wire back to an earlier node that is no loop is followed once the outputs after it have started; one that waits does not hold it back. Unreal follows the wire at once and starts the other outputs afterwards.
- A limit: where two ways that exclude each other meet, such as **True** and **False** of a [**Branch**](branch.md) that lead to the same node, the nodes from there on do not know which way was taken. A wire from them back to a node on only one of the ways is no wire back then, but runs that node as the next step: at once, before the later outputs of a Sequence. From the body of a loop it does not leave the loop either, which goes on with its next pass. Lead such a wire to a node before the ways part.
- A function's **Output** node ends the function at once: outputs that have not started yet do not start, and those that wait go on.
- A later call of a [**Retriggerable Delay**](retriggerable-delay.md) ends the wait of the earlier one. When another output of the same Sequence does that, only the output that waited ends. When another run of the graph does, such as a second call of its event, the run that waited ends there, with the loop around it and, when it waited in a function, what called that. Other waits that something later ends are no such case: a tween still runs its **Completed**, a [**Move to**](move-to.md) its **On Finished**, a [**Play Slot Animation**](play-slot-animation.md) its **On Interrupted**, and a [**Set Material Instance**](set-material-instance.md) goes on through **Then**.
- Outputs are numbered from 0, so **Then 0** runs first.
