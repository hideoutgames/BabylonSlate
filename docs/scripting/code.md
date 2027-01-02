# Classes in Code

A [Code](../assets/code.md) asset is a class you write in TypeScript or plain JavaScript instead of a graph. It can extend every engine base a graph [Class](classes.md) can (an Actor, an Actor Component, an Object, the Game Instance, a subsystem, a Function Library, a Debug Command, an Editor Utility, a Behaviour Tree node, a Rich Text 2D class or a Custom Easing Curve) or another Code asset, and it works wherever a graph Class of that kind does. Where Code and graphs differ, each section says so.

## Write a class

The source exports one class as its default export. Everything about the class is written there: its name, its parent, its starting values and its Tick settings.

```ts
export default class Door extends Actor {
  openSpeed: number = 90;

  constructor() {
    super();
    this.tickEnabled = true;
  }

  override beginPlay() {
    super.beginPlay();
    this.log("Door ready");
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.addActorLocalRotation({ pitch: 0, yaw: this.openSpeed * deltaSeconds, roll: 0 });
  }

  override destroyed() {
    super.destroyed();
  }
}
```

- `extends` is the class's parent: an engine base such as `Actor`, or another Code class by the name after its `class` keyword. Change it to reparent the class; Haptic records the new parent when you save. A name that is no class is the error **Unknown parent Name.**, as is a parent that was deleted. A Code class cannot extend a graph Class, and two Code classes with the same name cannot be used as a parent.
- The class's name is the name after `class`. Renaming the asset in the **Content Browser** leaves it, and the code of classes that extend it, unchanged. A class cannot be named like an engine class.
- Functions and constants declared before or after the class are yours to use in it.
- The code cannot `import` modules, also not with `import(…)` while it runs, and exports only the class; `import(…)` and `import.meta` are errors in the Code tab. Other `.ts` files in the project (helper modules) are not loaded by Haptic; put shared code in a Code asset your class extends.
- Loops are guarded as graph loops are: with **Infinite Loop Detection** on, a loop that runs more than **Loop Count** times in one tick stops Play and reports **Infinite loop detected** at the class's line ([Runaway loops](../debugging/index.md#runaway-loops)).
- Haptic creates the class's objects, so a constructor must not take required parameters, and must call `super()` first. The constructor runs once when the object's instance is made, before `beginPlay` or `init`. No call is in progress yet, so `this.ctx`, `this.log` and the rest of the script API are not available there: set fields and Tick settings, and do the rest in `beginPlay` or `init`.

## override

`override` marks a method that replaces one of its parent's: an event or function of the engine base, a public method of a Code class it extends, or a [member you inherit](#members-you-inherit) from the engine. Every such method needs it, as a graph Class cannot take its parent's member's name otherwise. New assets and [auto-complete](#override-with-auto-complete) write it for you. The constructor never takes it.

`override` is TypeScript: Haptic removes it with the other types, so it costs nothing when the game runs. Code written in plain JavaScript needs it too. Haptic checks it every time it compiles:

- `override` on a method or field no parent has is an error, such as **Actor has no Fly.** Usually the name is misspelt. A static member never overrides one. The parents' members are the Parent's events and functions, the public methods of Code classes it extends, and the [members you inherit](#members-you-inherit) from the engine on `this`.
- A method that replaces a parent's without `override` is an error, such as **beginPlay overrides Actor's beginPlay; mark it override.** Select **Add Override** beside the problem, under the code, to write it.
- A field named like a parent's member is an error, with or without `override`, such as **tick hides Actor's tick; a field cannot replace it, so rename it.** Only a method replaces a parent's member.
- `override` on the constructor is an error.

- A method a Code parent seals is an error to replace, with or without `override`, such as **open is sealed in Door (@sealed), so it cannot be overridden. Rename this method, or remove @sealed there.** See [Seal a method](#seal-a-method).

Private members (`_name`, `#name`) are not checked. `override` belongs on the same line as the name, or before other modifiers on it: on a line of its own, TypeScript reads it as a field named `override`. In an external editor, the `tsconfig.json` Haptic writes turns on TypeScript's `noImplicitOverride`, so the editor reports the same two mistakes.

## Tick

A class whose parent ticks (an Actor, an Actor Component, the Game Instance, a subsystem) has two properties:

| Property | What it does |
| --- | --- |
| `this.tickEnabled` | Whether `tick` runs. On unless you turn it off. |
| `this.tickInterval` | Seconds of game time between ticks; 0 (the default) ticks every frame. With an interval, `tick` runs on the first frame at or past each interval, with `deltaSeconds` the game time since the last tick, exactly as a graph Class's **Tick Interval** does (actors of one class spread their ticks over the interval). |

An Actor class and the Game Instance have a third:

| Property | What it does |
| --- | --- |
| `this.tickOnPause` | Whether the object ticks while the game is [paused](class/set-game-paused.md). Off unless you turn it on. It is **Tick on Pause** in a graph Class's defaults, and what the code sets replaces the value a child Class or a placed actor has there. |
| `this.beginPlayOnLoad` | Whether an actor runs `beginPlay` when [Load Game](class/load-game.md) makes it. On unless you turn it off, in the constructor. It is **Begin Play on Load** in a graph Class's defaults, and a class of a Scene Layer Actor does not have it. |

New assets set `this.tickEnabled = true;` in their constructor. Set each property in the constructor or in any method at run time; a change takes effect from the next frame. `tickEnabled` and `tickInterval` do not affect `physicsTick`, which runs at every physics step. Behaviour Tree ticks follow the tree, and setting one of these properties in a class whose parent does not have it is a warning, since it does nothing there.

## What each parent gives you

The methods Haptic calls depend on the Parent, as the events and overridable functions of a graph Class do. When you create a Code asset, it starts with the methods in the **New asset** column, each calling its parent's; the others are there for you to add (see [Override with auto-complete](#override-with-auto-complete)).

Every new asset starts with a constructor (see [Tick](#tick)).

| Parent | New asset | Also available |
| --- | --- | --- |
| Object | `init()` | `saveMigration(fromVersion: number)` ([Save games in code](#save-games-in-code)) |
| Actor, Render Target Capture, Scene Streaming Actor and the [default actors](../scenes/actors.md#default-actors) | `beginPlay()`, `tick(deltaSeconds: number)`, `destroyed()` | `physicsTick(deltaSeconds: number)`, `navigationGenerationFinished()`, `portalTraveled(portal: PortalComponent, exitPortal: PortalComponent, yawChange: number)`, `saveMigration(fromVersion: number)` and the [component events](#component-events) |
| Actor Component | `beginPlay()`, `tick(deltaSeconds: number)`, `destroyed()` | `physicsTick(deltaSeconds: number)`, `saveMigration(fromVersion: number)` and the [component events](#component-events) |
| Scene Layer Actor | `beginPlay()`, `tick(deltaSeconds: number)`, `destroyed()` | `physicsTick(deltaSeconds: number)`, `scalabilityChanged(settings: ScalabilitySnapshot)`, `sceneLayerActorSwitchedTo(switcher: SceneLayerActorSwitcher, index: number)`, `sceneLayerActorSwitchedFrom(switcher: SceneLayerActorSwitcher, index: number)`, `saveMigration(fromVersion: number)` and the [component events](#component-events) |
| Scene Layer Actor Switcher | `beginPlay()`, `tick(deltaSeconds: number)`, `destroyed()` | `physicsTick(deltaSeconds: number)`, `scalabilityChanged(settings: ScalabilitySnapshot)`, `sceneLayerActorSwitchedTo(switcher: SceneLayerActorSwitcher, index: number)`, `sceneLayerActorSwitchedFrom(switcher: SceneLayerActorSwitcher, index: number)`, `sceneLayerActorSwitching(previousActor: SceneLayerActor, currentActor: SceneLayerActor, previousIndex: number, index: number)`, `sceneLayerActorSwitched(previousActor: SceneLayerActor, currentActor: SceneLayerActor, previousIndex: number, index: number)`, `saveMigration(fromVersion: number)` and the [component events](#component-events) |
| Game Instance, Game Subsystem | `init()`, `tick(deltaSeconds: number)`, `end()` | `gameLoaded()`, `scalabilityChanged(settings: ScalabilitySnapshot)`, `firstSceneLoaded(sceneName: string)`, `sceneStartLoading(sceneName: string)`, `sceneFinishLoading(sceneName: string)`, `sceneExit(sceneName: string)`, `navigationGenerationFinished()`, `saveMigration(fromVersion: number)` |
| Scene Subsystem | `init()`, `tick(deltaSeconds: number)`, `end()` | `sceneLoaded(sceneName: string)`, `streamedSceneLoaded(streamingActor: SceneStreamingActor, scene: Scene)`, `streamedSceneUnloaded(streamingActor: SceneStreamingActor, scene: Scene)`, `sceneLayerAdded(sceneLayer: SceneLayer)`, `sceneLayerRemoved(sceneLayer: SceneLayer)`, `sceneActorSpawned(actor: Actor)`, `sceneActorDestroyed(actor: Actor)`, `navigationGenerationFinished()`, `saveMigration(fromVersion: number)` |
| Function Library, Editor Function Library | An empty class: its methods are the library's functions | |
| Debug Command | `run()` | |
| Editor Utility Object | `editorBeginPlay()`, `editorStartup()`, `sceneOpen()`, `sceneSaved()`, `editorShutdown()` | |
| BT Task | `activate(): "success" \| "failure" \| "running"`, `tick(deltaSeconds: number): "success" \| "failure" \| "running"`, `abort()` | |
| BT Decorator | `evaluate(): boolean` | |
| BT Service | `tick(deltaSeconds: number)` | |
| Rich Text 2D Appear Mode | `letterAppear(letter: RichText2DLetter, alpha: number)` | |
| Rich Text 2D Letter Effect | `updateLetters(letters: RichText2DLetter[], deltaSeconds: number, strength: number)`, `getKeys(): string[]` | |
| Rich Text 2D Decorator | `getTag(): string`, `decorate(value: string, content: string, component: ActorComponent): string` | |
| Custom Easing Curve | `evaluate(alpha: number): number` | |

- Each method runs when the matching graph event or function would, with the same values as its parameters. Inside `destroyed()` the object is still valid, as in a graph's **Event On Actor Destroyed**; it counts as destroyed once the method returns, and an `await` there never resumes. A Code asset whose Parent is another Code asset gets the methods of the engine base at the root.
- Where Haptic reads a result, the method returns it: a BT Task's `activate` or `tick` returns `"success"` or `"failure"` to finish the task (`"running"`, or nothing, keeps it running; an `async` method finishes it when it resolves), a BT Decorator's `evaluate` its condition, a Custom Easing Curve's `evaluate` the curve's value, a Rich Text Decorator's `decorate` the markup, and a Debug Command's `run` can return a string as the command's output.
- `super.<method>(…)` runs the parent class's version, which is how a Code asset that extends another builds on it. For an engine Parent it does what the engine does when a Class does not override the method: nothing for events, `true` for a decorator, `"running"` for a task, Linear for a curve, an empty tag or no markup for a decorator.
- A Debug Command's `run` parameters are its arguments, and `this.ctx.reportCommand(success, output)` reports a failure. See [Debug Commands](#debug-commands).
- A Function Library's methods are functions every graph can call, and other Code calls them through the library's name ([Function Libraries](#function-libraries)); its fields are shared by every call. An Editor Function Library and an Editor Utility Object run in the editor only, in a trusted project, as their graph versions do.
- `tick` follows `this.tickEnabled` and `this.tickInterval` ([Tick](#tick)); with an interval, `deltaSeconds` is the time since the last tick. Behaviour Tree ticks follow the tree.
- `physicsTick` runs before every physics step, as [**Event Physics Tick**](class/event-physics-tick.md) does, with the step's length as `deltaSeconds`; `this.tickEnabled` and `this.tickInterval` do not apply to it. Only a class that writes it runs it, marked `override` like any other.

The constructor and methods are written only when the asset is created. Changing `extends` later changes nothing else.

## Component events

An Actor class reacts to the events of its components with methods, as a graph Class does with an event node on a component (**Event On Begin Overlap**, **Event On Click** and the rest). Each method runs for any component of the actor that sends the event, and its last parameter is that component:

```ts
export default class Sensor extends Actor {
  override beginOverlap(instigator: Actor, component: ActorComponent) {
    super.beginOverlap(instigator, component);
    this.log(Engine.Object.getDisplayName(instigator), "entered", Engine.Object.getDisplayName(component));
  }

  override hit(hitResult: HitResult, otherActor: Actor, location: Vector3, normal: Vector3, component: ActorComponent) {
    this.log("hit by", Engine.Object.getDisplayName(otherActor));
  }

  override click(component: ActorComponent | null) {
    this.log("clicked", component === null ? "the actor" : Engine.Object.getDisplayName(component));
  }
}
```

| Method | Parameters before `component` | Sent by |
| --- | --- | --- |
| `hit` | `hitResult: HitResult, otherActor: Actor, location: Vector3, normal: Vector3` | Collider |
| `beginOverlap`, `endOverlap` | `instigator: Actor` | Collider |
| `movementStarted`, `movementStopped`, `movementJumped`, `movementLeftGround`, `movementLanded` | `velocity: Vector3, speed: number` | Movement |
| `portalActorTraveled` | `actor: Actor, exitPortal: PortalComponent, yawChange: number` | Portal |
| `textChanged` | `text: string` | Text 3D, 2D Text, 2D Rich Text |
| `letterShown` | `index: number, character: string` | 2D Rich Text |
| `appearFinished`, `disappearFinished` | none | 2D Rich Text |
| `audioFinished` | none | Audio |
| `particlesFinished` | `reason: ParticlesFinishedReason` | Particle |
| `mouseEnter`, `mouseLeave`, `click`, `pressStart`, `pressEnd` | none; `component` is `ActorComponent \| null` | 2D Button, or the Scene Layer actor itself |
| `focusEnter`, `focusLeave`, `focusActivate` | none | 2D Button, 2D Focus Target and the 2D controls that take focus |
| `uiValueChanged` | `value: number` | 2D Slider, 2D Numeric Input, 2D Progress Bar |
| `uiRangeChanged` | `lowerValue: number, upperValue: number` | 2D Range Slider |
| `uiCheckedChanged` | `checked: boolean` | 2D Checkbox, 2D Radio Button, 2D Toggle |
| `uiTextChanged`, `uiTextSubmitted` | `text: string` | 2D Text Input |
| `uiSelectionChanged` | `index: number, value: string` | 2D Dropdown |

- The parameters are the values the event node gives, in the order the node shows them. To tell components apart, compare `component` with one you hold, such as [`this.play`](#components-by-name), or read its name with `Engine.Object.getDisplayName(component)`.
- `hit`, `beginOverlap` and `endOverlap` run once for each Collider of the actor that touches or overlaps, with that Collider as `component`. An actor that stands on three of its Colliders runs `hit` three times a physics step. To react once, compare `component` with the one you mean.
- They run when the graph event would, with the same values: not at all while the actor's **Generate Hit Events** or **Generate Overlap Events** is off, and never after the actor is destroyed. A component that is gone by then is passed as `null`.
- A pointer on a Scene Layer actor with several 2D Buttons that does not say which one reaches the actor itself, as it reaches an event node set to no component in a graph: `mouseEnter`, `mouseLeave`, `click`, `pressStart` and `pressEnd` then run with `component` `null`, on the actor's own class only.
- An Actor Component class (and a [Code Component](../components/code-component.md)) has the same methods: they run for the events of the components of the actor it is on, with `this.self` the component and `this.owner` the actor. The actor's own method runs first, then each component's, in the actor's component order.
- None is in a new asset; [auto-complete](#override-with-auto-complete) writes them. `super.<method>(…)` runs the parent class's, and does nothing for an engine Parent.
- These names are only events on an Actor or an Actor Component. On any other Parent, such as the Game Instance, a method called `click` or `hit` is an ordinary function graphs can call.

## Debug Commands

A Code asset whose Parent is Debug Command is a console command, as a graph Class with **Event On Command Run** is. Its `run` method runs when you type the command, and its parameters are the command's arguments:

```ts
export default class Heal extends DebugCommand {
  static override debugCommand: DebugCommandInfo = {
    name: "heal player",
    description: "Restores full health.",
    category: "Cheats",
  };

  override run(amount: number, mode: "add" | "set" = "set"): string {
    return `${mode} ${amount}`;
  }
}
```

- `static override debugCommand` sets the command's **Command Name**, **Description** and **Category**, as the event's settings do. Each is optional: without a name the command is the class's name in lower case (`Heal` is `heal`), and without a category it is **game**. Write each as text in quotes; anything else is reported as a problem, and so is the name of an engine command.
- Each parameter of `run` is an argument by its name: `string` is text, `number` a number, `boolean` true or false, and a list of words in quotes (`"add" | "set"`) a choice of those words. A parameter with a default or `?` is optional, and its default is what the console shows. Any other type, or none, is reported as a problem.
- `run` can return a string as the command's output.
- Only a class that writes its own `run` is a command, as only a graph Class with its own **Event On Command Run** is. A Code asset that extends a Code Debug Command and writes `run` again is a command of its own, with its own `debugCommand`; one that does not is no command.
- Annotate `debugCommand` with `DebugCommandInfo`, as above, when a Code asset extending it will name its own: an external editor then accepts the child's.
- Debug Commands are included in every build, as graph Debug Commands are.

## After changing the Parent

Haptic checks the class against the parent its `extends` names every time it compiles, so problems appear in the list under the code (and as underlines in it) as soon as you change it, and go away when you fix them or change it back:

- A method named after an event or function of another engine base, which this Parent never calls, is an error, such as **Game Instance has no Begin Play; it will never run.** Rename it, or delete it. The [component events](#component-events) are the exception: on another Parent their names are ordinary functions, and only `override` on one is an error (**Game Instance has no Begin Overlap.**).
- `super.<method>()` where no parent has that method is an error at the call, such as **Game Instance has no Begin Play.**
- An override that takes more required parameters than Haptic passes is a warning: the extra parameters are always `undefined`.

Errors stop **Play** and packaging and mark the asset **Compile Error**; warnings do not. Methods and fields with names no parent has, and private members (`_name`, `#name`), are never checked. The [override](#override) checks run at the same time.

## The object and the script API

| Member | What it is |
| --- | --- |
| `this.self` | The engine object the class runs on: the actor, the component, the Game Instance or the object. For a Behaviour Tree node, the actor whose tree runs it; for an Editor Utility Object, the one object the editor starts for its class; for a Function Library or a Debug Command, null. |
| `this.owner` | For a component, its actor; otherwise null. |
| `this.ctx` | The script API graph nodes run, untyped. Prefer the [members you inherit](#members-you-inherit), the [components' members](#components-in-code) and the [engine functions](#calling-engine-functions), such as `this.addActorLocalRotation(…)` or `await Engine.Timers.delay(1)`, which your code editor checks. Its [variable calls](typescript.md#the-script-api) take a field by the name graphs show, `"Max Health"` for `maxHealth`. |
| `this.deltaSeconds` | The seconds the current tick covers. |
| `this.log(...values)` | Writes the values to the **Output Log**. |
| `this.print(value, duration?)` | Shows the value on screen for `duration` seconds (2 by default), as **Print** does. |
| `this.destroy()` | Destroys the actor (for a component, its actor). |

`this.ctx` belongs to the call Haptic is making: use it inside methods Haptic calls, not from a timer or a promise you keep for later. An `async` method that is [awaited or returned](#await-or-return-async-methods) keeps it after each `await`:

```ts
override async beginPlay() {
  await this.ctx.delay(2);
  this.log("two seconds later");
}
```

In a Code tab, typing `this.` suggests the class's own fields and methods first, then the public fields and methods of the Code classes it extends (nearest first, each marked with the name of the class that declares it), then these members (and `tickEnabled` and `tickInterval` where the parent ticks), then the [members you inherit](#members-you-inherit) from the engine. A name your class or a nearer parent declares is listed once, as that one. Choosing a method writes its call, with the cursor between the parentheses when it takes parameters. Members whose names start with `_` or `#`, and static members, are not suggested. Nothing is suggested in comments and text, so Enter there starts a new line. A parent's members come from its last save. `this.ctx.` suggests the script API. After a reference to a component or another engine object whose class the code tells, such as `movement.` after `const movement = this.getComponent(MovementComponent)`, or a field or parameter typed `MovementComponent`, it suggests that object's members with their types.

## Override with auto-complete

On an empty line in the class body (not inside a method), start typing a method name or ask for completions (the completion key in **Keybinds**, or **Complete** on the touch key bar). The list offers a constructor when the class has none, and every method of the class's parents that it does not define yet, with its parameters and return type: the Parent's events and functions, and the public methods of Code assets it extends. After them come the methods you [inherit from the engine](#members-you-inherit), marked **Engine Member**, such as `getActorLocation`. Choosing one writes the whole method, marked `override`, its body calling `super` (and returning the parent's result where there is one), and puts the cursor in the body:

```ts
override setActorLocation(location: HapticVector3, teleport?: boolean): void {
  super.setActorLocation(location, teleport);
}
```

- An engine member's method is written with the parameter and return types `haptic.d.ts` gives it, so an external editor accepts it. One that waits, such as a tween, is written `async` and awaits the engine's.
- Engine variables, such as a switcher's `initialIndex`, are not offered: a field of that name hides the engine's.
- The engine members appear once the engine functions have loaded, a moment after you open the first Code asset; until then the list has the rest.

Inside a method, typing `super.` lists the parents' methods, including those of every Code class further up.

## Members you inherit

A class also has the engine's functions for its own kind of object on `this`, as a graph of that Parent has them with **Self**:

```ts
export default class Door extends Actor {
  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.addActorLocalRotation({ pitch: 0, yaw: 90 * deltaSeconds, roll: 0 });
    if (this.getActorLocation().y < -10) this.destroyActor();
  }
}
```

- **Which:** every [engine function](engine-functions.md) that acts on an object of the Parent's kind (its **Target** shows **Self**, or is the object it reads, writes or moves), with that object as `this`: an Actor class has `this.getActorLocation()`, `this.setActorLocation(location)`, `this.teleport(…)` and the rest; an Actor Component class has `this.getComponentRelativeLocation()`, `this.setVisibility(…)` and the rest; every class with an object has `this.getDisplayName()`. Engine classes' own variables and functions come too, such as a Scene Layer Actor Switcher's `this.currentIndex` (read-only) and `this.initialIndex`. A class that extends a [default actor](../scenes/actors.md#default-actors), such as `Text3DActor` or `LightActor`, has its component's variables and functions, which act on that component: `this.setText("Score")`, `this.text`, `this.intensity`. Only Class assets extend the 2D default actors. Where one would take the name of an engine function of the actor, the engine function wins. Nodes made for one component, such as **Set Light Intensity**, take a default actor in graphs, but their `Engine.*` functions still take the component. Classes with no object, such as a Function Library or a Debug Command, have none.
- **Scene Layer elements:** the Render Transform and layout functions (`this.setRenderTransformTranslation(…)`, `this.getLayoutSlot()`, `this.setSizeLimits(…)` and the rest) and their tweens act on a Scene Layer actor or a component on one, so only Scene Layer Actor classes (a switcher included) and Actor Component classes have them. Other classes, such as the Game Instance or a world Actor, call them as `Engine.SceneLayer.<function>(target, …)` on an element they hold. **Get Post-Process Entry** reads a Scene's or the Scene Layers' passes, which no Code class is, so it is on none.
- **Names** are the engine functions' own: `this.getActorLocation()` is `Engine.Transform.getActorLocation(this.self)`, with the same parameters after the object and the same result. The [Engine Functions](engine-functions.md) page marks them.
- **Your own members win**: a method or field of your class (or a Code class it extends) with the same name is used instead. It overrides the engine's, so mark it `override` ([override](#override)); without it, it is an error. In the method, `super.<name>(…)` runs the engine's, as for any parent's method ([auto-complete](#override-with-auto-complete) writes it). A field with an inherited member's name is an error, as it would hide the engine's. Defining a method with such a name changes only what your code calls on the object: the engine never calls these members.
- They work in every method, after an `await` and in a Global Event handler, as the engine functions do. In a constructor there is no call in progress yet, so they throw.
- They cost nothing unless used: only the members your project's Code names are added, to all objects of their kind. While your code runs, another object of that kind has them too: `other.getActorLocation()` works on any Actor you hold ([Other objects](#other-objects)). Reading `this[name]` adds every member of the class's kind, and is reported as a warning.

## Calling engine functions

The engine's nodes are also functions you call from code, under `Engine`, by category:

```ts
override async beginPlay() {
  Engine.Transform.setActorLocation(this.self, { x: 0, y: 2, z: 0 });
  const hit = Engine.Physics.lineTrace({ x: 0, y: 2, z: 0 }, { x: 0, y: -10, z: 0 });
  if (hit.hit) this.log("ground at", hit.distance);
  await Engine.Timers.delay(1);
  Engine.Audio.playSound2d(this.clickSound);
}
```

Here `clickSound` is a field of the class holding an Audio asset (`clickSound: Audio | null = null;`).

- **Names**: `Engine.<Category>.<function>`. The category is the node's category in **Add Node** without spaces (**Scene Layer** is `SceneLayer`), and the function is the node's title in camelCase: **Set Actor Location** is `setActorLocation`, **Sin (Degrees)** is `sinDegrees`, **Spawn Actor Deferred** is `spawnActorDeferred`.
- **Parameters** are the node's inputs, in the order the node shows them. A parameter whose pin has a default can be left out only when every parameter after it can be too (`?` on the [Engine Functions](engine-functions.md) page): it then has the value its pin has with nothing connected, its default, or **Self** for a **Target** that shows **Self**, so `Engine.Transform.getActorLocation()` reads this actor's location. Arguments go by position, so a parameter with a default that a required one follows is written: pass `undefined` for its default (`| undefined` on the page), as in `Engine.Transform.setActorLocation(undefined, { x: 0, y: 2, z: 0 })`. `null` is not the default: it is None. The same function as a [member](#members-you-inherit) takes no object, so `this.setActorLocation({ x: 0, y: 2, z: 0 })` moves this actor.
- **Results**: a node with no outputs returns nothing, one with one output returns that value, and one with several returns an object with a field per output, named in camelCase: `Engine.Physics.lineTrace` returns `{ hitResult, hit, location, normal, distance, actor }`. A node that ends in **Completed** or **Failed** returns its outputs either way; its `error` is empty on success. [Cast to](class/cast-to.md) ends in **Success** or **Failed** and returns its **Result** either way, which is None when the cast fails.
- **Waiting**: a node that takes time, such as **Delay**, a tween or **Load Asset (Async)**, is an `async` function. Call it with `await` inside an `async` method; calling one without `await` in a method that is not `async` is reported as a problem. If the object is destroyed while it waits, the method stops there, as a graph does. An `await` of a tween goes on when the tween is over, as its node runs **Completed**: also in the frame after a newer tween of the same value ended it, its target was destroyed, or it could not start because its Target is empty or cannot be tweened (which is also reported). An `await` of **Set Material Instance** or **Set Material Texture Parameter** goes on too when a later one replaces it or its mesh is destroyed: the first hands you the Material Object of the later one, or `null` for a destroyed mesh. A tween you start without `await` is left to run. An `await` of a graph Class's function that waits ends the method when another call replaces that wait, such as a [Retriggerable Delay](class/retriggerable-delay.md) called again, and a function you started without `await` then ends by itself.
- **Values** are plain JavaScript: numbers, strings, booleans, `{ x, y, z }` vectors, `{ pitch, yaw, roll }` rotators, arrays and `Map`s. A function never changes an array or `Map` you pass it. To change your own, use JavaScript: `push`, `splice`, `sort`, `reverse` and `length = 0` on an array, `set`, `delete` and `clear` on a `Map`.
- **Copies**: the engine keeps a copy of a vector, Structure, array or `Map` you pass, and what it gives you is yours to change. After `const at = this.getActorLocation()`, `at.x += 1` moves nothing until you call `this.setActorLocation(at)`. Only `Engine.SaveGame.getSaveData()` gives the [live record](#save-games-in-code).
- **Add**, **Subtract**, **Multiply**, **Divide** and **Negate** take numbers and vectors: two numbers give a number, two vectors of one size that size, and a vector with a number (on either side) that vector, so `Engine.Math.add({ x: 1, y: 2 }, 3)` is a Vector2 and `Engine.Math.add(1, 2)` a number. Your code editor knows which.
- **Tags** functions take and return Tags as graphs hold them, such as a Tag variable's value, and know your project's Tags: `Engine.Tags.matchesTag(this.team, this.enemyTag)`.
- **Development Only** functions, such as `Engine.Debug.printString` and the Draw Debug functions, do nothing in a packaged game that leaves Development Only nodes out, as those nodes do in graphs.
- Using `Engine` or `Math` as a value, such as `const all = Engine`, puts every engine function into the class's compiled code, and is reported as a warning.

Engine functions belong to the call Haptic is making, as `this.ctx` does: use them in the methods Haptic calls, in functions those methods call, including after an `await` when the call is [awaited or returned](#await-or-return-async-methods), and in functions you pass to an engine function to run later ([Timers](#timers)), not from a JavaScript `setTimeout` or a promise callback you keep for later. `for await` loops are not supported in a class that calls engine functions; `await` each value in a plain loop instead. Only a callback that runs right after an `async` method finishes, in the same turn, still reaches that method's call. Typing a name in a Code tab suggests `Engine`, and typing `Engine.` lists the categories, and `Engine.Actor.` the functions with their parameters and what they do. [Engine Functions](engine-functions.md) lists them all.

### Using assets in code

To use an asset in code, choose **Copy Asset Reference** on it in the **Content Browser** and paste the reference into `Engine.Assets.loadAsset`:

```ts
override async beginPlay() {
  const click = Engine.Assets.loadAsset<Audio>("assets/Sounds/Click.hasset#3f2a…");
  Engine.Audio.playSound2d(click);

  const enemy = Engine.Assets.loadAsset<Class>("assets/Enemy.class.hasset#91c4…");
  await Engine.Actor.spawnActor(enemy);
}
```

- `loadAsset` gives what an asset or class pin holds in a graph, so its result works wherever an engine function takes that asset. For a Class or Code asset it is the class, ready for spawning and creating objects.
- The type in `<…>` is the asset type the code expects, such as `Texture`, `Audio`, `Material` or `Class` (for Class and Code assets). Haptic checks it when the code runs: an asset of another type stops the method with an error naming the class, the line, the type expected and the type found. A name that is no asset type is a problem in the Code tab. In plain JavaScript, pass the type as text: `loadAsset(reference, "Texture")`. Without a type nothing is checked.
- A reference written as text in the call is part of the class: the asset is loaded with it in Play and packed into exported games, it shows in **Show References**, and it keeps working after you rename or move the asset (the reference's ID finds it; the path in it is only a hint). A reference that does not exist is a warning.
- A reference the code builds while it runs, such as from a field or by joining text, works in the editor when the asset is loaded, but Haptic cannot know it in advance, so the asset may be missing from an exported game: such a call is a warning.
- `loadAsset` does not wait: it finds an asset that is already loaded. To load an asset later, as a graph does with **Load Asset (Async)**, use `await Engine.Assets.loadAssetAsync(asset)`.

### Global Events in code

Code calls and receives [Global Events](../assets/global-event.md) by their reference (**Copy Asset Reference** on the Global Event in the **Content Browser**), with the fields as an object keyed by the field names:

```ts
override beginPlay() {
  Engine.GlobalEvents.bind<{ Points: number }>("assets/Scored.globalevent.hasset#4b1e…", (fields) => {
    this.score += fields.Points;
  });
}

addPoints(points: number) {
  Engine.GlobalEvents.call("assets/Scored.globalevent.hasset#4b1e…", { Points: points });
}
```

- `call` runs the event as **Call Global** does: every receiver, graph or code, in the order they started listening, before the call returns.
- `bind` makes the object whose method is running receive the event: the handler runs as a call on that object, so `this.ctx` and the engine functions work in it, also after an `await`. It returns a function that stops it. Binding the same handler again does nothing, and the binding ends when the object is destroyed or the code is reloaded. A class with no object, such as a Debug Command, cannot bind.
- Graphs listen from the moment their object loads; code listens from when it binds, usually in `beginPlay` or `init`. Binding in a constructor is not possible: there is no call in progress yet.
- The type in `<…>` is for you and your editor: write the fields as the Global Event has them. Haptic checks `call` when it runs, against the event's fields as they are now: a missing field, a field the event does not have and a value of the wrong kind (a number, text, an array…) stop the call with an error naming the class and the line, and no receiver runs. When the reference and the fields are written in the call, the field names are checked in the Code tab already. A handler's own parameter types cannot be checked.
- A reference written in the call is part of the class, as for `loadAsset`; one built while the code runs is a warning.

### Input in code

Code reacts to [Input Actions and Input Axes](../input/index.md) by binding them, and reads them at any time, by their reference (**Copy Asset Reference** on the asset in the **Content Browser**):

```ts
override beginPlay() {
  Engine.Input.bindAction("assets/Jump.inputaction.hasset#4b1e…", {
    started: () => this.log("jump"),
    released: (input) => this.log("landed after", input.lastHeldSeconds),
  });
}

override tick(deltaSeconds: number) {
  const move = Engine.Input.getAxisValue<HapticVector2>("assets/Move.inputaxis.hasset#77aa…");
  this.log("move", move.value.x, move.value.y);
  if (Engine.Input.isKeyDown("Space")) this.log("boost");
}
```

`bindAction` and `bindAxis` run the handlers you give for `started`, `held` and `released` exactly when [Event Input Action](class/event-input-action.md) and [Event Input Axis](class/event-input-axis.md) run those pins on a graph Class of the same object: **Started** once when the input becomes active, **Held** every tick while it is, including the first, **Released** once when it stops. Each handler receives one object:

| Field | Value |
| --- | --- |
| `value` | `true` or `false` for an action; a number, or `{ x, y }`, for an axis. `started` gets the last value of the tick that was not at rest, also for a quick tap, and `released` the one at rest. |
| `heldSeconds` | How long the current press has lasted; 0 once it is released. |
| `lastHeldSeconds` | How long the last press lasted, so `released` reads it here. |

The other input events bind the same way, each handler receiving the event's values as one object:

| Function | Runs like | Handler receives |
| --- | --- | --- |
| `bindAnyKey(handler)` | [Event On Any Key Pressed](class/event-on-any-key-pressed.md) | `{ key }` |
| `bindGamepadConnected(handler)`, `bindGamepadDisconnected(handler)` | [Event On Gamepad Connected](class/event-on-gamepad-connected.md), [Disconnected](class/event-on-gamepad-disconnected.md) | `{ index }` |
| `bindTouch({ began, moved, ended })` | [Event On Touch Began](class/event-on-touch-began.md), [Moved](class/event-on-touch-moved.md), [Ended](class/event-on-touch-ended.md) | `{ touch, finger, position }`, plus `delta` when moved and `cancelled` when ended |

- **When**: a binding runs in its object's tick, before `tick`, where a graph Class's input events run, so it follows the same rules: nothing while the actor's tick is off or the game is paused (unless it has **Tick on Pause**), and nothing for an object that is still loading or in a paused Scene Layer, and nothing for an object the [input mode](class/set-input-mode.md) gives no input (one `released` first for what it held when the pause began or the mode changed, and nothing from a key, button or finger still held when the game resumes or input returns until it is pressed again). Bindings run after the input events of the object's graph Class, in the order the code bound them. Within one tick a binding runs `released`, `started`, then `held` when the input is held again, and `started` then `released` for a quick tap, as the event node does.
- **On the object**: a handler runs as a call on the object whose method bound it, so `this.ctx`, the engine functions and `await` work in it.
- **Lifetime**: each function returns a function that unbinds. Binding the same handlers object again does nothing, and a binding ends when its object is destroyed or the code is reloaded. A class with no object, such as a Function Library or a Debug Command, cannot bind, and binding in a constructor is not possible: there is no call in progress yet.
- **Behaviour Tree nodes** bind on the actor whose tree runs them, and the bindings run in that actor's tick. An actor whose class runs no script never ticks, so binding there is an error naming your class and line; bind input in the actor's own class instead.
- **References**: the first argument of `bindAction`, `bindAxis`, `getActionValue` and `getAxisValue` is the Asset Reference, or what an Input pin or `loadAsset` gives for the asset. A reference written in the call is part of the class, as for `loadAsset`. One that does not exist, or names an asset that is not an Input Action (or Input Axis), is a warning; so is one built while the code runs. When the call runs, an asset that is not in the game, or of the other kind, stops it with an error naming the class and the line.

Reading input works in any method, also in a class with no object, and sees this tick's input, whichever object reads it, unless the [input mode](class/set-input-mode.md) keeps it away: after `Engine.Input.setInputMode("Layers Only")` only Scene Layer objects (the layer, its actors and their components) read input, and an object outside them reads keys, the cursor, touches and device motion at rest and hears no gamepad connections; a class with no object counts as outside. When input returns, a control still held from before stays away from it until released, as in [Set Input Mode](class/set-input-mode.md). `"Scene Only"` silences only Scene Layer controls, never code. `Engine.Input.getInputMode()` returns the mode.

| Function | Returns |
| --- | --- |
| `getActionValue(action)`, `getAxisValue(axis)` | `{ value, started, held, released, heldSeconds, lastHeldSeconds }`: the input's value and whether it started, is held or was released this tick. In `<…>`, write the axis value's type (`number` or `HapticVector2`). |
| `isKeyDown(key)` | Whether a key, mouse button, gamepad button, trigger or stick direction is held now. It reads the control itself, so a held modifier never hides it, unlike a binding that [stands aside for a modifier](../input/index.md#how-controls-combine). Keys are named as the **Key** pins name them, such as `"Space"`, `"KeyW"`, `"MouseLeft"` or `"Gamepad1Button0"`. |
| `getPressedKeys()` | The keys newly pressed this tick, in the order they were pressed, as **Event On Any Key Pressed** sees them. |

### The screen in code

| Function | Returns |
| --- | --- |
| `Engine.Camera.projectWorldToScreen(worldLocation)` | `{ screenPosition, behindCamera }`, as [Project World to Screen](class/project-world-to-screen.md). |
| `Engine.Camera.deprojectScreenToWorld(screenPosition)` | `{ worldOrigin, worldDirection, worldLocation }`, as [Deproject Screen to World](class/deproject-screen-to-world.md). |

### Timers

Where a node takes an **Event**, such as **Set Timer by Event**, its function takes a function: a method (`this.blink`) or an arrow function (`() => this.blink()`). It runs later as a call on this object, as the graph's custom event would:

```ts
export default class Blinker extends Actor {
  blinks: number = 0;
  timer: TimerHandle = { Id: 0 };

  override beginPlay() {
    // Every half second, starting half a second from now.
    this.timer = Engine.Timers.setTimerByEvent(this.blink, 0.5, true);
  }

  blink() {
    this.blinks += 1;
    this.log("blink", this.blinks);
    if (this.blinks === 3) {
      Engine.Timers.clearTimerByHandle(this.timer);
      this.log("done");
    }
  }
}
```

- `setTimerByEvent(event, time, looping, initialStartDelay)` returns a `TimerHandle`, which the other `Engine.Timers` functions take: `clearTimerByHandle`, `pauseTimerByHandle`, `unpauseTimerByHandle`, `isTimerActiveByHandle`, `isTimerPausedByHandle`, `doesTimerExistByHandle`, `getTimerRemainingTimeByHandle` and `getTimerElapsedTimeByHandle`. They fire, loop, pause and report times exactly as the nodes do.
- The function runs as a call on this object: `this` is the object, even for a method passed as `this.blink`, and `this.ctx`, the engine functions and `await` work in it.
- The same function is the same event. Passing it again restarts its timer, as setting a graph event's timer again does. A new arrow function is a new event each time, so `setTimerByEvent(() => this.blink(), …)` twice runs two timers; keep the function in a field or pass a method to restart one.
- The timer ends when the object is destroyed, without running, and when Play stops. Reloading the code also ends it, as it ends [Global Event](#global-events-in-code) bindings; a graph's timer keeps running its event's new version.
- A class with no object, such as a Function Library or a Debug Command, cannot pass a function: the Code tab reports it.
- Passing a value that is not a function, such as `"blink"`, is reported in the Code tab; `null` is reported when it runs, as an Event with nothing connected is.

### Save games in code

Read and write the default [Save Game](save-games.md)'s fields by name, as the **Get Save** and **Set Save** nodes of each field do, and migrate an older save in a `saveMigration` method:

```ts
export default class Progress extends GameInstance {
  override async init() {
    Engine.SaveGame.registerSaveMigration(1);
    const loaded = await Engine.SaveGame.loadGame();
    if (loaded.errorCode === "missing") await Engine.SaveGame.newGame();
    this.log("coins", Engine.SaveGame.getSaveField("Coins"));
  }

  addCoins(amount: number) {
    Engine.SaveGame.setSaveField("Coins", Engine.SaveGame.getSaveField<number>("Coins") + amount);
  }

  // Version 1 counted coins in hundreds.
  override saveMigration(fromVersion: number) {
    if (fromVersion === 1) Engine.SaveGame.setMigrationField("Coins", Engine.SaveGame.getMigrationField<number>("Coins") * 100);
  }
}
```

- `getSaveField(name)` and `setSaveField(name, value)` take the field's name as the Save Game shows it. Values are checked and converted as the nodes do: a Map field reads as a `Map` and an Actor Reference field as the actor. A field the Save Game does not have stops the method with the node's error. A value of the wrong type is reported as an error, the field keeps its value and the method goes on. After renaming a field, change the name in your code too.
- `Engine.SaveGame.getSaveData()` is the live record of every field, by name, as [Get Save Data](class/get-save-data.md) gives it. Writing to it skips the checks until **Save Game** fails with `invalid`, so write with `setSaveField`.
- `Engine.SaveGame.isLoading()` is `true` while a load of a save runs its events, as [Is Loading](class/is-loading.md) tells. After an `await` it is `false` again.
- `saveMigration(fromVersion)` runs for each step registered with `Engine.SaveGame.registerSaveMigration`, as [Event On Save Migration](class/event-on-save-migration.md) does. Inside it, `getMigrationField` and `setMigrationField` read and change the staged save, by a field's name, or by its permanent ID for a field you removed. Throwing an error cancels the load and keeps the original save. Any class with an object can have it: Actors, components, the Game Instance, subsystems and Objects. [Override with auto-complete](#override-with-auto-complete) writes it.

`Engine.SaveGame.loadGame()` also loads a save made in another Scene: the fields load, the saved actors are skipped, `actorsRestored` is `false`, and `savedScene` is the Scene the save was made in. To restore the actors too, change to that Scene and load again ([Games with several levels](save-games.md#games-with-several-levels)):

```ts
export default class Levels extends GameInstance {
  resuming = false;

  override async firstSceneLoaded(sceneName: string) {
    const loaded = await Engine.SaveGame.loadGame();
    if (loaded.errorCode !== "" || loaded.actorsRestored) return;
    this.resuming = true;
    Engine.Scene.changeScene(loaded.savedScene);
  }

  override async sceneFinishLoading(sceneName: string) {
    if (!this.resuming) return;
    this.resuming = false;
    await Engine.SaveGame.loadGame();
  }
}
```

### Math

In code, `Math` is JavaScript's `Math`, unchanged, plus the engine's math: the functions of the **Math**, **Vector**, **Rotator** and **Quaternion** categories. `Math.floor`, `Math.max` and `Math.PI` work as in any JavaScript, and `Math.lerp(0, 10, 0.5)`, `Math.clamp`, `Math.normalizeVector3` and `Math.combineRotators` are the engine's. Where JavaScript already has a member of the same name (`abs`, `min`, `max`, `floor`, `ceil`, `round`, `sign`, `sqrt`, `exp`), `Math` keeps JavaScript's; the engine's version is under `Engine.Math`. They differ where the engine keeps math in numbers: `Math.sqrt(-4)` is `NaN`, and `Engine.Math.sqrt(-4)` is 0.

### What is not a function

Some nodes have no function, because code already has a way to do it or because they only make sense in a graph:

- Flow control and events (**Branch**, loops, **Sequence**, **Gate**, **Switch on Tag** and the **Event** nodes) and the **Select** nodes: use `if`, `switch`, loops, `await`, `a ? b : c` and the class's methods, which Haptic calls for the Parent's events ([What each parent gives you](#what-each-parent-gives-you)).
- Variables, function calls, **Make** and **Break** of plain values (vectors, rotators, colors, numbers), **Make Structure**, **Break Structure**, **Set Structure Members** and **Execute Script**: use fields, method calls, object literals, property access, spread and code. [Call Parent Function](class/call-parent-function.md) is `super.<method>(…)` in an overriding method.
- Nodes set up in the node's details rather than its pins, such as the Enum nodes, **Make Array**, **Make Map**, **Math Expression**, **Format String**, **Log** (use `this.log`), **Select by Tag**, **Read Data Entry**, a Scene's **Get Actor** and **Get Component**, **Get Component Ref** and the Timeline Clip and Timeline Proxy nodes. The Save Game field nodes and **Find Array Item by Field** are the exceptions: their functions take the field's name ([Save games in code](#save-games-in-code); `Engine.Array.findArrayItemByField(array, field, value)`). The Data Tree, Timeline Clip and Timeline Proxy nodes among them have no Code form: call them from a graph.
- Nodes that write a variable passed by reference: the seeded **Random** nodes, the value tweens (**Tween Float** and the others that tween a variable; the actor, component and layout tweens are functions), **Assign Tag**, **Clear and Invalidate Timer by Handle** (call `clearTimerByHandle` and reset your handle), and the nodes that change an array, map or TagContainer variable, such as **Append Array Item**, **Sort Array**, **Sort Array by Field**, **Shuffle Array**, **Set Map Value** and **Add Tag**. Change your own arrays and `Map`s with JavaScript (`push`, `splice`, `sort`, `Map.set`, `Map.delete`); shuffle one with `Engine.Random.shuffleArray(array)`, which reorders it in place from the global seed exactly as **Shuffle Array** does; and build a TagContainer with `Engine.Tags.unionTags` and `Engine.Tags.differenceTags`.
- **Is Loading**, which answers by the output that runs: use `if (Engine.SaveGame.isLoading())`.
- **Play Slot Animation**, which ends in several outputs that one result cannot tell apart: play slot animations from a graph.
- Event Dispatcher nodes (declare a dispatcher as a field and use its methods, see [Event Dispatchers](#event-dispatchers)), Global Event nodes (use `Engine.GlobalEvents`, above), the input events (use `Engine.Input`'s bindings, above), **Call Interface** (use `Engine.Interfaces`, see [Interfaces](#interfaces)), **Get** *Subsystem* (use `Engine.Subsystems.get`, see [Subsystems](#subsystems)), Animation Graph nodes (a Code class cannot be an Animation Graph's script), editor-only nodes and nodes that extensions add.
- Calls of your project's Function Library functions: call them through the library's name ([Function Libraries](#function-libraries)).

If your source declares its own `Engine` or `Math` at the top level, the code uses yours.

## Variables and starting values

A field with a starting value is a variable of the class:

```ts
health: number = 100;
label = "Door";
spawnPoint = { x: 0, y: 1, z: 0 };
```

- Graphs, the **Inspector** and save games see it under its name in Title Case (`health` is **Health**, `spawnPoint` is **Spawn Point**), where capitals you typed stay (`maxHP` is **Max HP**), with the type a graph Class's variable of the same type has (see [Types of variables and pins](#types-of-variables-and-pins)).
- The starting value in the code is the default for every object of the class. A placed actor's or a [Code Component](../components/code-component.md)'s own value in the scene's **Inspector** replaces it for that one (**Reset** returns to the code's value), and a graph's **Set** changes it for one object.
- Only field declarations are variables. Values you assign to `this.something` in the constructor or a method are the object's own state, not variables graphs or the **Inspector** see.
- Fields whose name starts with `_` or `#`, and fields without a starting value, are private to the code.

## Call it from graphs

Every method whose name does not start with `_`, other than the methods its Parent gives it, is a function graphs can call. Its parameters are the inputs and, when it returns a value, **Return Value** is the output:

```ts
openBy(degrees: number): number {
  this.openSpeed += degrees;
  return this.openSpeed;
}
```

A graph calls it as **Open By**, with a **Degrees** input. Annotations type the pins as the table below says; without one a pin is a Wildcard. A graph function's Map pins are always keyed by String, so a `Map` parameter or result whose key is not a `string` is a Wildcard pin.

### Types of variables and pins

A field's type comes from its annotation, else from a `new Map<K, V>()` or `new Array<T>()` starting value, else from the starting value itself. A parameter's or result's comes from its annotation.

| You write | Graphs see |
| --- | --- |
| `number`, `string`, `boolean` | Float, String, Bool |
| `Vector2`, `Vector3`, `Vector4`, `Rotator`, `Color`, `PaletteColor`, `Transform` | The value type of that name (`Vector` is a Vector3) |
| `Actor`, `MovementComponent`, `Slider2DComponent` or another engine class by its [name in code](#classes-as-values); a Code class or graph Class of the project | An object reference of that class |
| `Class` | A class reference |
| `Class<Actor>`, with any of the classes above | A class reference limited to that class and its children |
| `Texture`, `Material`, `Audio` or another asset type | An asset reference of that type |
| The name of an Enum or Structure asset | That Enum or Structure: an Enum's value is its member's name as text (`"Red"`), a Structure's an object keyed by its fields' current names as the Structure shows them (`stats["Max Health"]`) |
| `T[]`, `readonly T[]`, `Array<T>` | An Array of `T` |
| `Map<K, V>` | A Map from `K` to `V` |
| `T \| null` | `T` |
| A starting value with no annotation: `3`, `"a"`, `true`, `{ x, y }`, `{ x, y, z }`, `{ x, y, z, w }`, `{ pitch, yaw, roll }` | Float, String, Bool, Vector2, Vector3, Vector4, Rotator |
| `[1, 2]`, `["a"]`, `new Map([["a", 1]])` with no annotation | An Array or Map of the one type every element (and every key) has |
| Anything else: another name, a union, an Array of Arrays, an empty `[]` or `new Map()` with no annotation | Wildcard |

A starting `new Map([["a", 1]])` of literal pairs is the Map variable's default, as a graph Map variable's is; `this.lookup.get("a")` reads it, and graphs' Map nodes read the same entries. A starting value that is not a literal (`this.makeItems()`, or a class such as `MovementComponent`) shows as None in the **Inspector** and is worked out for each object when it starts, and its type still comes from the annotation.

### Values between graphs and code

Arrays, `Map`s, vectors and Structures are [copied by value](variables.md#copied-by-value) between graphs and your class, as between graphs. What a graph passes to a method, what a method returns to a graph and what an [Event Dispatcher](#event-dispatchers) hands to your handler are copies: change them in place, and the other side keeps its own. So are what your code passes to a graph's function and gets back, also through `Engine.Interfaces.call`.

A field is the variable itself: `this.items.push(3)` and `this.velocity.y = 5` change it, and graphs read the change. A graph that sets another variable from it copies what it holds at that moment. A [Global Event](#global-events-in-code) hands the same array or `Map` to every receiver, so copy one before you change it; its vectors and Structures are copies.

An array, `Map`, vector or Structure you take from a field stays the field's own. After `const queue = this.queue`, `queue` has every item that graphs add with nodes such as [Append Array Item](class/append-array-item.md), also after an `await`. The same goes for another object's variables, such as `door.target`. Setting the variable gives it a new value: after **Set Queue** in a graph, or `this.queue = []` in code, read the field again.

Put a copy in a field when your code keeps using the array itself, such as a constant: `this.items = [...START]`.

### Async methods

A graph waits for a method written with `async`, as it waits for **Delay**: the node after the call runs when the method finishes, and **Return Value** is what it returns (a method annotated `Promise<number>` has a number **Return Value**). The call shows the clock that other nodes that wait show.

```ts
async openSlowly(seconds: number): Promise<number> {
  await Engine.Timers.delay(seconds);
  this.openSpeed += 1;
  return this.openSpeed;
}
```

- Only `async` makes a call wait. A method that returns a Promise without `async` is an ordinary function: the graph goes straight on.
- It can be called wherever other nodes that wait can, and not from a **Pure** function.
- If the method throws, the error is reported with the Code asset and line, as any error in your code is, and the nodes after the call do not run.
- If the object running the graph is destroyed while the method waits, the graph stops there, as it does at a **Delay**.
- A child that overrides an `async` method with one that is not `async` still works: the graph goes on at once. One that makes an inherited method `async` is waited for too.
- Engine methods such as `beginPlay` or `tick` can be `async` as well, but Haptic does not wait for them: it starts each one and goes on, so `tick` runs every frame even while an earlier one still waits. A BT Task's `activate` and `tick` are the exception: the task finishes when the method does.
- Code calling another object's method calls it on the object ([Other objects](#other-objects)); an `async` one returns a Promise to `await`.

#### Await or return async methods

When your code starts an `async` method, `await` it or `return` it, all the way up to the method or handler Haptic calls. Haptic keeps the engine available to a call until the Promise it returned finishes. A method that is started and left alone runs up to its first wait; after that, `this.ctx`, the engine functions and other objects' members throw an error in it.

```ts
opened = new EventDispatcher<[]>();

override async beginPlay() {
  // A handler that returns the Promise.
  this.opened.bind(() => this.announce("opened"));
  // An async method that awaits it.
  await this.announce("started");
}

async announce(what: string) {
  await Engine.Timers.delay(0.5);
  this.log(what, this.getActorLocation().y);
}
```

- To start one from a method that is not `async`, such as `tick`, return it (`return this.attack();`), or make the method `async` and await it. Haptic does not wait for `tick` either way, so the next frame's `tick` still runs.
- To start several at once, await them together: `await Promise.all([this.fade(), this.attack()])`.
- **Compiler Results** warns when a function that is not `async` starts one of the class's `async` methods, or an `async` function of the same source, without `await` or `return`. It does not see another object's method, nor a call in an `async` function that finishes before the method it started, so check those yourself.
- `void this.attack()` says you mean to leave it alone and gives no warning, but the engine is lost after its first wait all the same.
- A tween is an engine function, not a method of yours: started on `this` without `await`, it runs to its end.

Graphs see the members of an open Code asset as you type them, as they do an open graph Class's: their types, the interfaces it implements and the events its parent's engine base gives it are read as they will be when you save. A closed Code asset's members are the ones it was last saved with.

## Other objects

A reference to another object, such as the actor `Engine.Actor.spawnActor` gives you, is the object itself. While your code runs it also has that object's members, so you call and read them on the reference:

```ts
export default class Spawner extends Actor {
  override async beginPlay() {
    const minion = await Engine.Actor.spawnActor(Minion);
    minion.hurt(3);
    minion.health -= 1;
    this.log(minion.health, minion.getActorLocation());
    const door = Engine.Casting.castToObject(Engine.Actor.getActorOfClass(Door), Door);
    door?.openBy(90);
  }
}
```

Here `Minion` is a Code class with a `health` field and a `hurt` method, and `Door` a graph Class with an **Open By** function.

- **What it has**: the public methods and fields of its Code class and the Code classes that class extends; the functions, custom events and variables of its graph Class, by their names in camelCase (**Open By** is `openBy(…)`, **Is Open** is `isOpen`), and its [components](#components-by-name); its Event Dispatchers ([Another object's dispatcher](#another-objects-dispatcher)); and the [members you inherit](#members-you-inherit) that a Code class of its kind has on `this` and your project's Code uses, such as `getActorLocation()`. A component has its own variables and functions too ([Components in code](#components-in-code)), and so do a Scene, a Scene Layer, its Layer Camera, the Scene Camera Manager and a Rich Text 2D letter.
- **Calls run on that object**: inside `minion.hurt(3)`, `this.self`, `this.ctx` and the engine functions act on the minion, as when a graph calls **Hurt** on it. When the call returns, yours act on your object again, also after an `await`. A child class's override runs, as in any JavaScript.
- **A graph function** takes its inputs in the order the function shows them. It returns its one output, an object with a field per output when it has several (named in camelCase), or nothing. One that waits, such as one with a **Delay**, returns a Promise: `await door.openSlowly(2)`.
- **A custom event** of a graph Class is a function too: `flower.flash(2)` runs the **Flash** event on the flower, as **Call Custom Event** does, with its inputs in the order the event shows them. It returns nothing and does not wait for an event that waits. A function, variable or Event Dispatcher of the same Class with the same camelCase name comes first.
- **Fields and variables** read and write the object's variable, as **Get** and **Set** do in a graph, so graphs and the **Inspector** see the same value.
- **The reference stays the object**: store it in a field, pass it to graphs and engine functions, and compare it with `===`. Nothing is copied.
- **A member the object does not have** is `undefined`, so `typeof other.hurt === "function"` tells you whether it has one. Setting one sets nothing and is reported once, with your asset and line; where the code tells that the object is a [default actor](#classes-as-values), such as a `LightActor`, the Code tab warns about it too. Keep notes about another object in a field of your own, such as a `Map` with the object as key. Methods and fields whose names start with `_` or `#`, getters and setters, static members and fields without a starting value are private to the class.
- **Errors**: an error in the other object's method is thrown to your code, as in any JavaScript call: catch it with `try`, or it is reported once, with the Code asset and line where it was thrown. An error in a graph function is reported as a graph's is, and the call returns nothing.
- **Destroyed objects** behave as they do for a graph's **Call**: an actor that **Destroy Actor** removes finishes at the end of the frame and answers calls until then; a call on an object whose destruction has finished is reported and returns `undefined`.
- **Only while your code runs**: in its methods, after an `await` and in a Global Event handler. In a constructor, a timer or a promise callback you keep for later, there is no call in progress, and the members read as `undefined`.
- **Names the engine uses**: a member named like one every engine object of that kind already has, such as `owner`, `transform`, `spawnOrder` or `getVariable`, is the engine's on the reference, so other objects cannot reach yours. Haptic reports such a public field or method of your class as a warning; graphs, the **Inspector** and the class's own code still reach it.

### Classes as values

A project class's name is a value in Code: the class, as a class pin holds it and `Engine.Assets.loadAsset<Class>` gives it. A Function Library's name is the library ([Function Libraries](#function-libraries)) and a Script Interface's name the interface ([Interfaces](#interfaces)). Pass it wherever an engine function takes a class, such as `Engine.Actor.spawnActor(Minion)`, `Engine.Actor.getAllActorsOfClass(Minion)` or `Engine.Casting.castToObject(other, Minion)`. A Code class is named by the name after its `class` keyword, a graph Class by its name in the **Content Browser** (`Door`; a name with spaces has underscores, `Front_Door`). Renaming a graph Class there renames it in your code too, also in a Code tab with unsaved changes. If code that names the Class already uses the new name for something else, **Rename** is refused with the file it found: change that code first.

- **Engine classes** are values too: every component (`MovementComponent`), every default actor (`LightActor`) and the other classes a Class can extend (`Actor`, `GameInstance`). The name is the class's own, with `2D` after the words, as no JavaScript name starts with a digit: 2D Slider is `Slider2DComponent`, its actor `Slider2DActor`, 2D Rich Text `RichText2DComponent`. [Component Members](component-members.md) lists the components' names. No project class can take one.
- **Text is no class**: a class with a name in Code passed as text, such as `getComponent(actor, "MovementComponent")`, is an error in the Code tab that says what to write. Only `this.ctx`'s own functions take a class as text. The value of a class pin or variable is text inside, so Haptic cannot tell a name your code puts together while it runs from one. A project class that your game names only that way is not part of it: spawning or loading it fails with **Class … is missing from the asset catalog**, in Play as in an exported game. Name the class as a value somewhere in the class that uses it, or give that class a Class variable set to it.
- A project class named this way is part of your class, as a `loadAsset` reference is: it loads with it in Play and is packed into exported games.
- A name two classes (or a class and a Script Interface) have, and a name your source declares itself (a variable or a parameter), are not class values.
- Your own class's name and its Parent's are their JavaScript classes, for `extends` and `super`. The engine functions take them as classes all the same: in `class Minion extends Actor`, `Engine.Actor.spawnActor(Minion)` and `Engine.Actor.getAllActorsOfClass(Actor)` work.
- The value is the class itself, not a JavaScript class: `other instanceof Minion` does not work, and is reported as a warning. Use `Engine.Casting.castToObject(other, Minion)`, which returns the object or None.
- In an [external editor](#edit-in-an-external-editor), the result of `spawnActor`, `castToObject` and the other functions that take a class has the type of the class you pass, so `minion.hurt(1)` and `door.openBy(90)` are checked there.

## Components in code

A reference to a component has every variable its **Get** and **Set** nodes have, and every function its **Call** nodes run, by the names the nodes show in camelCase: **Max Speed** is `maxSpeed`, **Set Movement Input** is `setMovementInput(…)`. Name the component's class to get one:

```ts
export default class Hero extends Actor {
  movement: MovementComponent | null = null;

  override beginPlay() {
    this.movement = this.getComponent(MovementComponent);
    this.movement.maxSpeed = 600;
  }

  override tick(deltaSeconds: number) {
    this.movement.setMovementInput({ x: 1, y: 0, z: 0 });
    if (Engine.Input.isKeyDown("Space")) this.movement.jump();
  }
}
```

In a Scene Layer, the same sets a 2D Slider and a 2D Text:

```ts
export default class Volume extends SceneLayerActor {
  slider: Slider2DComponent | null = null;

  override beginPlay() {
    this.slider = this.getComponent(Slider2DComponent);
    this.slider.setValue(0.5);
  }

  override uiValueChanged(value: number, component: ActorComponent) {
    this.getComponent(Text2DComponent).text = `Volume ${Math.round(this.slider.value * 100)}`;
  }
}
```

- **Which:** [Component Members](component-members.md) lists every component's, with the name the nodes show. A component also has the functions that act on any component (`setVisibility(…)`, `getComponentRelativeLocation()`, `removeComponent()`), and the [engine functions](engine-functions.md) for its kind (`light.setLightIntensity(5)`).
- **Where a reference comes from** does not matter: `getComponent`, `addComponent`, `Engine.Component.getAllComponentsOfType`, a field, a parameter, a graph's variable, or the class's own components ([below](#components-by-name)).
- **Variables** read and write what **Get** and **Set** do, with the same limits and effects: a 2D Slider keeps its value in its range, and a changed Max Speed applies at once. Setting a read-only one (`movement.velocity`) stops the method with an error.
- **Until something sets it**, a variable reads its default, also on a component your code just added: `this.addComponent(RigidBodyComponent).mass` is 1.
- **Functions** take the node's inputs in order and return its output, an object with a field per output when it has several (`particle.getFloatParameter("Rate")` is `{ value, found }`), or nothing. One that waits returns a Promise to `await`, such as `mesh.tweenComponentLocation(…)`.
- **A name the component does not have** is a warning in the Code tab where the code tells the component's class, such as **Movement has no maxSped, so this sets nothing.** Elsewhere, setting one is reported once when the game runs, with your asset and line, and sets nothing; reading one gives `undefined`, as on [any object](#other-objects).
- **Destroyed components** behave as other destroyed objects: a call or a write is reported and does nothing.
- **A control in a layer that is still loading** takes no value: `setValue(…)`, `setChecked(…)` and the other functions of 2D controls return `false`, as their nodes do. The layers a Scene starts with have loaded before Begin Play; one that a [Layer Component](../components/layer-component.md) shows, or that your game adds, can load later.
- They cost nothing unless used: only the members your project's Code names are added.

`this.ctx.callComponentFunction(component, name, inputs)` is what a graph's **Call** node runs, with internal names (`"jumpMovement"`) and no types. Code does not need it: call the function on the component. A name the component has no function of is an error, reported once with your asset and line.

### Components by name

The components a graph [Class](classes.md) lists in **Components** are members of its objects, as a graph has a variable for each. On another object they are on the reference (`hero.movement`), and in a Code class the graph Class extends, on `this`:

```ts
export default class MenuCode extends SceneLayerActor {
  declare readonly play: Button2DComponent;
  declare readonly volume: Slider2DComponent;

  override beginPlay() {
    this.volume.setValue(0.8);
    this.play.setFocus();
  }

  override click(component: ActorComponent | null) {
    if (component === this.play) this.log("play");
  }
}
```

Here a graph Class whose **Parent Class** is `MenuCode` has a 2D Button named **Play** and a 2D Slider named **Volume**.

| In **Components** | In code |
| --- | --- |
| A renamed component: **Play**, **Foot Steps** | Its name in camelCase: `play`, `footSteps` |
| One you have not renamed: **Movement**, **2D Button** | Its kind, with `2D` or `3D` after the words: `movement`, `button2D`, `text3D` |
| Several of one name: **2D Button**, **2D Button 2** | The number the graph shows after the name: `button2D`, `button2D2` |

- They are read-only. Renaming a component renames the member, so change your code too.
- `declare` tells the Code tab and your code editor what the child Class adds, and compiles to nothing. Without it the member works, but is not checked. Leave out a starting value: a field with one is your class's own.
- A name that no JavaScript name can be, such as **1st Slot**, gives no member; rename the component. Your class's own members, and the graph Class's functions, variables and events, come first when they have the same name.
- Read them from `beginPlay` on, not in the constructor. On an object of a class without the component, the member is `undefined`.
- Components added to one placed actor only belong to no Class: get them with `getComponent`.

## Interfaces

A Code class implements a [Script Interface](interfaces.md) by naming it after `implements` and writing a method for each of its functions:

```ts
export default class Door extends Actor implements Interactable {
  interact(by: string): void {
    this.log("opened by", by);
  }

  getWeight(): number {
    return 40;
  }
}
```

Here `Interactable` is a Script Interface with an **Interact** function (input **By**) and a **Get Weight** function (output **Weight**).

- **The name** after `implements` is the Script Interface's name in the **Content Browser**; a name with spaces has underscores (`Can_Open`). Name several with commas. A name that is no Script Interface is the error **Unknown interface Name.**, as is a name two Script Interfaces share.
- **Each function** is the public method named after it in camelCase: **Interact** is `interact`, **Take Damage** is `takeDamage`. Its parameters are the function's inputs, in order. It returns the function's one output, an object with a field per output when it has several (named in camelCase, such as `{ text, count }`), or nothing. A function no method implements is an error naming the interface and the function, or a warning when the function's **Require Implementation** is off, in which case calling it returns its outputs' defaults; a method of a Code class it extends counts. A method that takes more required parameters than the function has inputs is a warning: the extra ones are `undefined`. A function whose method would be one of the Parent's events or functions, such as **Begin Play** or **Begin Overlap** on an Actor, is an error naming the interface, the function and the member: that method is the engine's, so **Call Interface** could never reach it. Rename the function in the Script Interface.
- **Graphs** treat the class as a graph Class implementing the interface: [Call Interface Function](class/call-interface-function.md) on one of its objects runs the method, and **Show References** on the Script Interface lists the Code asset. A Class or Code class that extends it inherits the implementation; one that overrides the method runs its own.
- **Call Interface waits** for an `async` method, as for a graph implementation that waits, and reads what it returns. A plain method returns at once.
- The method is also a function of the class, with the interface function's name and pins: graphs can call it with **Call**, and other Code calls it on the object.

To call an interface from Code on any object, whatever its class:

```ts
override beginPlay() {
  const target = Engine.Actor.getActorOfClass(Door);
  if (Engine.Interfaces.implements(target, Interactable)) {
    Engine.Interfaces.call(target, Interactable, "interact", "a guard");
  }
  this.log(Engine.Interfaces.call(target, Interactable, "getWeight"));
}
```

- `Engine.Interfaces.call(target, Interface, "function", ...inputs)` does what **Call Interface** does: it runs the function on an object whose class implements the interface, graph or Code, and returns its result as described above. When the implementation waits, a graph's or an `async` method, it returns a Promise of the result, so write `await` before the call where you need it; `await` also takes the result of one that does not wait. An object that does not implement it, or none, runs nothing and returns the outputs' defaults (0, empty text, false…).
- `Engine.Interfaces.implements(target, Interface)` says whether the object's class, or a class it extends, implements the interface; it is false for none and for a destroyed object.
- When you know the object's class, calling the function on the object also works: `door.interact("a guard")` ([Other objects](#other-objects)).
- In an [external editor](#edit-in-an-external-editor), each Script Interface is a TypeScript interface, so `implements Interactable` checks your methods' parameters and results, and `Engine.Interfaces.call` checks the function's name and inputs.

## Subsystems

`Engine.Subsystems.get(Class)` gives the [Game or Scene Subsystem](game-instance.md#subsystems) of a class, as **Get** followed by the subsystem's name does in a graph. Its methods, functions and fields are reachable on it:

```ts
override beginPlay() {
  Engine.Subsystems.get(ScoreSubsystem)?.addScore(5);
  this.log(Engine.Subsystems.get(ScoreSubsystem)?.score);
}
```

- The class is a [class value](#classes-as-values), Code or graph, or what a class pin holds.
- It is null while no subsystem of the class is alive (a Scene Subsystem belongs to the main scene that is loaded) and for a class that is no subsystem. A subclass's subsystem answers for its parent's class; when several do, the first is used and a warning is logged once.
- In an [external editor](#edit-in-an-external-editor), the result has the type of the class you pass.
- `Engine.GameInstance.getGameInstance()` gives the Game Instance; name your class to type it there: `Engine.GameInstance.getGameInstance<MyGame>()`.

## Function Libraries

A [Function Library](functions.md#function-libraries)'s name is a value in Code whose members are its functions: a graph library's by their names in camelCase, a Code library's by its methods' names.

```ts
export default class Scorer extends Actor {
  override async beginPlay() {
    this.log(MathLib.echo(4));
    this.log(MathLib.pair("a").second);
    this.log(await MathLib.slowEcho(6));
    this.log(Helpers.clamp01(1.5));
  }
}
```

Here `MathLib` is a graph Function Library with **Echo** (input **Value**, output **Result**), **Pair** (input **Text**, outputs **First** and **Second**) and **Slow Echo**, which waits, and `Helpers` a Code Function Library with a `clamp01` method.

- **A call is a graph's Call** of the library function: the inputs in order; its one output, an object with a field per output when it has several (named in camelCase), or nothing; a Promise to `await` when it waits. Pure functions are called the same way. A Code library's method runs on the library's one object, so its fields are shared by every call, from graphs and Code alike.
- **It runs as part of your call**: nodes in the function that wait, such as **Delay**, or keep state, such as **Do Once**, belong to your object, as they belong to the calling graph's.
- **Errors** in the function are reported with the library, and the call returns nothing, as in a graph.
- **A function the library does not have** is a warning; when the code runs it is `undefined`.
- **An Editor Function Library** is a value only in an Editor Utility Object or Editor Function Library, as its functions are offered only to editor graphs; elsewhere naming it is an error.
- In an [external editor](#edit-in-an-external-editor), each library is declared with its functions' parameters and results.

## Event Dispatchers

A Code class declares an [Event Dispatcher](event-dispatchers.md) as a field whose starting value is `new EventDispatcher`, with the values it passes written as a tuple type, and calls it with `call`:

```ts
export default class Enemy extends Actor {
  died = new EventDispatcher<[killer: Actor, score: number]>();

  takeDamage(amount: number, from: Actor) {
    this.died.call(from, 10);
  }
}
```

Another object binds a method or an arrow function to it:

```ts
export default class Scoreboard extends Actor {
  enemy: Enemy | null = null;

  override beginPlay() {
    this.enemy.died.bind(this.onEnemyDied);
  }

  onEnemyDied(killer: Actor, score: number) {
    this.log("scored", score);
  }
}
```

- **The dispatcher** is the field's name in Title Case, as graphs show it (`died` is **Died**), and its inputs are the tuple's labels in Title Case (`killer` is **Killer**, `newHP` is **New HP**), typed as [Types of variables and pins](#types-of-variables-and-pins) says. An input with a label keeps its wires in graphs when you put the values in another order, and loses them when you rename its label. A value without a label is named as a new input in the **Inspector** is: **NewInput**, **NewInput_1**… `new EventDispatcher()` with no type passes no values.
- **It is no variable**: graphs, the **Inspector** and save games do not list it, and it cannot be assigned. Graphs **Call**, **Bind**, **Unbind** and **Assign** it on the class's objects and add an event for it, as for a graph Class's dispatcher, and a graph Class or Code class extending the class inherits it.
- **Only a public field of each object** declares one. A static or private field, a field typed `EventDispatcher` with another starting value, a type that is not a tuple written in the field, an optional or rest value, and `new EventDispatcher` anywhere else are errors. A class whose objects no other code holds (a Function Library, a Debug Command, an Editor Utility Object, a Behaviour Tree node) cannot have one.
- **Names**: a child class cannot declare a field named like a dispatcher its Code parent has, `override` on a dispatcher is an error, and a dispatcher named like a member of the Parent is an error, as for any [field](#override).

### Call, bind and unbind

| Method | What it does |
| --- | --- |
| `call(...values)` | Runs every event bound to the dispatcher, graph and Code, in the order they were bound, before it returns, as [Call Event Dispatcher](class/call-event-dispatcher.md) does. A value you leave out, or pass as `undefined`, is its type's default (0, empty text, None…), as an input with nothing connected. |
| `bind(handler)` | Runs `handler` with the values on every call, as [Bind Event to Event Dispatcher](class/bind-event-to-event-dispatcher.md) does for an event. |
| `unbind(handler)` | Removes the binding this object made with the same function. |
| `unbindAll()` | Removes every binding, graph and Code. |

- **The handler** runs as a call on the object whose method bound it, so `this.ctx`, the engine functions and `await` work in it, and a method passed as `this.onEnemyDied` keeps `this`. It receives the values in order, as its parameters.
- **The same function binds once**: binding `this.onEnemyDied` again does nothing, and `unbind(this.onEnemyDied)` removes it. A new arrow function is a new binding each time; keep it in a field to unbind it later.
- **Lifetime**: a binding ends when the object that bound it or the dispatcher's object is destroyed, and when your code is reloaded; a graph's binding keeps running its event's new version. A class with no object, such as a Debug Command, cannot bind, and binding in a constructor is not possible: there is no call in progress yet.
- **Errors**: an error in a handler is reported with the Code asset and line, as a graph event's error is, and the other bound events still run. A dispatcher called again from its own handlers stops after 64 levels with an error, as in graphs.

### Another object's dispatcher

On a reference to another object ([Other objects](#other-objects)), its dispatchers are members with the same four methods: a Code class's by its field's name, a graph Class's by its name in camelCase (**On Damaged** is `onDamaged`), and those the engine declares, such as a [default actor](../scenes/actors.md#default-actors)'s component events:

```ts
export default class Caption extends Actor {
  label: Text3DActor | null = null;

  override beginPlay() {
    this.label.onTextChanged.bind((text: string) => this.log("caption", text));
  }
}
```

- Graph and Code listeners share one list: a Code `call` runs the events graphs bound, a graph's **Call** runs the functions Code bound, and **Unbind All** removes both.
- A dispatcher the engine declares is called only by the engine: `call` on it throws. A Timeline Clip's Custom Event Track dispatchers are not reachable from Code.
- On a destroyed object, `call` runs nothing and `bind` binds nothing, without an error.
- In an [external editor](#edit-in-an-external-editor), a dispatcher is typed `EventDispatcher<[…]>` with its values, so `this.died.call(from, "ten")` is an error there and a handler's parameters take the values' types.

## Extend it with a graph Class

A graph [Class](classes.md) can choose a Code asset as its **Parent Class**. It inherits the Code class's functions and variables, and its events' **Call Parent** runs the Code class's method for that event. The other way round is not possible: a Code asset extends only engine bases and other Code assets.

### Override a Code method in a graph

Every public method of a Code class is overridable by default. In the child Class, tap **+** next to **Functions**: the menu lists the Code class's methods beside any other parent's overridable functions, marked with the parent's name. Pick one, and [override it](functions.md#override-a-parent-function) as you would a graph parent's function:

- The override has the method's name in Title Case, an input per parameter and a **Return Value** when the method returns something, typed as a [Call](#types-of-variables-and-pins) of the method is (a type no pin has is a Wildcard pin), so every method's signature can be overridden.
- It starts with [Call Parent Function](class/call-parent-function.md) wired in, which runs the Code method, as `super.<method>(…)` does in a Code class that extends it. A graph child of that Class can override the override again, and its **Call Parent** runs the one above, down to the Code method.
- The override runs wherever the method is called on an object of the Class: a graph's **Call**, the Code class's own `this.<method>(…)` (also inside its other methods and events) and other Code calling it on the object.
- An `async` method can be overridden by a function that waits, and Code that awaits the method waits for it. If the override of a method that is not `async` waits, Code calling it gets a `Promise`, and **Compiler Results** warns at each node that waits: make the method `async` and await it, or remove the wait.
- Graphs know a method by its name in the code, as its **Call** nodes do. Changing its parameter types or its result changes the override too. Renaming the method, removing it or making it private leaves the override without a method to override, and **Compiler Results** reports it: make it a plain function or delete it. Renaming a parameter replaces its input, so wires to the old one are dropped.

What cannot be overridden, and so is not in the menu:

| Member | Why |
| --- | --- |
| `_name` and `#name` methods | They are private to the class: graphs neither call nor override them. |
| Methods marked TypeScript `private` | Graphs can still call them, but no child Class can override them, as TypeScript forbids. |
| `static` methods, getters, setters and the constructor | They belong to the class or are no functions. |
| Methods marked `@sealed` | The class keeps them as written ([Seal a method](#seal-a-method)). |
| Engine events such as `beginPlay` and `tick` | A graph Class implements them with event nodes, whose **Call Parent** runs the Code method. |

A `protected` method is public to its children, so it can be overridden.

### Seal a method

To keep a method as you wrote it, put `@sealed` in its doc comment, the `/** … */` comment right before it:

```ts
export default class Door extends Actor {
  /**
   * Always opens fully.
   * @sealed
   */
  open(): void {
    this.log("open");
  }
}
```

A sealed method is not in a child Class's **Functions** menu. A graph override of it is the error **Door's Open is sealed (@sealed in its code), so it cannot be overridden. Make Open a plain function or delete it, or remove @sealed from Open**, and a Code class that extends it cannot replace it either ([override](#override)). Children can still call it, and `super.open()` still runs it. `@sealed` only counts in a doc comment that starts with `/**`.

A Code parent's [component event](#component-events) methods run for the graph Class too, as a parent graph Class's events on its components do. An event node the graph Class puts on one of its components replaces the parent's method for that component only; the method still runs for the others. As for a parent graph Class's events on components, **Call Parent** on such an event node does not run it.

## Types

Haptic removes the TypeScript types when it compiles the code and does not check them, as for [Execute Script](typescript.md#types); only the problems the Code tab lists are checked, and an [external editor](#edit-in-an-external-editor) checks the types. Lines never move, so a problem or a runtime error names the line and column you wrote, and the **Preview Session Report** opens the Code asset with the caret there. Breakpoints and the graph debugger's execution trace are for graphs: they do not stop in or show Code. Packaged games carry only the JavaScript.

## Edit in an external editor

The source is the asset's `<Name>.ts` file beside its `.code.hasset` in the project folder, so any code editor can open it. In the desktop app, **Open in External Editor** (at the top right of the Code tab, or in the asset's context menu in the **Content Browser**) opens it in your computer's default app for `.ts` files.

- Saving the file in your editor updates Haptic, including the assets its literal references name (for **Show References**, Play and packaging): the desktop app notices the change at once; on other devices Haptic looks when you come back to the app. An open Code tab without unsaved edits shows the new text, and the next **Play** uses it.
- If the `.ts` file is gone, the Code tab says so and **Create From Template** writes a new one at once.
- If the Code tab has unsaved edits when the file changes, Haptic asks: **Reload From Disk** takes the file, **Keep Edits** keeps yours and the next save writes them over the file. Until you choose, saving (Auto-Save included) leaves the file as your editor wrote it, even when your editor saves at the same moment as Haptic.
- Haptic writes two files at the project's top level for code editors: `haptic.d.ts`, the value types (`Vector3`, `Rotator`, `Color`…), the types of every engine base (its events and functions, `tickEnabled` and `tickInterval` where it ticks, and the [members you inherit](#members-you-inherit) on `this`), `this.ctx`, `Engine` with every engine function (each described as its node's page describes it, the hand-written `Engine.Assets.loadAsset`, Save Game field functions, `Engine.GlobalEvents`, `Engine.Input`, `Engine.Interfaces` and `Engine.Subsystems` included), the engine's `Math` additions, the asset types (`Texture`, `Class`…), the Code classes of your project and its enabled plugins, `EventDispatcher`, your graph Classes with their functions, custom events, variables, components and Event Dispatchers as [other objects](#other-objects) have them, your Function Libraries with their functions, your Script Interfaces as TypeScript interfaces and your Enums and Structures as the types [Types of variables and pins](#types-of-variables-and-pins) gives them; and `tsconfig.json`, with `noImplicitOverride` on, only when the project has none (yours is never changed). Code runs without a browser page, so the types include no DOM: `document`, `window` and the like are not there, and the `Animation` type is the asset type. Each engine component and default actor is declared by its [name in code](#classes-as-values), with its members and their types. A few other engine classes, such as a Material Object, are loosely typed there. A graph Class's function that waits is declared as returning a `Promise`, as calling it does. Haptic rewrites `haptic.d.ts` when your Code assets, your graph Classes' functions, custom events, variables, components and Event Dispatchers, your Script Interfaces, your Enums or your Structures change; do not edit it. The types only help your editor: Haptic never checks them, and games do not include either file.
- `import`, `import(…)` and helper modules are not supported in Code assets, even if your editor accepts them.

## Trusted projects

Code runs without a sandbox, with the same access as the rest of your game. A project that came from somewhere else must be trusted on this computer before its Code assets run, as for [Execute Script](typescript.md#trusted-projects): until then **Play**, **Simulate**, **Preview Build** and packaging stop with a message naming them. Projects you create in Haptic are trusted.

When the code calls `Engine.System.openUrl`, the message also names **Open URL**.

When you import assets or plugins that contain Code assets, Haptic lists them, with their full source, before anything is written ([Importing Assets](../editor/importing.md#assets-with-scripts)).

## Related

- [Code](../assets/code.md)
- [Code Component](../components/code-component.md)
- [Engine Functions](engine-functions.md)
- [Component Members](component-members.md)
- [Scripts in TypeScript](typescript.md)
