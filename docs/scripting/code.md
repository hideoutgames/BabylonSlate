# Classes in Code

A [Code](../assets/code.md) asset is a class you write in TypeScript or plain JavaScript instead of a graph. It can be an Actor, an Actor Component, an Object, the Game Instance or a subsystem, and it works wherever a graph Class of that kind does.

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

## Lifecycle

The methods Haptic calls depend on the Parent, as the events of a graph Class do:

| Parent | Methods |
| --- | --- |
| Actor, Actor Component (and their bases, such as Scene Streaming Actor) | `beginPlay()`, `tick(deltaSeconds)`, `destroyed()` |
| Game Instance, Game Subsystem, Scene Subsystem | `init()`, `tick(deltaSeconds)`, `end()` |
| Object | `init()` |

Each runs once per object. Calling `super.beginPlay()` (and the others) runs the parent class's version, which is how a Code asset that extends another builds on it; for an engine Parent the call does nothing, so you can always write it. A lifecycle method the Parent never runs is reported as a problem.

`tick` follows **Tick Enabled** and **Tick Interval** in the asset's **Inspector**; with an interval, `deltaSeconds` is the time since the last tick.

## The object and the script API

| Member | What it is |
| --- | --- |
| `this.self` | The engine object the class runs on: the actor, the component, the Game Instance or the object. |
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

Every method whose name does not start with `_` is a function graphs can call. Its parameters are the inputs and, when it returns a value, **Return Value** is the output:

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

A graph [Class](classes.md) can choose a Code asset as its **Parent Class**. It inherits the Code class's functions and variables, and its events' **Call Parent** runs the Code class's lifecycle method. The other way round is not possible: a Code asset extends only engine bases and other Code assets.

## Types

Haptic removes the TypeScript types when it compiles the code and does not check them, as for [Execute Script](typescript.md#types). Lines never move, so a problem or a runtime error names the line you wrote, and the **Session Report** opens the Code asset at that line. Packaged games carry only the JavaScript.

## Trusted projects

Code runs without a sandbox, with the same access as the rest of your game. A project that came from somewhere else must be trusted on this computer before its Code assets run, as for [Execute Script](typescript.md#trusted-projects): until then **Play**, **Simulate**, **Preview Build** and packaging stop with a message naming them. Projects you create in Haptic are trusted.

When you import assets or plugins that contain Code assets, Haptic lists them, with their full source, before anything is written ([Importing Assets](../editor/importing.md#assets-with-scripts)).

## Related

- [Code](../assets/code.md)
- [Code Component](../components/code-component.md)
- [Scripts in TypeScript](typescript.md)
