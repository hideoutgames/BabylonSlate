# Classes in Code

A [Code](../assets/code.md) asset is a class you write in TypeScript or plain JavaScript instead of a graph. It can extend every engine base a graph [Class](classes.md) can (an Actor, an Actor Component, an Object, the Game Instance, a subsystem, a Function Library, a Debug Command, an Editor Utility, a Behaviour Tree node, a Rich Text 2D class or a Custom Easing Curve) or another Code asset, and it works wherever a graph Class of that kind does.

## Write a class

The source exports one class as its default export, extending its **Parent**:

```ts
export default class Door extends Actor {
  openSpeed: number = 90;

  beginPlay() {
    super.beginPlay();
    this.log("Door ready");
  }

  tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.ctx.addActorLocalRotation(this.self, { yaw: this.openSpeed * deltaSeconds });
  }

  destroyed() {
    super.destroyed();
  }
}
```

- `extends` names the Parent you chose: an engine base such as `Actor`, or another Code asset's class name. The class extends its **Parent** whatever the name says: a different name is a warning, and **Update** in the problem list writes the Parent's current name. Renaming a Parent in the **Content Browser** updates the `extends` of the Code assets that extend it. A Parent that was deleted is an error until you choose another.
- Functions and constants declared before or after the class are yours to use in it.
- The code cannot `import` modules and exports only the class.
- Haptic creates the class's objects, so a constructor must not take required parameters. Set things up in `beginPlay` or `init` instead.

## What each parent gives you

The methods Haptic calls depend on the Parent, as the events and overridable functions of a graph Class do. When you create a Code asset, it starts with the methods in the **New asset** column, each calling its parent's; the others are there for you to add (see [Override with auto-complete](#override-with-auto-complete)).

| Parent | New asset | Also available |
| --- | --- | --- |
| Actor, Render Target Capture, Scene Streaming Actor, Actor Component | `beginPlay()`, `tick(deltaSeconds: number)`, `destroyed()` | `physicsTick(deltaSeconds: number)` |
| Scene Layer Actor | `beginPlay()`, `tick(deltaSeconds: number)`, `destroyed()` | `physicsTick(deltaSeconds: number)`, `scalabilityChanged(settings)`, `sceneLayerActorSwitchedTo(switcher, index: number)`, `sceneLayerActorSwitchedFrom(switcher, index: number)` |
| Scene Layer Actor Switcher | As Scene Layer Actor | Also `sceneLayerActorSwitching(previousActor, currentActor, previousIndex: number, index: number)` and `sceneLayerActorSwitched(…)` with the same parameters |
| Game Instance, Game Subsystem | `init()`, `tick(deltaSeconds: number)`, `end()` | `gameLoaded()`, `scalabilityChanged(settings)`, `firstSceneLoaded(sceneName: string)`, `sceneStartLoading(sceneName: string)`, `sceneFinishLoading(sceneName: string)`, `sceneExit(sceneName: string)` |
| Scene Subsystem | `init()`, `tick(deltaSeconds: number)`, `end()` | `sceneLoaded(sceneName: string)`, `streamedSceneLoaded(streamingActor, scene)`, `streamedSceneUnloaded(streamingActor, scene)`, `sceneLayerAdded(sceneLayer)`, `sceneLayerRemoved(sceneLayer)`, `sceneActorSpawned(actor)`, `sceneActorDestroyed(actor)` |
| Object | `init()` | |
| Function Library, Editor Function Library | An empty class: its methods are the library's functions | |
| Debug Command | `run()` | |
| Editor Utility Object | `editorBeginPlay()`, `editorStartup()`, `sceneOpen()`, `sceneSaved()`, `editorShutdown()` | |
| BT Task | `activate(): "success" \| "failure" \| "running"`, `tick(deltaSeconds: number): "success" \| "failure" \| "running"`, `abort()` | |
| BT Decorator | `evaluate(): boolean` | |
| BT Service | `tick(deltaSeconds: number)` | |
| BT Composite | An empty class: the composite's kind comes from its Parent | |
| Rich Text 2D Appear Mode | `letterAppear(letter, alpha: number)` | |
| Rich Text 2D Letter Effect | `updateLetters(letters, deltaSeconds: number, strength: number)`, `getKeys(): string[]` | |
| Rich Text 2D Decorator | `getTag(): string`, `decorate(value: string, content: string, component): string` | |
| Custom Easing Curve | `evaluate(alpha: number): number` | |

- Each method runs when the matching graph event or function would, with the same values as its parameters. A Code asset whose Parent is another Code asset gets the methods of the engine base at the root.
- Where Haptic reads a result, the method returns it: a BT Task's `activate` or `tick` returns `"success"` or `"failure"` to finish the task (`"running"`, or nothing, keeps it running; an `async` method finishes it when it resolves), a BT Decorator's `evaluate` its condition, a Custom Easing Curve's `evaluate` the curve's value, a Rich Text Decorator's `decorate` the markup, and a Debug Command's `run` can return a string as the command's output.
- `super.<method>(…)` runs the parent class's version, which is how a Code asset that extends another builds on it. For an engine Parent it does what the engine does when a Class does not override the method: nothing for events, `true` for a decorator, `"running"` for a task, Linear for a curve, an empty tag or no markup for a decorator.
- A Debug Command is named after its class in lower case (`Heal` is `heal`), and `run`'s parameters are its arguments: `run(amount: number, target?: string)` takes a number and an optional text. `this.ctx.reportCommand(success, output)` reports a failure.
- A Function Library's methods are functions every graph can call, and its fields are shared by every call. An Editor Function Library and an Editor Utility Object run in the editor only, in a trusted project, as their graph versions do.
- `tick` follows **Tick Enabled** and **Tick Interval** in the asset's **Inspector**; with an interval, `deltaSeconds` is the time since the last tick. Behaviour Tree ticks follow the tree.
- `physicsTick` runs before every physics step, as [**Event Physics Tick**](class/event-physics-tick.md) does, with the step's length as `deltaSeconds`; **Tick Interval** does not apply to it. Only a class that writes it runs it.

The methods are written only when the asset is created. Changing its **Parent** later rewrites the `extends` name and nothing else.

## After changing the Parent

Haptic checks the class against its Parent every time it compiles, so problems appear in the list under the code (and as underlines in it) as soon as the Parent changes, and go away when you fix them or change it back:

- A method named after an event or function of another engine base, which this Parent never calls, is an error, such as **Game Instance has no Begin Play; it will never run.** Rename it, or delete it.
- `super.<method>()` where no parent has that method is an error at the call, such as **Game Instance has no Begin Play.**
- An override that takes more required parameters than Haptic passes is a warning: the extra parameters are always `undefined`.

Errors stop **Play** and packaging and mark the asset **Compile Error**; warnings do not. Ordinary methods, fields and private members (`_name`, `#name`) are never checked.

## The object and the script API

| Member | What it is |
| --- | --- |
| `this.self` | The engine object the class runs on: the actor, the component, the Game Instance or the object. For a Behaviour Tree node, the actor whose tree runs it; for a Function Library, a Debug Command or an Editor Utility Object, null. |
| `this.owner` | For a component, its actor; otherwise null. |
| `this.ctx` | The script API: the functions graph nodes run, such as `this.ctx.addActorLocalRotation(this.self, { yaw: 90 })` or `this.ctx.delay(1)`. |
| `this.deltaSeconds` | The seconds the current tick covers. |
| `this.log(...values)` | Writes the values to the **Output Log**. |
| `this.print(value, duration?)` | Shows the value on screen, as **Print String** does. |
| `this.destroy()` | Destroys the actor (for a component, its actor). |

`this.ctx` belongs to the call Haptic is making: use it inside methods Haptic calls, not from a timer or a promise you keep for later. An `async` method keeps it after each `await`:

```ts
async beginPlay() {
  await this.ctx.delay(2);
  this.log("two seconds later");
}
```

In the **Code** window, typing `this.` suggests these members and the class's own; `this.ctx.` suggests the script API.

## Override with auto-complete

On an empty line in the class body (not inside a method), start typing a method name or ask for completions (the completion key in **Keybinds**, or **Complete** on the touch key bar). The list offers every method of the class's parents that it does not define yet, with its parameters and return type: the Parent's events and functions, and the public methods of Code assets it extends. Choosing one writes the whole method, its body calling `super` (and returning the parent's result where there is one), and puts the cursor in the body.

Inside a method, typing `super.` lists the parents' methods.

## Variables and defaults

A field with a starting value is a variable of the class:

```ts
health: number = 100;
label = "Door";
spawnPoint = { x: 0, y: 1, z: 0 };
```

- Graphs, the **Inspector** and save games see it under its name in Title Case (`health` is **Health**, `spawnPoint` is **Spawn Point**). Its type comes from the annotation or the value: `number` is Float, `string` String, `boolean` Bool, and `{ x, y, z }` a Vector3. Anything else is a Wildcard.
- The asset's **Defaults** in the **Inspector** replace the starting value for every object of the class. A [Code Component](../components/code-component.md)'s own value replaces it for that component, and a graph's **Set** changes it for one object.
- Fields whose name starts with `_` or `#`, and fields without a starting value, are private to the code.

## Call it from graphs

Every method whose name does not start with `_`, other than the methods its Parent gives it, is a function graphs can call. Its parameters are the inputs and, when it returns a value, **Return Value** is the output:

```ts
openBy(degrees: number): number {
  this.openSpeed += degrees;
  return this.openSpeed;
}
```

A graph calls it as **Open By**, with a **Degrees** input. Annotations type the pins; without one a pin is a Wildcard.

A graph that calls an `async` method starts it and goes straight on to its next node without waiting, so the call has no **Return Value**; an `async` method that returns a value is reported as a warning. Let the method do the work itself, or have it set a field or call a function when it is done.

Graphs see the members of an open Code asset as you type them, as they do an open graph Class's; a closed Code asset's members are the ones it was last saved with.

## Extend it with a graph Class

A graph [Class](classes.md) can choose a Code asset as its **Parent Class**. It inherits the Code class's functions and variables, and its events' **Call Parent** runs the Code class's method for that event. The other way round is not possible: a Code asset extends only engine bases and other Code assets.

## Types

Haptic removes the TypeScript types when it compiles the code and does not check them, as for [Execute Script](typescript.md#types). Lines never move, so a problem or a runtime error names the line you wrote, and the **Session Report** opens the Code asset at that line. Packaged games carry only the JavaScript.

## Trusted projects

Code runs without a sandbox, with the same access as the rest of your game. A project that came from somewhere else must be trusted on this computer before its Code assets run, as for [Execute Script](typescript.md#trusted-projects): until then **Play**, **Simulate**, **Preview Build** and packaging stop with a message naming them. Projects you create in Haptic are trusted.

When you import assets or plugins that contain Code assets, Haptic lists them, with their full source, before anything is written ([Importing Assets](../editor/importing.md#assets-with-scripts)).

## Related

- [Code](../assets/code.md)
- [Code Component](../components/code-component.md)
- [Scripts in TypeScript](typescript.md)
