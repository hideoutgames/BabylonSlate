---
node: functions.call
---

# Call Function

Calls a function defined on a class and continues when it returns.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | Object that owns the function. For a function of this graph's own class the pin shows **Self** and calls the object running the graph; connect another object of the class to call that one instead. Not shown for Function Library functions. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Add Node** lists each function on this class, its parents and other classes under its own name, and the node is titled with that name. Searching for **Call** and the name also finds it. The function's inputs and outputs appear as extra pins. They follow the function: when its inputs, outputs or Pure setting change, in this class or another one such as a [Function Library](../functions.md#function-libraries), the Call changes with it and wires to removed pins are dropped.
- If the function has [several execution inputs or outputs](../functions.md#call-a-function), the node shows one pin for each. The function starts at the input the node is entered by, and the graph goes on from the output the function reached.
- If the function waits (for example it contains a [**Delay**](delay.md), or it is an `async` method of a [Code](../code.md#async-methods) class), **Out** runs after it finishes. When another call replaces what the function waits for, such as a [**Retriggerable Delay**](retriggerable-delay.md) called again or a new tween of the same value, this graph ends with it and **Out** never runs, whichever object made that call.
- A Call of a [Pure function](../functions.md#pure-functions) has no **In** or **Out**. It runs when a node that reads its outputs runs, once for each such node.
- If the target is empty or invalid, nothing runs and the outputs return their defaults. An empty **Target** also logs an error.
- On an actor that the same **Event Tick** has just spawned, the function runs right after that actor's **Event Begin Play**, later in the same frame. Its outputs return their defaults, which the **Output Log** reports; see [**Spawn Actor**](spawn-actor.md).
- A function of another class needs its **Target** connected.
