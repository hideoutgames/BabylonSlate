# Dialogue

**Dialogue** is a bundled, Experimental gameplay [extension](extensions.md), off by default. It adds branching conversations: you draw each conversation as a graph, and your game runs it through a **Dialogue Player** object that tells your graphs what to show. Its code is a worked example of [asset types](extensions.md#asset-types), [graph types](extensions.md#graph-types), [classes and enums](extensions.md#classes) and [custom property editors](extensions.md#custom-property-editors): choose **Edit** in its row to read it.

## Turn it on

1. Open **Project Settings > Project Extensions**.
2. Turn on **Enable** for **Dialogue** and confirm.

The **Dialogue Player** Class and the **Dialogue State** enum appear in Class pickers, Add Node and type pickers while the extension is enabled. Class pickers list the Class by its ID, **DialoguePlayer**. Dialogue Player calls extension code, so Play, Preview Build and packaging need a [trusted project](extensions.md#trust-project-extensions). Projects you create in Haptic are trusted.

## Make a speaker and a dialogue

Right-click empty space in the Content Browser, or choose **New Asset** in its toolbar. The **Dialogue** category lists both asset types:

| Asset type | Holds |
| --- | --- |
| **Speaker** | The **Name** and **Color** the game shows with a speaker's lines. |
| **Dialogue** | A Dialogue graph. A new one holds a **Start** node. |

Create a **Speaker** for each character, then a **Dialogue**. The Dialogue opens with its **Graph**, **Inspector** and **Compiler Results** windows ([Edit a graph](extensions.md#edit-a-graph)).

## Build the graph

Add nodes with **Add Node**, wire them from **Start**, and select a node to set its values in the **Inspector**.

| Node | Does |
| --- | --- |
| **Start** | Where the conversation begins. |
| **Say** | Shows a line, its **Text**, from its **Speaker**, and waits for **Advance**. The node shows the speaker and the line. |
| **Choice** | Offers its **Choices** with an optional **Prompt**, and waits for **Choose Option**. Each choice is an exec output named by its text, exactly as you wrote it; names past 32 characters are cut short on the node. **Add Choice** in the **Inspector** adds one; a Choice has 1 to 8. |
| **Trigger Event** | Fires the player's **On Event** with an **Event Name** and a **Payload**, and continues at once. With **Wait** on, it waits for **Advance** first. |
| **Set Flag** | Remembers **Value** under the name **Flag**. |
| **Branch On Flag** | Continues from **True** when the flag is set, else from **False**. |
| **End** | Ends the conversation. |

**Text** on Say, **Flag** on Set Flag and Branch On Flag, and **Event Name** on Trigger Event are required: **Compiler Results** lists an empty one as an error when you **Compile**, and Play stops until you fill it in. A conversation also ends at an exec output with no wire.

## Play it from a Class

A **Dialogue Player** runs one Dialogue at a time. There are two ways to get one.

**Create one.** In any Class graph, add **Create Object** and pick **DialoguePlayer** on its **Class** input. The node gains a **Dialogue** input: pick your Dialogue there, or connect one. It is required, so leaving it empty is an error in **Compiler Results**. Keep the object in a variable of type Dialogue Player, so it lives while you use it ([Objects and lifetime](../scripting/object-lifetime.md)).

**Extend it.** Create a Class with **DialoguePlayer** as its **Parent Class**. Its graph has the player's events, functions and **Dialogue** variable as its own, all on Self, so it can bind its events in **Event On Init** and call **Start Dialogue**. Inherited variables are read-only in the **Class** window, so you cannot give Dialogue a different default there: set it on **Create Object**, which still requires it for your Class, or with **Set Dialogue** in the graph before **Start Dialogue**. A value Create Object sets is in place before Event On Init runs, so a Set Dialogue there replaces it.

Then, on the player:

1. Bind its events. Add **Bind Event to On Line** (and the other events you need) and connect the player to **Target**; **Assign On Line** adds the Bind node with a matching custom event. From another Class, drag from the player variable, or turn off **Context Sensitive** in Add Node, to see these rows.
2. Call **Start Dialogue**.
3. When the player reads a line, call **Advance**. When it chooses, call **Choose Option** with the index of the choice.

Events are only bound, never called: the Dialogue Player fires them itself. Add Node offers **Bind Event to**, **Unbind Event From**, **Unbind All Events From** and **Assign** for each.

### Events

| Event | Inputs | Fires |
| --- | --- | --- |
| **On Dialogue Started** | | When Start Dialogue starts a run. |
| **On Line** | **Speaker**, **Text** | At each Say. **Speaker** is the Speaker's Name, or empty. |
| **On Choice** | **Prompt**, **Options** | At each Choice. **Options** holds the choices' text, in order. |
| **On Event** | **Event Name**, **Payload** | At each Trigger Event. |
| **On Dialogue Finished** | **Completed** | When the run ends: **Completed** is true when it reached its end, false when it was stopped or restarted. |
| **On State Changed** | **State** | Whenever **Get Dialogue State** changes. |

Starting fires, in order: On Dialogue Started, On State Changed with **Line**, then On Line, before **Start Dialogue** returns, as long as the first node after Start is a Say. Events fire at once, while the Dialogue Player waits, so a handler can call Advance or Choose Option straight away.

### Functions

| Function | Does |
| --- | --- |
| **Start Dialogue** | Starts the player's **Dialogue** from its Start node. **Started** is true. A player that is already running is stopped first: On State Changed with **Idle** and On Dialogue Finished with Completed false fire before the new run starts. With Dialogue empty, or naming an asset that is not a Dialogue, it stops the graph with an error in the **Output Log**. |
| **Stop Dialogue** | Ends the run: the state becomes **Idle** and On Dialogue Finished fires with Completed false. |
| **Advance** | Moves past the line shown, or a Trigger Event that waits. **Advanced** is false, and nothing happens, when neither is waiting. |
| **Choose Option** | Picks the choice at **Index**, counting from 0, and continues from its exec output. **Chosen** is false, and nothing happens, when no choice is waiting or the index is out of range. |
| **Get Current Text** | The line shown, or the Choice's Prompt. Empty when nothing waits. |
| **Get Current Speaker** | The Speaker's **Name** and **Color** of the line shown. |
| **Get Current Options** | The waiting Choice's options, as an array of text. Empty otherwise. |
| **Get Dialogue State** | The player's **Dialogue State**. |
| **Is Running** | Whether a run is in progress. |
| **Set Flag**, **Get Flag** | Write and read a flag, as Set Flag and Branch On Flag do in the graph. A flag never set is false. |

Get Current Text, Get Current Speaker, Get Current Options, Get Dialogue State, Is Running and Get Flag are pure: they have no exec pins.

### Dialogue State

**Dialogue State** is an enum, so Add Node offers **Switch on Dialogue State**, **Equal Dialogue State** and the other enum nodes, and variables and pins can have it as their **Enum Type**.

| Value | When |
| --- | --- |
| **Idle** | Before the first Start, and after Stop Dialogue or a restart. |
| **Line** | From a Say until the next node that waits. |
| **Choice** | From a Choice until the next node that waits. |
| **Event** | While a Trigger Event with Wait on waits for Advance. |
| **Finished** | After the run reached its end. |

Nodes that do not wait, such as Set Flag or a Trigger Event without Wait, leave the state as it was.

### Good to know

- Each Dialogue Player keeps its own run, line and flags. Two players can run at once without affecting each other.
- Flags stay with the player across Starts, so a later Dialogue can Branch On Flag on what an earlier one set.
- When Play stops, a conversation in progress simply stops: no event fires.
- [Execute Script](../scripting/typescript.md) reaches the same functions through the `dialogue` library, with the player first: `extensions.dialogue.advance(player)`.
