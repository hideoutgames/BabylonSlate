# Diagnostics

**Compiler Results** lists what Haptic found wrong in a graph, a Code asset, a Material, a Particle Graph, an Animation Graph, a Behaviour Tree or an extension's graph such as a Dialogue. A graph's problems appear when it is [compiled](index.md#compile-and-play), and go as you fix them; a Code asset's appear as you type. Each row shows its message first, then its code and where it is: the asset and the node, such as **Hero › Set Actor Location**, and the pin when one is involved, such as **Hero › Branch › Condition**. **Copy Details** copies the same. Choose a row to go there. An error stops **Play** until you fix it or choose **Play Anyway**, except `ref.missing_pin`, which stays an error here but lets Play start; a warning never does. Packaging and a Preview Build stop on fewer errors than Play: they make the game with most of a graph's errors and list each one as a warning ([Publishing](../publishing/index.md#package-the-game) says which errors stop them). **Play** and **Export** also check every Scene, Scene Layer, Timeline Clip and stored value the game includes, with the same codes the open document shows; an error there stops Play (the dialog is titled **Content Errors**, or **Compile and Content Errors** when scripts fail to compile too) and fails Export, and a warning is listed with Play's results and the export's warnings. **Play** checks the Behaviour Trees the game uses in the same way. This page lists every code with what it means and what to do. The message itself names the node, pin, asset or type involved.

## Wires and pins

| Code | What it means and what to do |
| --- | --- |
| `type.mismatch` | A wire joins pins whose types do not connect, or an execution pin to a data pin. Delete the wire, or convert the value first. |
| `type.wildcard_group` | Pins that must share one type were given different types by their wires. Disconnect one of the wires. |
| `pin.direction` | A wire does not run from an output to an input. Delete the wire. |
| `pin.duplicate_connection` | An input has more than one wire; an input takes one. Remove one of the wires. |
| `pin.invalid_reference` | An input that changes the variable wired to it is wired to a value. Wire the variable's Get node into it. |
| `pin.invalid_default` | An input that only takes a wire holds a typed value. Wire it instead. |
| `pin.missing_input` | A required input has no wire, a Class or asset input has nothing chosen, or a value that has to be given is not. A Class or asset cleared to nothing counts as not chosen. It is a warning when the node can still run, and the message says what the node does instead, such as nothing, finds nothing, plays nothing, or reads None or an empty value. It is an error when the node cannot run: an input that changes a variable has no variable, an Interface function's Output has no value for its callers, a Class's required property is empty, a node that spawns, creates or registers something has no Class or asset to make it from, or Change Scene has no Scene, or a value that the node cannot guess is neither wired nor typed, such as Play Sound at Location's **Location**. An input where nothing is a value to set, such as Select Asset's, Set Material Instance's or Link Portal's **Link to**, reports nothing. Wire the input, or choose a value. |
| `pin.self_not_target` | An unwired input reads Self, but Self is not the object it needs here. Wire the object into it. |
| `pin.unexecuted_source` | An input reads a node that never runs, or runs only from another event, so it reads an empty value. Connect that node into this event's chain, or store the value in a variable. |
| `exec.multiple_wires` | An execution output has more than one wire. Use a Sequence node to run several things in order. |
| `exec.cycle` | Execution wires form a loop that may never end. Add a Branch that leaves the loop, or a Delay inside it. |
| `pure.cycle` | Data wires form a loop, so a value depends on itself. Remove a wire to break the loop. |
| `ref.missing_node` | A wire leads to a node that no longer exists. Delete the wire. |
| `ref.missing_pin` | A wire names a pin its node no longer has, so it carries nothing. It is an error for an execution wire, since the node after it never runs from there, and for a wire into a required input; otherwise a warning, and the input reads its default. Neither stops Play or Simulation: the graph runs without the wire, and the **Compile Errors** dialog does not list it. The graph does not draw such a wire: choose **Refresh Node** on either node to remove it, then connect the pins you want. |

## Nodes

| Code | What it means and what to do |
| --- | --- |
| `node.outdated_pins` | The node changed since the graph was saved and lacks a new input. Right-click it and choose **Refresh Node**. |
| `compile.codegen_failed` | A graph could not be turned into code when Play started. Fix or remove the node the message names, then Play again. |
| `node.unknown_type` | The node is of a type Haptic does not have, so it does nothing. Delete the node, or replace it with an existing node. |
| `node.missing_extension` | The node comes from an extension that is turned off, Editor Only or gone. Turn the extension on, or delete the node. |
| `flow.break_outside_loop` | **Break** is outside every loop body. Move it into a loop's **Loop Body**, or delete it. |
| `flow.constant_loop` | A **While Loop** Condition is always true. Wire a Condition that can turn false, or add a **Break**. |
| `flow.switch.duplicate_case` | A **Switch on String** case repeated another and was removed. Nothing to do. |
| `flow.switch.empty_case` | An empty **Switch on String** case was removed. Nothing to do. |
| `flow.switch.invalid_int` | A **Switch on Int** case that was not a whole number was removed. Nothing to do. |
| `flow.switch.invalid_string` | A **Switch on String** case that was not text was removed. Nothing to do. |
| `array.sort_not_comparable` | **Sort Array** cannot order items of this type and leaves the array as it is. Sort numbers, strings, Bools, Enums or Tags. |
| `array.field_not_structure` | **Sort Array by Field** or **Find Array Item by Field** is connected to an Array whose items are not a Structure. Connect an Array of a Structure, then pick a field on the node. |
| `array.field_not_picked` | **Sort Array by Field** or **Find Array Item by Field** has no field picked. Pick one from the dropdown on the node. |
| `array.field_missing` | The field picked on **Sort Array by Field** or **Find Array Item by Field** was deleted from its Structure. Pick another field on the node. |
| `array.field_not_sortable` | **Sort Array by Field** cannot order by the picked field's type. Pick an Int, Float, String, Bool, Enum or Tag field. |
| `array.field_not_comparable` | **Find Array Item by Field** cannot compare an Array or a Map field. Pick another field. |
| `math.operandTypes` | An operator's **A Type** and **B Type** cannot be combined. Use the same vector size, or a number with a vector; Modulo takes Int or Float only. |
| `mathExpression.parse` | A **Math Expression** formula cannot be read. Fix the formula at the position shown. |
| `mathExpression.limit` | A **Math Expression** formula is too long or nested too deeply. Split it into smaller formulas. |
| `mathExpression.name` | A **Math Expression** formula uses a built-in name the wrong way. Rename the value, or call the function with parentheses. |
| `mathExpression.type` | A **Math Expression** formula combines values whose types do not fit. Use matching types. |
| `ts.parse` | An **Execute Script** body cannot be read. Fix the script on the line shown. |
| `execute_script.hidden_name` | An **Execute Script** body declares a name that one of its pins or `ctx` already has, which hides it: a hidden output keeps its default. Assign an output without declaring it, or give the new value another name. |
| `physics.channel` | A trace names a collision channel that does not exist, so it treats it as All. Choose one of the listed channels. |
| `physics.radius` | A shape trace's **Radius** is not above 0. Give it a positive Radius. |
| `sceneLayer.unknown_option` | A Scene Layer node holds an option it does not know, so it changes nothing. Choose one of the listed options. |
| `actor.bone_name` | **Attach to Bone** has no **Bone Name**, so it attaches nothing. Pick a bone or socket. |
| `anim.variable_name` | **Get** or **Set Anim Graph Variable** has no **Name**. Type the name of a variable of the Animation Graph. |
| `bt.blackboard_value_key` | **Get** or **Set Blackboard Value** has no **Key**. Type the name of a key of the tree's Blackboard. |
| `material.pinDomain` | A Material pin holds a Material of the wrong domain. Choose a Material with the domain it names. |

## Members

| Code | What it means and what to do |
| --- | --- |
| `member.missing_variable` | The node's variable no longer exists, the node was pasted from another Class whose variable this Class does not have, or a stored value was set for a variable its Class no longer has (the game ignores that value). Choose another variable or delete the node; remove a stored value with **Remove Value** in the **Inspector**. |
| `member.value_type_mismatch` | A stored value no longer fits its variable, whose type changed, so the game uses the variable's default. Set the value again. |
| `member.missing_function` | The node's function no longer exists. Choose another function, or delete the node. |
| `member.missing_event` | The node's custom event no longer exists. Choose another one, or delete the node. |
| `member.missing_dispatcher` | The node's Event Dispatcher no longer exists. Choose another one, or delete the node. |
| `member.read_only_variable` | A **Set** node writes a variable that can only be read. Use its Get node. |
| `member.local_name_conflict` | Two local variables of a function, or a local and a Class variable, share a name. Rename one of them. |
| `member.name_shadows_parent` | A member has the name of one its parent Class has. Rename it, or override the parent's. |
| `member.duplicate_id` | Two members share one identity, usually after a hand-edited file. Delete one and add it again. |
| `member.unknown_class` | A variable or node uses a Class that is not in the project. Choose another Class. |
| `member.unknown_type` | A variable has a type this editor does not know. Choose another type. |
| `member.override_missing` | An override's parent Class no longer has that function. Make it a plain function, or delete it. |
| `member.override_sealed` | An override's parent is a Code class whose method is marked `@sealed`. Make it a plain function, or delete it, or remove `@sealed` from the method. |
| `member.override_latent` | An override of a Code method that is not `async` waits, so Code calling the method gets a `Promise` instead of its result. Make the method `async` in the code, or remove the wait. |
| `member.override_signature` | An override no longer matches its parent's function. Refresh its Input and Output nodes. |
| `function.missing_exec_pins` | A function that is not Pure lacks an execution input or output. Add it back, or turn on **Pure**. |
| `function.pure_exec_pins` | A Pure function has an execution pin on only one of its Input and Output nodes. Add the other, or remove this one. |
| `function.pure_latent` | A Pure function holds a node that waits. Remove the node, or turn off **Pure**. |
| `function.name_collision` | Two functions of the Class have names that differ only in spaces or symbols, such as **Do Thing** and **Do_Thing**. Rename one of them. |
| `function.call_parent_invalid` | **Call Parent** is outside an override of that function. Delete it. |
| `function.needs_game` | An editor tool calls a [Function Library](functions.md#function-libraries) function that uses a [node that needs a game](editor-scripting.md#nodes-that-need-a-game), itself or through a function it calls. The call still runs, but that node does not work. Call another function, or leave it if the rest is enough. |
| `delegate.missing_member` | **Create Event** names a function or custom event that no longer exists, or none. Choose another one. |
| `delegate.signature_mismatch` | The inputs of the function or event a **Create Event** or Delegate copies have changed. Choose it again. |
| `dispatcher.name_collision` | Two Event Dispatchers of the Class and its parents share a name. Rename one of them. |
| `interface.unimplemented` | The Class implements a Script Interface without one of its functions. Add it from **Add Function**, or turn off **Require Implementation**. |
| `interface.signature_mismatch` | An interface function no longer matches the interface. Refresh its Input and Output nodes. |
| `interface.method_missing` | The Script Interface no longer has this function. Make it a plain function, or delete it. |
| `interface.tick_already_exists` | The Class already receives Event Tick, so Tickable Object does nothing. Remove the interface. |
| `class.missing_parent` | The Class's parent Class is no longer in the project. Choose another parent Class. |
| `paletteColor.missing` | A Palette Color default names a palette or color that is gone, so it is white. Pick another color. |

## Events

| Code | What it means and what to do |
| --- | --- |
| `event.duplicate` | An event appears more than once in the graph. Keep one; use a Sequence to run several things. |
| `event.in_function` | An event is in a function graph, which cannot hold events. Move it to the Event Graph. |
| `event.missing_component` | A component event belongs to a component the Class no longer has, or could belong to several. Add the component, or delete the event and add it again from its component. |
| `event.missing_inherited` | An override names a custom event no parent Class has. Delete the override, or add a custom event of your own. |
| `event.missing_input` | An input event has no Input Action or Axis chosen, so it never runs. Choose one. |
| `event.name_collision` | Two custom events compile to the same name. Rename one of them. |
| `event.wrong_lineage` | An event only runs on other kinds of Classes, so it never runs here. Delete it. |
| `input.missing_input` | An input node has no Input Action or Axis chosen, so it always reads false or 0. Choose one. |
| `globalEvent.missing_asset` | A Global Event node names a Global Event that no longer exists. Delete the node, or choose another Global Event. |

## Types and references

| Code | What it means and what to do |
| --- | --- |
| `type.unbound_struct` | No Structure is chosen. Choose one in the **Inspector**. When a variable has none, the message names it and choosing the row selects it. |
| `type.unbound_enum` | No Enum is chosen. Choose one in the **Inspector**, or for an Animation Graph's variable under **Enum Type** in **Variables**. When a variable has none, the message names it and choosing the row selects it. |
| `ref.unknown_guid` | The Structure or Enum used is no longer in the project. Choose another one, or delete what uses it. When a variable uses it, the message names the variable and choosing the row selects it. |
| `object.create_invalid_class` | **Create Object** names a Class that is not a plain Object Class. Choose a Class whose parent is Object. |
| `saveGame.missing_field` | A Save Game node names a field the default Save Game no longer has. Choose another field, or delete the node. |
| `assetRegistry.missing_path` | An Asset Registry node names a folder or asset that does not exist. Choose an existing one. |
| `enum.missing_member` | A stored value names a member its Enum no longer has, so the game uses the Enum's first member. The message names where the value is: a node, a variable, field or key default (an Animation Graph variable's too), a Class Default, a placed actor's or Actor Switcher entry's value, a Timeline key or event-track value, or a Data entry. Choose another member. |
| `struct.missing_field` | A stored Structure value holds a field its Structure no longer has, so the game ignores it. Set the value again to clear it. |
| `struct.value_type_mismatch` | A stored Structure value no longer fits its field, whose type changed, so the game uses the field's default. Set the value again. |

## Subsystems and editor utilities

| Code | What it means and what to do |
| --- | --- |
| `subsystem.missing_class` | **Get Subsystem** has no Class chosen. Choose a subsystem Class. |
| `subsystem.not_subsystem` | **Get Subsystem** names a Class that is not a Game or Scene Subsystem. Choose a subsystem Class. |
| `subsystem.no_instance` | No subsystem that Play creates matches the Class. Choose a Class that is not abstract, or add one that inherits from it. |
| `subsystem.ambiguous` | More than one subsystem matches the Class. Get one of the listed Classes instead. |
| `subsystem.editor_host` | **Get Subsystem** is in an Editor Utility graph, which runs without a game. Delete the node. |
| `gameInstance.editor_host` | **Get Game Instance**, or another [node that needs a game](editor-scripting.md#nodes-that-need-a-game), is in an Editor Utility graph, which runs without one. Delete the node. |
| `console.debug_tier` | **Execute Console Command** runs a debugging command that exported games without the debugger lack. Use it only in Play, or run another command. |
| `console.reserved_name` | **On Command Run** uses a command name the engine reserves. Choose another **Command Name**. |

## Data

| Code | What it means and what to do |
| --- | --- |
| `data.missing_definition` | A data node needs a Data Definition and has none. Choose one on the node. |
| `data.unknown_definition` | The Data Definition chosen is no longer in the project. Choose another one. |
| `data.wired_definition` | A wired Data Definition cannot set the node's Value type. Pick the Data Definition on the node. |
| `data.definition_mismatch` | The parent entry does not use the chosen Data Definition. Choose its Definition, or use **Override**. |
| `data.dynamic_inherited_values` | Inherited values need a known Tree and parent. Use **Override** for a wired Tree or Parent Path. |
| `data.missing_asset` | The Data Tree chosen is no longer in the project. Choose another Data Tree. |
| `data.invalid_tree` | The Data Tree cannot be read as a tree. Open it and fix the entries it reports. |
| `data.missing_entry` | No entry of the Data Tree has the path given on a node, or the entry a [Data Tree Entry](data.md#an-entry-in-a-variable) value names is gone. The message names where the value is. Choose an existing entry. |
| `data.invalid-values` | The stored Values are not field values. Set **Values** again. |
| `data.missing-definition` | The entry names no existing Data Definition. Choose one. |
| `data.required` | A required field or collection has no value. Give it one. |
| `data.out-of-range` | A value is outside its field's Minimum and Maximum. Change the value or the limits. |
| `data.invalid-range` | A field's limits are not usable numbers, Minimum is above Maximum, or the field is not a number. Fix or remove the limits. |
| `data.invalid-rule` | A field's **Required** setting is not on or off. Set it again. |
| `data.invalid-value` | A value is not plain data the project can store. Set it again. |
| `data.type-mismatch` | A value does not match its field's type. Set it again. |
| `data.asset-type` | A field holds an asset of another type than it takes. Choose an asset of its type. |
| `data.missing-asset` | A field names an asset that no longer exists. Choose another asset. |
| `data.missing-enum` | A field's Enum no longer exists. Choose an existing Enum. |
| `data.missing-enum-member` | A value names a member its Enum no longer has, so the first member is used. Choose another member. |
| `data.missing-structure` | A field's Data Definition or engine type no longer exists. Choose an existing one. |
| `data.unsupported-type` | A field has a type data assets cannot hold. Choose another type. |
| `data.duplicate-key` | Two entries of a Map share a key. Change one of the keys. |
| `data.recursive-schema` | Data Definitions nest more than 64 levels, or contain themselves. Remove the nesting. |
| `data.invalid-schema` | A Data Definition's fields lack unique names or identities. Rename or recreate the fields. |
| `data.ambiguous-schema` | Stored values cannot be matched to the Definition's fields. Check the fields, then save the entry again. |
| `data.unknown-field` | A stored value belongs to a field the Data Definition no longer has; it is kept. Delete it, or add the field back. |
| `data.missing-field` | A field has no stored value and uses its default. Set a value to keep it. |
| `data.type-changed` | A field's type changed, so its stored value no longer fits. Set the value again. |

## Scenes, Scene Layers and Timelines

| Code | What it means and what to do |
| --- | --- |
| `scene.owned_actor_missing` | A node names an actor no longer in its Scene or Scene Layer. Choose another actor, or delete the node. |
| `scene.owned_component_missing` | A node names a component its actor no longer has. Choose another component, or delete the node. |
| `scene.owned_timeline_clip_missing` | A node names a Timeline Clip no longer in its Scene or Scene Layer. Choose another clip, or delete the node. |
| `scene.sheared_actor_transform` | Nonuniform parent scale with an oblique rotation shears the actor; Play shows the nearest transform and physics rejects it. Make the parent's scale uniform. |
| `namedSlot.duplicate` | Several 2D Named Slots share a name, so content goes into the first. Rename the others. |
| `timeline.asset_empty` | A Timeline Asset holds no Timeline Clips. Bind a clip to it, or create a Timeline Clip asset for it. |
| `timeline.clip_not_in_asset` | A node names a Timeline Clip its asset no longer holds. Choose another clip. |
| `timeline.clip_name_collision` | Two clips of one asset share a name. Rename one of them. |
| `timeline.event_name_collision` | Two event tracks of a clip fire events with one name. Rename one of them. |
| `timeline.missing_target` | A track's actor or component no longer exists, so Play skips it. Bind the track again, or delete it. |
| `timeline.property_unavailable` | A track animates a property its target no longer has, so Play skips it. Choose another property, or delete the track. |
| `timeline.proxy_kind_mismatch` | A Timeline proxy stands in for the other kind of object. Use the bind node for its kind. |
| `timeline.proxy_member_missing` | A node names a proxy its clip no longer has, or none. Pick a proxy in the **Inspector**. |
| `component.only_first_used` | An actor has two components of a kind it uses one of (Render Target Capture, Rigid Body, Nav Agent or Scene Streaming), so the later one does nothing. Remove it, or put it on a child actor; for Scene Streaming, place another Scene Streaming actor. |
| `physics.collider_without_body` | A collider has no Rigid Body on its actor, so it is not simulated. Add a Rigid Body, or turn on what the message names. |
| `physics.collider_other_world` | A Collider has a shape that only the other **Physics World** has, such as a Sphere in a 2D scene, so it does nothing. Choose another **Shape Kind**. |
| `physics.body_without_collider` | A Rigid Body has no collider on its actor, so it collides with nothing. Add a collider. |
| `physics.movement_conflict` | Movement cannot simulate on the actor for the reasons given. Fix what the message names. |
| `physics.movement_collider_missing` | Movement's **Collider** names a Collider that is gone or is no longer a capsule, so Movement uses its own Radius and Height. Choose a capsule Collider, or None. |
| `physics.mesh_collision_empty` | A mesh collides through its Model's collision shapes, and the Model has none. Add collision to the Model, or use another collider. |
| `physics.mesh_collision_2d` | Mesh collision only works in 3D scenes. Use a 2D collider. |

## Code assets

| Code | What it means and what to do |
| --- | --- |
| `code.syntax` | The source cannot be read. Fix it on the line shown. |
| `code.source_missing` | The asset's source file is missing. Restore the `.ts` file, or delete the Code asset. |
| `code.no_class` | The source exports no class. Export one default class. |
| `code.default_export` | The default export is not a class. Export a class. |
| `code.named_export` | A declaration other than the default class is exported. Remove `export` from it. |
| `code.import` | The source imports a module, which Code assets cannot. Reach what it needs through its own source or `this.ctx`. |
| `code.class_name` | The default class has no name. Name it. |
| `code.engine_class_name` | The class has an engine class's name. Give it another name. |
| `code.extends_missing` | The class does not extend its Parent. Add `extends` with the Parent's name. |
| `code.extends_expression` | The class extends an expression, not its Parent by name. Extend the Parent by name. |
| `code.parent` | The Parent cannot be found or used. Choose another Parent. |
| `code.constructor_params` | The constructor takes required parameters, which Haptic cannot pass. Give them defaults, or set them in `beginPlay` or `init`. |
| `code.reserved_member` | A member uses a name every Code class has. Rename it. |
| `code.member_hidden` | A field hides a member of the Parent. Rename it. |
| `code.function_name` | Two methods are shown with one name. Rename one of them. |
| `code.variable_name` | Two fields are shown with one name. Rename one of them. |
| `code.generator` | A generator method cannot be called from graphs. Make it an ordinary or `async` method. |
| `code.override_keyword` | A method overrides the Parent's without `override`. Add `override`. |
| `code.override_missing` | A member marked `override` overrides nothing. Remove `override`, or rename the member. |
| `code.override_sealed` | A method replaces a Code parent's method marked `@sealed`. Rename the method, or remove `@sealed` from the parent's. |
| `code.override_constructor` | The constructor is marked `override`. Remove it. |
| `code.override_params` | An override takes more required parameters than the engine passes. Make the others optional. |
| `code.super_member` | `super` names a member the Parent does not have. Call a member it has, or remove the `super` call. |
| `code.foreign_member` | A method has the name of an event another base runs, so it never runs here. Rename it, or change the Parent. |
| `code.unreachable_member` | A field has the name of an engine member, so other objects cannot reach it. Rename it. |
| `code.tick_setting` | The class sets a tick setting, but its base does not tick. Remove the setting. |
| `code.class_instanceof` | `instanceof` is used with a class value, which always throws. Use `Engine.Casting.castToObject`. |
| `code.library_function` | A Function Library function that does not exist is called, which throws. Call a function it has, or check its spelling. |
| `code.library_member` | A Function Library has no function of the name that is read, so it is undefined. Name a function it has, or check its spelling. |
| `code.editor_library` | An Editor Function Library is called outside editor utilities. Call it only from Editor Utility Objects and Editor Function Libraries. |
| `code.engine_unknown` | `Engine.` names something that is not an engine function. Use one that exists, or check its spelling. |
| `code.engine_await` | An engine function that waits is called without `await`. Await it inside an `async` method. |
| `code.engine_needs_game` | An editor tool calls an engine function that [needs a running game](editor-scripting.md#nodes-that-need-a-game), which it does not have. Remove the call. |
| `code.async_dropped` | An `async` method is started without `await` or `return` in a function that is not `async`, so engine functions fail in it after its first wait. [Await or return it](code.md#await-or-return-async-methods). |
| `code.engine_for_await` | `for await` is used in Code that calls engine functions. Await each value in a loop instead. |
| `code.engine_value` | `Engine` or `Math` is used as a value, which includes every function in the compiled code. Call the functions directly. |
| `code.engine_member_value` | `this[…]` includes every engine member in the compiled code. Name the member directly. |
| `code.engine_event_function` | An engine function that takes an event gets something other than a function. Pass a method or an arrow function. |
| `code.engine_event_no_object` | An engine function runs the event on the class's object, and this base has none. Call it from a class that has one. |
| `code.input_missing` | An Input reference names no asset, so the call fails when it runs. Choose an existing Input Action or Axis. |
| `code.input_kind` | An Input reference names an asset of another type. Choose an asset of the type expected. |
| `code.input_dynamic` | An Input reference is not written out, so an exported game may lack the input. Write the reference out. |
| `code.interface` | An implemented Script Interface cannot be found or used. Choose an existing interface. |
| `code.interface_method` | The class implements a Script Interface without one of its methods. Add the method. |
| `code.interface_params` | An interface method takes more required parameters than the interface passes. Make the others optional. |
| `code.interface_engine_member` | An interface method would replace an engine member. Rename the interface function. |
| `code.dispatcher_new` | An Event Dispatcher is made outside a field declaration. Declare it as a field. |
| `code.dispatcher_field` | An Event Dispatcher field is static or private. Make it a public field. |
| `code.dispatcher_args` | `new EventDispatcher` gets arguments. Write the values as its type instead. |
| `code.dispatcher_type` | An Event Dispatcher's value types cannot be read. Write them as a tuple of named types. |
| `code.dispatcher_pin` | Two values of an Event Dispatcher are shown with one name. Rename one of them. |
| `code.dispatcher_override` | An Event Dispatcher is marked `override`. Remove it. |
| `code.dispatcher_redeclared` | The Parent already has an Event Dispatcher of that name. Rename this one. |
| `code.dispatcher_no_object` | This base has no object other code holds, so it cannot have Event Dispatchers. Remove it. |
| `code.debug_command` | A `debugCommand` is set on a class that is not a Debug Command, or is not an object literal. Fix or remove it. |
| `code.debug_command_name` | The command name is reserved by the engine. Choose another name. |
| `code.debug_command_param` | A command argument has a type commands cannot take. Use a string, number, boolean or a union of strings. |

## Behaviour Trees

| Code | What it means and what to do |
| --- | --- |
| `bt.missing_root` | The tree has no Root node. Add one. |
| `bt.cycle` | Parent and child connections form a loop. Remove a connection. |
| `bt.unknown_child` | A node lists a child that no longer exists. Delete the connection. |
| `bt.multiple_parents` | A node is a child of more than one node and runs only under the first. Remove the other connections. |
| `bt.task_has_children` | A task has children. Move them under a Selector, Sequence or Parallel. |
| `bt.composite_empty` | A composite has no children. Add at least one. |
| `bt.parallel_too_small` | A Parallel has fewer than two children. Add another child. |
| `bt.missing_key` | A Blackboard key field is empty: a Set Blackboard does nothing, a Move to Blackboard Key fails, and a decorator keeps its node from running. Choose a key. |
| `bt.missing_asset` | **Play Animation** has no **Clip Asset**, or **Play Sound** no **Audio**, so the task fails. Choose one. |
| `bt.missing_class` | The Class of a custom task, decorator or service is no longer in the project or is not based on BTTask, BTDecorator or BTService, or a composite has a custom Class, which composites cannot have. Delete it from the tree, or choose another Class. |
| `bt.no_blackboard` | A node names a Blackboard key in a tree with no Blackboard. Choose one in the tree's **Blackboard** window. |
| `bt.missing_blackboard_key` | A node uses a key the Blackboard does not declare. Choose another key, or add it to the Blackboard. |
| `bt.invalid_blackboard_key_type` | A node needs a Vector or Object Reference key and has another. Choose another key. |

## Animation Graphs

| Code | What it means and what to do |
| --- | --- |
| `anim.missingEntry` | The State Machine has no entry state. Select a state and turn on **Entry State**. |
| `anim.emptyStateName` | A state or State Alias has no name. Name it. |
| `anim.duplicateStateName` | Two states share a name. Rename one of them. |
| `anim.emptyAlias` | A State Alias covers no state, so its transitions never leave. Choose the states it covers. |
| `anim.badTransition` | A transition enters a State Alias or joins a state that no longer exists. Delete it and draw it again. |
| `anim.duplicateTransition` | Two transitions join the same states; the canvas shows one and **Priority** decides. Delete one under **Transitions**. |
| `anim.duplicateTransitionId` | Two transitions share one identity. Delete one and add it again. |
| `anim.missingRuleNode` | A transition rule lacks its Enter State or Exit State node. Add it. |
| `anim.duplicateRuleNode` | A transition rule has more than one Enter State or Exit State node. Delete the extra one. |
| `anim.eventWires` | An Animation Event gained or lost its Duration, so its node's pins changed and a wire from an old pin does nothing. Wire the new pins. |
| `anim.ignoredExitState` | A one-way transition's Exit State is not used, so its condition is ignored. Wire it into Enter State. |
| `anim.missingOutput` | A state graph has no Output Pose or Output Frame, or more than one. Keep exactly one. |
| `anim.duplicateVariable` | Two variables share a name. Rename one of them. |
| `anim.emptyCachedPoseName` | **Save Cached Pose** has no name. Name it. |
| `anim.duplicateCachedPose` | Two **Save Cached Pose** nodes share a name. Choose a unique name. |
| `anim.missingCachedPose` | **Use Cached Pose** names a pose nothing saves, or none. Choose a saved pose. |
| `anim.cachedPoseCycle` | A cached pose uses itself. Remove the **Use Cached Pose** that leads back to it. |
| `anim.clipKind` | A player holds an asset of the wrong kind for the graph. Choose an Animation, Sprite Animation or Blend Space of the right kind. |
| `anim.missingClip` | A player names no Animation, Sprite Animation or Blend Space, so it plays nothing. Choose one. |
| `anim.clipSkeleton` | An Animation or Blend Space is not on the graph's Skeleton. Choose one for that Skeleton. |
| `anim.skeletonMismatch` | An Animation's Skeleton does not match its Model's. Choose an Animation for that Skeleton. |
| `anim.additiveAsPose` | An additive Animation plays as a pose. Play it through **Apply Additive**'s **Additive** input. |
| `anim.notAdditive` | An Animation that is not additive feeds **Apply Additive**'s **Additive** input. Use an additive Animation. |
| `anim.spriteMissing` | A 2D Animation Graph is on an actor whose Sprite component has no Sprite, so it shows nothing in the game. Choose a Sprite. |
| `anim.mixedEvent` | An Animation Event has a Duration in some clips but none in others, whose events do not run its node. Give them all a Duration, or rename those without one. |
| `anim.missingBone` | A node names no bone, so it changes nothing. Choose a bone. |
| `anim.missingBranch` | A **Blend Pose** of **Layered Blend per Bone** has no branch, so it plays on no bone. Use **Add Branch** and pick a bone. |

## Extension graphs

Graphs that an extension's graph type defines, such as a Dialogue.

| Code | What it means and what to do |
| --- | --- |
| `graph.unknown_node` | A node is not part of this graph type, usually because the extension that declares it is turned off. Delete the node, or turn the extension on. |
| `graph.duplicate_entry` | The graph has more than one of an entry node it allows once. Delete all but one. |
| `graph.no_entry` | The graph has no entry node, so it cannot run. Add one. |
| `graph.dangling_edge` | A wire names a node or pin that does not exist. Delete the wire. |
| `graph.type_mismatch` | A wire joins pins whose types do not match. Delete the wire. |
| `graph.data_cycle` | A node reads its own output through other pure nodes. Remove a wire to break the loop. |
| `graph.required_field` | A required field is empty. Enter a value. |
| `graph.unreachable` | No entry node leads to a node, so it never runs. Wire it into an entry node's chain, or delete it. |

## Materials

| Code | What it means and what to do |
| --- | --- |
| `material.noOutput` | The Material has no output node. Add one. |
| `material.multipleOutputs` | The Material has more than one output node. Delete the extra one. |
| `material.unknownNode` | A node is not in the Material catalog. Delete it. |
| `material.unknownPin` | A wire names a pin its node does not have. Delete the wire. |
| `material.danglingEdge` | A wire leads to a node that is gone. Delete the wire. |
| `material.duplicateConnection` | An input has more than one wire. Remove one of them. |
| `material.cycle` | Nodes form a loop. Remove a wire to break it. |
| `material.typeMismatch` | A wire joins values of types that do not connect. Delete the wire, or convert the value. |
| `material.genericConflict` | A node that needs numbers gets something else. Connect numbers or vectors. |
| `material.missingInput` | A required input has no value, so the graph cannot compile. Wire a value into it, or pick the Texture on a node that takes one. |
| `material.ignoredInput` | An output input is ignored by the Blend Mode or Shading Model. Disconnect it, or change the setting. |
| `material.domainMismatch` | A node cannot be used in this Material's domain. Delete it, or change the **Domain**. |
| `material.stageMismatch` | A node that runs per pixel feeds **World Position Offset**. Use another node for the offset. |
| `material.capability` | A node needs a feature this device does not have. Use another node. |
| `material.missingTexture` | A Texture is gone or did not load. Choose another Texture, or reimport it. |
| `material.appendVector` | An Append Vector joins more than 4 channels. Take fewer with **Component Mask** or **Swizzle** first. |
| `material.vectorMask` | A Component Mask keeps no component. Turn on at least one. |
| `material.swizzle` | A Swizzle names a component other than X, Y, Z or W. Choose its components again. |
| `material.space` | A Vector Transform uses a space that this Material does not have. Choose World or View. |
| `material.customGlsl` | A Custom GLSL node's inputs, outputs or body cannot be used. Fix what the message names. |
| `material.globalParameter` | A Global Parameter node names a parameter that is gone or has another type. Choose another one. |
| `material.parameter.missingName` | A parameter has no name. Name it. |
| `material.parameter.duplicateName` | Two parameters share a name. Rename one of them. |
| `material.staticSwitch.value` | A Static Switch is given a value that can change, but it chooses while the Material compiles. Type a number or connect a Float, or use **Select** instead. |
| `material.reroute.missingName` | A Named Reroute has no name. Name it. |
| `material.sceneColorBlend` | **Scene Color** is in an Opaque or Masked Surface Material, which nothing shows through. Set the **Blend Mode** to Translucent, Additive or Multiply. |
| `material.reroute.duplicateName` | Two Named Reroutes share a name. Rename one of them. |
| `material.reroute.missingDeclaration` | A node reads a Named Reroute that is gone. Choose another one, or delete the node. |
| `material.reroute.selfUse` | A Named Reroute uses itself. Remove the wire that leads back to it. |
| `material.function.missing` | A Material Function node has no function, or one that is gone. Choose a function. |
| `material.function.recursive` | Material Functions call each other in a loop. Remove one of the calls. |
| `material.function.misplaced` | A node can only be used in a Material, or only in a Material Function. Delete it. |
| `material.function.noOutputs` | A Material Function has no outputs. Add one. |
| `material.function.unboundOutput` | A Material Function output has nothing wired into it. Wire a value into it. |
| `material.function.duplicatePin` | A Material Function lists one pin twice. Delete one of them. |
| `material.tooLarge` | The Material grows too large once its functions are inlined. Call nested functions fewer times. |
| `material.postProcessCost` | A Post-Process Material runs a full-screen pass and is off by default on iPad. Keep it cheap, or turn it on only where needed. |
| `materialInstance.missingParent` | A Material Instance does not lead to a Material: a **Parent** is missing. Choose another **Parent**. |
| `materialInstance.cycle` | Material Instance parents form a loop. Choose another parent. |
| `materialInstance.tooDeep` | A Material Instance has too many parents above it. Choose a parent nearer a Material. |
| `materialInstance.unusedOverride` | A Material Instance overrides a parameter its parent Material does not have, or has as another type, so the override is not used. Remove the override, or set it again. |
| `material.compile.unsupportedNode` | This version of the engine cannot build a node. Delete or replace it. |
| `material.compile.blockFailed` | A node failed to build. Check its values, or replace it. |
| `material.compile.connectionFailed` | A node could not take a wired value. Delete the wire, or convert the value. |
| `material.compile.plumbingFailed` | The Material's shared setup failed to build. Reopen the Material. |
| `material.compile.buildFailed` | The Material failed to build. Fix the node the message names, or reopen the Material. |
| `material.compile.failed` | The shader failed to compile. Fix what the message names, usually in a Custom GLSL node. |
| `material.compile.glsl` | A Custom GLSL node's code does not compile; the message gives the driver's error and, when it can, the line in the node's **Function Body**. Fix the code there. |
| `material.compile.stalled` | The shader, or a Particle Graph's Preview, took too long to build. Simplify the Material or Particle Graph, or reopen it. |
| `material.compile.cancelled` | A build was cancelled because the Material changed or closed. Nothing to do. |
| `material.framegraph.missing` | A post-process pass names a Material that is not loaded or no longer in the project, so the pass is skipped. Choose another Material for the pass. |
| `material.framegraph.domain` | A post-process pass's Material is not a Post-Process Material, so the pass is skipped. Choose one that is, or change its **Domain**. |
| `material.framegraph.buffer` | A post-process pass reads the scene's depth or normals where they are not available, so the pass is skipped. Remove the node the message names. |
| `material.framegraph` | A post-process pass could not be set up, so it is skipped. Reopen the Scene. |
| `material.parameter` | A post-process pass sets a parameter its Material does not have, or has as another type, so the parameter keeps its default. Choose another parameter, or change its value. |
| `material.glslConversion.unsupported` | GLSL source being converted to a Material uses something the converter does not support. Change the line the message names. |

## Particle Graphs

| Code | What it means and what to do |
| --- | --- |
| `particle.noOutput` | The graph has no Emitter Output. Add one. |
| `particle.multipleOutputs` | The graph has more than one Emitter Output. Delete the extra one. |
| `particle.unknownNode` | A node is not in the Particle Graph catalog. Delete it. |
| `particle.unsupportedNode` | A node is not available in Particle Graphs yet. Delete it. |
| `particle.unknownPin` | A wire names a pin its node does not have. Delete the wire. |
| `particle.danglingEdge` | A wire leads to a node that is gone. Delete the wire. |
| `particle.duplicateConnection` | An input has more than one wire. Remove one of them. |
| `particle.cycle` | Nodes form a loop. Remove a wire to break it. |
| `particle.typeMismatch` | A wire joins values of types that do not connect. Delete the wire, or convert the value. |
| `particle.genericConflict` | A node's inputs are vectors of different sizes. Use Split and Combine to convert them. |
| `particle.missingInput` | A required input has no connection, so the graph cannot compile. Wire a value into it. |
| `particle.spineFanOut` | A Particle output feeds more than one node; only one branch reaches Emitter Output. Keep one wire. |
| `particle.unreachable` | A node does not reach Emitter Output and has no effect. Connect it to the spine, or delete it. |
| `particle.multipleShapes` | A later Shape on the spine overrides this one. Delete one of them. |
| `particle.multipleSpriteSheets` | A later Sprite Sheet on the spine overrides this one. Delete one of them. |
| `particle.spriteSheetMissing` | A node needs a Sprite Sheet on the spine. Add one. |
| `particle.colorOverridden` | A later node overwrites this Color every frame. Read Initial Color or Particle Color there to keep it. |
| `particle.perParticleInEmitRate` | **Emit Rate** reads a per-particle value, so the emitter may never spawn. Use an emitter value. |
| `particle.noMotion` | Particles never move. Add **Apply Velocity** or **Update Position** to the spine. |
| `particle.shapeDirectionPair` | A Shape emits radially until both directions are set. Set the other of **Direction 1** and **Direction 2**, or clear both. |
| `particle.meshShapeModel` | A Mesh Shape has no Model, so particles spawn at the emitter. Choose a Model. |
| `particle.missingMaterial` | The emitter has no Material, as a new one, or one that is gone, so it shows nothing in the game. Choose a particle Material on **Emitter Output**. |
| `particle.materialDomain` | The emitter's Material is not a particle Material. Choose one whose **Domain** is Particle. |
| `particle.parameterMissing` | A Parameter node's parameter is gone. Delete the node, and add a new parameter from **Add Node** if you need one. |
| `particle.globalParameter` | A Global Parameter node names a parameter that is gone or has another type. Choose another one. |
| `particle.cpuBudget` | The capacity is above what Particle Graphs simulate cheaply on iPad. Lower **Capacity** on **Emitter Output**. |
| `particle.spawnEmitterMissing` | **Spawn Emitter** has no Emitter. Choose one in the **Inspector**. |
| `particle.spawnEmitterUnknown` | **Spawn Emitter**'s Emitter is gone. Choose another one. |
| `particle.spawnCycle` | **Spawn Emitter** leads back to this graph, or to graphs that spawn each other. Choose another Emitter. |
| `particle.spawnDepth` | Spawned emitters nest deeper than play allows, so the deepest do not play. Spawn fewer levels. |
| `particle.compile.unsupportedNode` | This version of the engine cannot build a node. Delete or replace it. |
| `particle.compile.typeMismatch` | The engine rejects a wired value. Delete the wire, or convert the value. |
| `particle.compile.connectionFailed` | A node could not take a wired value. Delete the wire, or convert the value. |
| `particle.compile.buildFailed` | A node or the effect failed to build. Check the values of the node the message names, or replace it. |

## Project files

These warnings come from the project's own files, not from a graph: a project made on another computer, or files changed outside the editor. The project opens and works as it is; rename the files so it also works on Windows. See [Names that work on Windows](../projects/storage.md#names-that-work-on-windows).

| Code | What it means and what to do |
| --- | --- |
| `path.case_collision` | Two or more files or folders in one folder have names that differ only by letter case, such as `Hero.png` and `hero.png`. Windows, macOS and iOS treat them as one name, so only one would survive a copy there. Rename all but one. |
| `path.windows_name` | A file or folder name Windows does not allow: it holds `< > : " / \ \| ? *` or a control character, is a reserved device name such as `CON` or `LPT1`, ends with a period or a space, or is longer than 255 characters. Rename it. |
| `path.too_long` | A path inside the project is longer than 160 characters, so the project may not open on Windows. Rename it, or move it nearer the top of the project. |
