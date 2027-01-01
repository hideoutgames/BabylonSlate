# Scripts in TypeScript

The [Execute Script](class/execute-script.md) node runs a short script inside a graph, for logic that is easier to write as code. You write the script in TypeScript or in plain JavaScript: every JavaScript script is also valid here. To write a whole class in TypeScript, use a [Code](../assets/code.md) asset ([Classes in Code](code.md)).

## Add the node

1. In **Add Node**, search for **Execute Script**, or for TypeScript, JavaScript or Code. It is in the **Debug** category.
2. Select the node. In the **Inspector**, add pins under **Inputs** and **Outputs**. Each pin has a name and a type, and can be **Single**, **Array** or **Map**.
3. Write the code in **Function Body** in the **Inspector**. The change applies when you leave the editor. For more room, tap the button next to **Function Body** to open it in its own tab ([Long text and code](../start/editor-tour.md#long-text-and-code)).

The node keeps its execution input and output. Your pins appear between them.

## Write the body

The body is the inside of a function. Each input pin is a variable you can read, and each output pin is a variable you assign.

For inputs **health** and **damage** (Float) and outputs **newHealth** (Float) and **died** (Bool):

```ts
newHealth = Math.max(0, health - damage);
died = newHealth <= 0;
```

You can use TypeScript syntax: type annotations, `as`, generics, interfaces and type aliases, enums, the non-null `!` and `satisfies`:

```ts
interface Hit { amount: number; critical: boolean }
const hit: Hit = { amount: damage, critical: damage > 50 };
newHealth = Math.max(0, health - hit.amount * (hit.critical ? 2 : 1));
died = newHealth <= 0;
```

- Outputs start at their type's default value, such as 0, false or an empty string, and keep whatever you assign.
- An early `return` ends the body; outputs keep the values assigned so far.
- Arrays arrive as JavaScript arrays and Maps as JavaScript `Map` objects. Objects keep their identity, so you can pass them on to other pins.
- What you change in an array, a Map, a vector or a Structure that comes from a variable changes the variable, also while it still holds its default. A variable a [Code](code.md) class declares can give a copy instead: set it to keep a change.
- The default of an input with nothing connected is a copy of your own. The next run starts with the default again.
- The body runs in strict mode. Assign outputs directly. Declaring an output, an input or `ctx` again in the body's own scope, with `let`, `const`, `var`, `function` or `class`, hides it: the output keeps its default value, or the body no longer sees the input or `ctx`. This is an error, shown in **Compiler Results** with the name, and the graph doesn't compile until you fix it. A declaration inside a block or an inner function is fine, except `var`, which belongs to the whole body.
- The body runs straight through: **Out** continues as soon as it finishes, so `await` is not available.

## Types

Haptic removes the types when it compiles the script and does not check them. A wrong annotation, such as `const speed: string = 5`, is not an error, and the code runs as the JavaScript that is left. Only syntax errors are reported. Games always run that JavaScript, so a packaged game needs no TypeScript support.

## The script API

The body can also use `ctx`, the script API that graph nodes run and that a Code class has as [`this.ctx`](code.md#the-object-and-the-script-api). It is untyped and only valid while the body runs, so use pins and regular nodes where they can do the same.

These calls read and set variables by the names you see in the **Class** window:

| Call | What it does |
| --- | --- |
| `ctx.getVariable("Health")` | Reads a variable of this object. |
| `ctx.setVariable("Health", 5)` | Sets it. |
| `ctx.getVariableFrom(enemy, "Health")` | Reads a variable of another object. |
| `ctx.setVariableOn(enemy, "Health", 5)` | Sets it. |
| `await ctx.tweenValue(ctx.variableReference(enemy, "Health"), "float", 0, 50, 2, "linear")` | Moves it from 0 to 50 in two seconds. |
| `await ctx.spawnActorAsync("Enemy", transform, { Health: 50 })` | Spawns an actor whose variables start at these values. |
| `await ctx.beginDeferredSpawnActorAsync("Enemy", transform, { Health: 50 })` | The same, but the actor begins play only when you pass it to `ctx.finishDeferredSpawnActor`. |
| `ctx.createObject("Item", { Count: 3 })` | Creates an object whose variables start at these values. |

- An `await` of a tween goes on once the tween is over, as **Completed** of a [Tween](class/tween-float.md) node runs: also in the frame after a later tween of the same value ended it. It gives `false` when the tween could not start, and `true` otherwise.
- They reach the variables a Class or its parent declares, whatever they are called. A name that is none of them reads `undefined` and sets nothing, and the **Output Log** warns once.
- On a component they also reach its properties, by the names their **Get** nodes show: with a Fog Volume component on the input `fog`, `ctx.setVariableOn(fog, "Density", 0.4)` sets its Density as the **Set** node does.
- The engine's own values of an actor, such as whether it is visible, are no variables: use the functions for them, such as `ctx.setActorHidden(actor, true)`.
- An object has a `getVariable` of its own, which is the engine's and does not take these names. Use `ctx.getVariableFrom`.

## Extension libraries

The body can call the game library of any enabled [gameplay extension](../projects/extensions.md#gameplay-extensions) through `extensions`, named by its **Library Name**:

```ts
chance = extensions.weather.rainChance(humidity);
```

## Pin names

Pin names are case-sensitive variable names. Each must be a valid identifier, must not be a reserved word, `ctx` or `extensions`, and must be unique across **Inputs** and **Outputs**. The **Inspector** shows an error under the lists when a name is not allowed, and the node fails when it runs.

## Errors

Syntax errors in the body, TypeScript syntax included, appear in **Compiler Results** with the line they are on. Tap the result to go to the node. Removing types never moves code to another line, so line numbers in errors always match the lines you wrote.

## Trusted projects

The body is not sandboxed: it runs with the same access as the rest of your game, in Play, in Simulate and in packaged games. So a project that came from somewhere else, such as a repository you cloned, a folder someone sent you or a template, must be trusted on this computer before its Execute Script runs. This is the same [Workspace Trust](../projects/extensions.md#trust-project-extensions) that holds back project extensions. In Play and Simulate it runs inside the editor with the editor's own access ([what trusted code can reach](../projects/extensions.md#what-trusted-code-can-reach)).

- In a project this computer does not trust, **Play**, **Simulate**, **Preview Build** and packaging stop with a message when anything they would run contains Execute Script with code in its body. A Scene, Class or other asset that a running game loads later and that contains it stops loading with the same message.
- The banner above the documents then names the assets. Choose **Trust Project**, or turn on **Trust This Project** under **Editor Utility Objects** in **Project Settings > General**. It takes effect at once; play again. Turning **Trust This Project** off takes effect at once too.
- Projects you create in Haptic are trusted. Projects without Execute Script play as before, whether trusted or not.
- [Open URL](class/open-url.md) and the nodes an [extension adds](../projects/extensions.md#graph-nodes) wait for trust the same way. When Play stops, one message names each of them with the assets that hold it.
- Only nodes with code count: an empty body, or one of only spaces, does not. A body that holds only a comment counts. Nodes not connected to anything that runs are left out of the game, so they do not count either.
- Trust belongs to the project's folder on this computer. Pulling changes into a trusted project with [Source Control](../projects/source-control.md) keeps it trusted, so review incoming Classes and Scenes for Execute Script before you play them.
- A packaged game holds whatever Execute Script the project had when you packaged it. The game itself does not check again.
- When you import assets or plugins that contain Execute Script, Haptic lists them first. See [Importing Assets](../editor/importing.md#assets-with-scripts).
- [Code](../assets/code.md) assets wait for trust the same way.

## Notes

- Press <kbd>Ctrl</kbd>+<kbd>Space</kbd> for suggestions, <kbd>Enter</kbd> to accept one and <kbd>Esc</kbd> to close the list. You can change these keys in **Engine Settings > Keybinds** ([Keyboard Shortcuts](../start/shortcuts.md#code-editor)).
- On touch screens, the code editor shows a key bar with a **Complete** button, braces, brackets, parentheses, semicolons, quotes, comparison signs and **Tab**. Tapping a key keeps the on-screen keyboard open. In a text tab, the editor and its key bar move up above the on-screen keyboard while it is open, so the line you are typing stays in view.
- Only use code you trust, and review it in projects or plugins you import.
- For most logic, regular nodes are easier to read and debug. Use this node for calculations or text handling that would need many nodes.
- An Animation Graph's **Preview** never runs Execute Script.
