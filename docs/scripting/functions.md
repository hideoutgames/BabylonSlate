# Functions

A function is a named graph with inputs and outputs that you can call from events and other functions.

## Add a function

1. In the **Class** window, tap **+** next to **Functions** and choose **New Function**.
2. Type a name and press <kbd>Enter</kbd>. The function opens in its own tab beside **Event Graph**, marked with the function icon, with an [Input](class/input.md) node wired to an [Output](class/output.md) node.
3. Build the logic between **Input** and **Output**.

A function runs from its **Input** node, so it holds no events: **Add Node** offers no events in a function graph, custom ones included, and pasting events into one leaves them out. Events belong in the **Event Graph**; a function can still run a custom event with [Call Custom Event](class/call-custom-event.md). An event left in a function graph is reported in **Compiler Results**.

Select a function in the **Class** window to reopen its tab. Renaming a function updates its tab and every node that uses it, in this class, its child classes and other classes: each node names the function itself, not its name. Deleting it closes the tab and removes this class's Call nodes; Call nodes in other classes stay and **Compiler Results** reports them. If a Call node uses the function, here or in another asset, you are asked to confirm first ([Delete a member that is in use](classes.md#select-copy-and-paste-members)).

## Settings

Select the function in the **Class** window, or click an empty part of its graph, to edit it in the **Inspector**.

| Setting | Description |
| --- | --- |
| Name | The function's name, shown on its Call nodes. |
| Overridable | Lets child classes replace this function. Off by default. A [Function Library](#function-libraries) has none: its functions are called on the library itself. |
| Pure | Makes the function [Pure](#pure-functions): its Call nodes have no exec pins. Off by default. |
| Category | Groups functions into folders in the **Class** window. |
| Inputs | Values passed in. They appear as outputs of the **Input** node and as inputs of each Call node. Select an Int, Float or Vector input to give it a **Unit**; the Call node's value field then shows it, such as 250 ms. Select any input to make it [Pass-By-Reference](#pass-by-reference). |
| Outputs | Values returned. They appear as inputs of the **Output** node and as outputs of each Call node. |

Renaming an input or output keeps the wires to it and the values typed into it, on every Call node in every class. Move a pin up or down in **Inputs** or **Outputs** to reorder it on the nodes. Removing one also removes the wires to it in this class. Select a pin and choose **Duplicate**, beside the add buttons, to add a copy of it right after it, with the same type, default and settings and a free name such as **Amount_1**. Every pin list has it: event outputs, Event Dispatcher inputs, Script Interface pins, Global Event and Data Definition fields.

Select the **Input** node in the function's graph to edit **Inputs** in the **Inspector**, or the **Output** node to edit **Outputs**, without leaving the graph.

You can also add a pin from the graph. Drag a wire from an output pin onto the body of the **Output** node, or from an input pin onto the body of the **Input** node. A **+ Add Pin** label appears; release to add an output or input of the wire's type and connect it. The pin is named after its type, such as **Float**, then **Float_1** and **Float_2** when that name is taken by another input or output. Exec wires connect to the node's exec pin instead. Wires whose type is still open, such as an unconnected Wildcard, and Map wires add nothing, and neither does an Interface implementation, whose inputs and outputs come from its Script Interface.

## Call a function

- Drag the function from the **Class** window onto the graph, or choose its name in **Add Node**. Both place a [Call Function](class/call-function.md) node titled with the function's name. Select several entries to drop a node for each; see [Select, copy and paste members](classes.md#select-copy-and-paste-members).
- To call a function on another object, drag from a pin that holds that object and choose the function's entry. The node gets a **Target** pin. A Call for a function of this class has a **Target** pin that shows **Self** and calls the running object while it is unconnected; connect another object of the class to call that one.
- The caller continues once the function reaches its **Output** node. If the function contains a latent node such as [Delay](class/delay.md), its Call node becomes latent too and waits for it.
- A function can have several execution outputs: add a pin of type **Exec** to its **Outputs**. Its Call node then goes on from the one the function reached on the **Output** node, and from no other, after the latent nodes on the way to that one. A run that ends without reaching any goes on from the first.
- It can have several execution inputs too, by a pin of type **Exec** in its **Inputs**. The function starts at the **Input** node's pin of that name, and at no other. Code that calls the function starts it at the first.
- An output the function never sets returns its type's default value: an Enum's first member, or a new value of a Structure.

## Pure functions

Turn on **Pure** for a function that returns values, such as a calculation. Its Call nodes have no exec pins and show the pure **ƒ** icon, like [pure nodes](index.md). A Pure Call runs when a node that reads its outputs runs: once for each such node, however many of its outputs that node reads.

- The function's own graph keeps its exec pins, so it can run any node between **Input** and **Output**, including other functions.
- To make a function that only computes values, also remove the exec pins from **Inputs** and **Outputs**; the exec wires between **Input** and **Output** go with them. The **Output** node then returns what it reads, without exec wires. A Pure function needs both exec pins or neither.
- A function that is not Pure needs an exec input and an exec output. **Compiler Results** reports an error when one is missing.
- A Pure function cannot wait. A latent node in it, such as [Delay](class/delay.md), or a Call of a function that waits, is reported in **Compiler Results**.
- Turning **Pure** on removes the exec wires of every Call node of the function, in this class and in others; what ran into each Call now runs straight on to what followed it. Turning it off gives the Call nodes exec pins again, unconnected.
- An override of a Pure function must be Pure too.

## Pass-By-Reference

Normally a function gets a copy of each input, so changing it inside the function leaves the caller's variable alone. A **Pass-By-Reference** input passes the caller's variable itself:

1. Select the input in **Inputs** and turn on **Pass-By-Reference**. Its pin becomes a small diamond on the **Input** node and on every Call node; see [Reference pins](pin-types.md#reference-pins).
2. On each Call node, connect a variable to it: a Get node of a class variable, a local variable or the caller's own Pass-By-Reference input.
3. Inside the function, write the input with [Set By-Ref Var](class/set-by-ref-var.md), or connect it to another reference pin, such as the **Seed** of a [Seeded Random](random-numbers.md#seeded-random-nodes) node. The caller's variable changes too.

Reading the input inside the function always returns the variable's current value, including changes the function has made.

## Copy a function to another class

Select functions in the **Class** window, choose **Copy**, then choose **Paste** in any **Class** window, including the same one. A pasted function keeps its inputs, outputs, local variables and graph, takes a free name such as **Heal_1**, and points to the variables, functions and events it used as described in [Select, copy and paste members](classes.md#select-copy-and-paste-members).

## Local variables

Variables that only one function needs belong in **Local Variables**, which appears in the **Class** window while the function's tab is open. They start from their default each time the function runs. See [Variables](variables.md#local-variables).

## Override a parent function

1. In the parent class, turn on **Overridable** for the function.
2. In the child class, tap **+** next to **Functions**. The menu lists the parent's overridable functions, marked with the parent's name.
3. Pick one. The child gets a function with the same name, inputs and outputs, and its version runs instead of the parent's. It comes with [Call Parent Function](class/call-parent-function.md) wired between its input and output nodes, which runs the parent's version and returns its outputs: keep it to build on the parent's version, or delete it to replace it.

An override's name, inputs, outputs and **Pure** setting are the parent function's and follow it, so the **Inspector** shows them but you cannot change them there: renaming the parent's function, or changing its inputs or outputs, changes the override too, and it keeps overriding. If the parent function is deleted, or **Overridable** is turned off, **Compiler Results** reports the override: make it a plain function or delete it. Deleting a function that a child class overrides asks first, counting the override. The same menu lists the methods of the class's [Script Interfaces](interfaces.md).

Inside an override, a plain Call of the same function on **Self** runs the object's own version, that is the override itself again; [Call Parent Function](class/call-parent-function.md) runs the version above instead. The public methods of a [Code](code.md#override-a-code-method-in-a-graph) parent are overridable too, unless the code [seals](code.md#seal-a-method) them.

Some engine parent classes have functions of their own to override, which the engine calls: a **Rich Text 2D Letter Effect** Class overrides **Get Keys** to list its [tag keywords](../components/2d-rich-text.md#tag-keywords), a **Rich Text 2D Decorator** Class overrides **Get Tag** and **Decorate** to add a [custom tag](../components/2d-rich-text.md#custom-tags), and a **Custom Easing Curve** Class overrides **Evaluate** to shape its [easing curve](curves-and-ranges.md#custom-easing-curves).

## Function libraries

A Function Library holds functions that every Class graph in the project can call, without a target object.

1. Create a Class with **Function Library** as its parent. See [Classes](classes.md).
2. Add functions as usual. A library has only **Functions** and **Local Variables**: no variables, events or interfaces.
3. In any other graph, open **Add Node** and choose the function's name.

When you change a library function's inputs or outputs, or make it Pure, its Call nodes in other Classes change with it. Wires to pins that no longer exist are removed, and values you typed into the remaining inputs are kept. Renaming the function renames its Calls too. If you delete it, its Calls keep their pins and **Compiler Results** reports each one, such as **Base no longer has the function Heal. Choose another function or delete the node.**

An **Editor Function Library** works the same way, but its functions can be called only from editor tools. See [Editor Scripting](editor-scripting.md).

A Function Library can also be written as a [Code](code.md#what-each-parent-gives-you) asset: each of its public methods is a function graphs call. Code calls any library's functions through its name, such as `MathLib.double(2)` ([Function Libraries in Code](code.md#function-libraries)).
