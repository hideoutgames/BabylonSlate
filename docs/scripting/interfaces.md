# Script Interfaces

A Script Interface is a set of methods that any class can implement, so you can call the same method on different kinds of objects without casting.

For example, a Damageable interface with an Apply Damage method lets a weapon damage enemies, crates and doors alike.

## Create a Script Interface

1. In the **Content Browser**, choose **New Asset > Scripting > Script Interface**.
2. Open it. In **Methods**, tap **Add Method** (**+**). **Duplicate Method** (<kbd>Mod</kbd>+<kbd>D</kbd>) adds a copy of the selected method and its pins right after it, named like **Apply Damage_1**.
3. Select the method. In the **Inspector**, set its **Name** and add **Pins**. Each pin has a name, a type and a direction: inputs are passed in, outputs are returned.
4. Leave **Require Implementation** on if every class that implements the interface must implement this method. Turn it off for a method a class may leave out.

**Preview** shows the method as a function node. See [Script Interface](../assets/script-interface.md) for the editor.

## Implement it in a class

1. In the class's **Class** window, tap **+** next to **Interfaces** and pick the Script Interface.
2. Tap **+** next to **Functions**. The menu lists each method of the interface, marked with the interface's name.
3. Pick a method. Haptic adds a function with the method's name and pins, marked **Interface Implementation** in the **Inspector**. Its name, inputs and outputs are the interface's and follow it: renaming the method or its pins, or changing a pin's type, changes the function too, in every class that implements it.
4. Build the function's logic.

Every method with **Require Implementation** on must be implemented by the class or a parent class; a missing one is an error in **Compiler Results**. A method with it off may be left out: **Compiler Results** shows a warning, and calling it on the class returns each output's default value. A method added to the interface later is listed under **Functions** like the others, and reported the same way until a class implements it. Give each output of the **Output** node a wire or a value.

If the interface no longer has a method a function implements, because the method was removed or the class no longer lists the interface, **Compiler Results** reports the function: make it a plain function or delete it.

Child classes inherit their parent's interfaces and implementations.

## Call a method

In **Add Node**, choose **Call Interface** followed by the method name. This places a [Call Interface Function](class/call-interface-function.md) node with the method's inputs and outputs.

- Connect **Target** to the object to call. Left unconnected the pin shows **Self** and calls the object running the graph.
- The caller continues when the method reaches its **Output** node. If a latent node such as [Delay](class/delay.md) lies on the way there, the caller waits for it, as it does for a [function](functions.md) that waits. Each object's own implementation decides: a call in a loop waits for the door that opens slowly and not for the one that opens at once.
- If the target does not implement the interface, nothing runs: execution continues and the outputs return their default values.

## In Code

A [Code](code.md#interfaces) class implements a Script Interface with `implements` and a method for each function, and calls one on any object with `Engine.Interfaces.call`.

## Tickable Object

**Tickable Object** is an interface built into Haptic. It has no methods: it gives a Class whose parent is Object an [Event Tick](class/event-tick.md), so objects made with [Create Object](class/create-object.md) tick. Pick it under **Interfaces** like any other interface; it is listed only for those Classes. See [Objects and lifetime](object-lifetime.md#tick).

## Notes

- Changing a method's pins updates every Call Interface node and every implementing function. Renamed pins keep their wires and values; wires to pins that no longer exist are removed.
- Use interfaces when unrelated classes share a behaviour. When the classes share a parent, an **Overridable** function on the parent is simpler; see [Functions](functions.md#override-a-parent-function).
- To tell every interested object about something without naming any of them, use a [Global Event](../assets/global-event.md) instead; see [which one to use](event-dispatchers.md#global-events-event-dispatchers-and-script-interfaces).
