---
node: flow.event.commandRun
---

# Event On Command Run

Runs when the command it defines is entered in the console.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Command Name | The text typed in the console to run the command. An empty name uses the class name in lower case. Names used by built-in commands are reserved. |
| Description | Help text shown for the command in the console. |
| Category | Groups the command in the console's help list. Defaults to game. |
| Parameters | The arguments the command accepts. Each has a name and a type, and adds one output pin. |

## Notes

- Only in Debug Command classes: create a Class with **Debug Command** as its parent for each console command. In any other class it is an error in **Compiler Results**. A command runs without an object, so find the actors it acts on with a node such as [**Get Actor of Class**](get-actor-of-class.md).
- Each parameter becomes an output. Int and Bool parameters keep their type, String and Enum parameters arrive as strings, and any other type is a Float.
- A Debug Command written in Code sets the same settings with `static override debugCommand` and takes its parameters from its `run` method ([Debug Commands in Code](../code.md#debug-commands)).
