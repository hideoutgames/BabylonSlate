# Class Nodes

Nodes for Class graphs: the event graphs and functions of Objects, Actors, components and every other class. Grouped as in **Add Node**.

## Events

| Node | Description |
| --- | --- |
| [Call Custom Event](call-custom-event.md) | Runs a custom event on a target object, then continues. |
| [Call Parent Event](call-parent-event.md) | Runs the parent class's version of an event that this graph overrides. |
| [Event Begin Play](event-begin-play.md) | Runs once when an actor or one of its components starts playing. |
| [Event Custom](event-custom.md) | Defines an event of your own that other graphs can call by name. |
| [Event On Update Letters](event-on-update-letters.md) | Runs every tick on a Rich Text 2D Letter Effect with the letters inside its tag. |
| [Event On Editor Begin Play](event-on-editor-begin-play.md) | Runs when the editor loads an Editor Utility Object. |
| [Event On Actor Destroyed](event-on-actor-destroyed.md) | Runs when the actor this graph belongs to is destroyed. |
| [Event On State Restored](event-on-state-restored.md) | Runs when a streamed Scene with Persistent State has loaded again and everything in it is as it was. |
| [Event On Actor Traveled](event-on-actor-traveled.md) | Runs when an actor goes into this actor's Portal and out of the one it links to. |
| [Event On Appear Finished](event-on-appear-finished.md) | Runs when a 2D Rich Text finishes revealing forwards. |
| [Event On Audio Finished](event-on-audio-finished.md) | Runs when an Audio component finishes playing a sound. |
| [Event On Begin Overlap](event-on-begin-overlap.md) | Runs when the actor's collider starts overlapping another actor, where one of the two is a trigger. |
| [Event On Checked Changed](event-on-checked-changed.md) | Runs when a checkbox, radio button or toggle changes its checked state. |
| [Event On Click](event-on-click.md) | Runs when a 2D Button is clicked or tapped. |
| [Event On Command Run](event-on-command-run.md) | Runs when the command it defines is entered in the console. |
| [Event On Disappear Finished](event-on-disappear-finished.md) | Runs when Play Reverse has hidden every letter of a 2D Rich Text. |
| [Event On Editor Shutdown](event-on-editor-shutdown.md) | Runs when the project closes or its Editor Utility Objects are reloaded. |
| [Event On Editor Startup](event-on-editor-startup.md) | Runs when the editor starts the project's Editor Utility Objects. |
| [Event On End](event-on-end.md) | Runs once when the Game Instance or a subsystem shuts down. |
| [Event On End Overlap](event-on-end-overlap.md) | Runs when the actor's collider stops overlapping another actor it was overlapping. |
| [Event On First Scene Loaded](event-on-first-scene-loaded.md) | Runs once per session when the first scene has finished loading. |
| [Event On Focus Activate](event-on-focus-activate.md) | Runs when the focused 2D element is activated from the keyboard or gamepad. |
| [Event On Focus Enter](event-on-focus-enter.md) | Runs when a 2D element gains focus. |
| [Event On Focus Leave](event-on-focus-leave.md) | Runs when a 2D element loses focus. |
| [Event On Game Loaded](event-on-game-loaded.md) | Runs after Load Game restores saved world state and references, before gameplay continues. |
| [Event On Hit](event-on-hit.md) | Runs on each physics step that the actor's collider touches another solid collider. |
| [Event On Init](event-on-init.md) | Runs once when the Game Instance or a subsystem is created. |
| [Event On Letter Appear](event-on-letter-appear.md) | Runs on a Rich Text 2D Appear Mode for one letter of a 2D Rich Text as the text appears. |
| [Event On Letter Shown](event-on-letter-shown.md) | Runs when a letter of a 2D Rich Text starts appearing. |
| [Event On Mouse Enter](event-on-mouse-enter.md) | Runs when the pointer moves onto a 2D Button. |
| [Event On Mouse Leave](event-on-mouse-leave.md) | Runs when the pointer moves off a 2D Button. |
| [Event On Movement Jumped](event-on-movement-jumped.md) | Runs when the actor's Movement component starts a jump. |
| [Event On Movement Landed](event-on-movement-landed.md) | Runs when the actor's Movement component touches the ground after being airborne. |
| [Event On Movement Left Ground](event-on-movement-left-ground.md) | Runs when the actor's Movement component stops being on the ground. |
| [Event On Movement Started](event-on-movement-started.md) | Runs when the actor's Movement component starts moving horizontally. |
| [Event On Movement Stopped](event-on-movement-stopped.md) | Runs when the actor's Movement component stops moving horizontally. |
| [Event On Navigation Generation Finished](event-on-navigation-generation-finished.md) | Runs each time a navigation mesh that is built while the game runs is complete. |
| [Event On Particles Finished](event-on-particles-finished.md) | Runs when a Particle component stops playing and its last particles are gone. |
| [Event On Portal Traveled](event-on-portal-traveled.md) | Runs on an actor that went through a Portal, in the frame it came out. |
| [Event On Press End](event-on-press-end.md) | Runs when a press on a 2D Button ends. |
| [Event On Press Start](event-on-press-start.md) | Runs when a press begins on a 2D Button. |
| [Event On Range Changed](event-on-range-changed.md) | Runs when the lower or upper value of a 2D Range Slider changes. |
| [Event On Scene Actor Destroyed](event-on-scene-actor-destroyed.md) | Runs on a Scene Subsystem when an actor it saw spawn is destroyed. |
| [Event On Scene Actor Spawned](event-on-scene-actor-spawned.md) | Runs on a Scene Subsystem when an actor in the scene is about to begin play. |
| [Event On Scene Exit](event-on-scene-exit.md) | Runs when the current scene is removed, for a scene change or when Play ends. |
| [Event On Scene Finish Loading](event-on-scene-finish-loading.md) | Runs each time a scene has finished loading. |
| [Event On Scene Layer Actor Switched](event-on-scene-layer-actor-switched.md) | Runs on a Scene Layer Actor Switcher after it has changed the actor on display. |
| [Event On Scene Layer Actor Switched From](event-on-scene-layer-actor-switched-from.md) | Runs on a Scene Layer Actor when a switcher replaces it with another. |
| [Event On Scene Layer Actor Switched to](event-on-scene-layer-actor-switched-to.md) | Runs on a Scene Layer Actor when a switcher makes it the actor on display. |
| [Event On Scene Layer Actor Switching](event-on-scene-layer-actor-switching.md) | Runs on a Scene Layer Actor Switcher immediately before it changes the actor on display. |
| [Event On Scene Layer Added](event-on-scene-layer-added.md) | Runs on a Scene Subsystem when a Scene Layer is created while the subsystem exists. |
| [Event On Scene Layer Removed](event-on-scene-layer-removed.md) | Runs on a Scene Subsystem when a Scene Layer it saw added is removed. |
| [Event On Scene Loaded](event-on-scene-loaded.md) | Runs on a Scene Subsystem after its scene has finished loading. |
| [Event On Scene Open](event-on-scene-open.md) | Runs when a scene is opened in the editor. |
| [Event On Scene Saved](event-on-scene-saved.md) | Runs when a scene is saved in the editor. |
| [Event On Scene Start Loading](event-on-scene-start-loading.md) | Runs when the game begins loading a scene. |
| [Event On Selection Changed](event-on-selection-changed.md) | Runs when the selected option of a 2D Dropdown changes. |
| [Event On Streamed Scene Loaded](event-on-streamed-scene-loaded.md) | Runs on a Scene Subsystem when a streamed sub-scene becomes ready. |
| [Event On Streamed Scene Unloaded](event-on-streamed-scene-unloaded.md) | Runs on a Scene Subsystem when a streamed sub-scene is unloaded. |
| [Event On UI Text Changed](event-on-ui-text-changed.md) | Runs when the text in a 2D Text Input control changes. |
| [Event On Text Changed](event-on-text-changed.md) | Runs when the text of a text display component changes. |
| [Event On Text Submitted](event-on-text-submitted.md) | Runs when the player confirms the text in a 2D Text Input control. |
| [Event On Value Changed](event-on-value-changed.md) | Runs when the value of a slider, numeric input or progress bar changes. |
| [Event On Save Migration](event-on-save-migration.md) | Updates a staged copy of an older save while Load Game runs. |
| [Event On Scalability Changed](event-on-scalability-changed.md) | Runs when the renderer confirms or rejects the latest quality request. |
| [Event Physics Tick](event-physics-tick.md) | Runs once before every physics step, giving the length of the step. |
| [Event Tick](event-tick.md) | Runs once on every frame, or once every **Tick Interval**, giving the time since the previous tick. |

## Flow

| Node | Description |
| --- | --- |
| [Branch](branch.md) | Runs one of two paths depending on a condition. |
| [Break](break.md) | Leaves the loop it is inside and continues from that loop's Completed output. |
| [Do N](do-n.md) | Lets execution through up to N times, then blocks it until it is reset. |
| [Do Once](do-once.md) | Lets execution through the first time only, until it is reset. |
| [Flip Flop](flip-flop.md) | Alternates between two outputs each time it runs, starting with A. |
| [For Each](for-each.md) | Runs Loop Body once for every element of an array. |
| [For Each Map](for-each-map.md) | Runs Loop Body once for every key and value pair in a map. |
| [For Loop](for-loop.md) | Runs Loop Body once for each integer from First Index to Last Index. |
| [Gate](gate.md) | Passes execution through only while the gate is open. |
| [Input](input.md) | Starts a function and provides the values its caller passed in. |
| [Output](output.md) | Returns values to the caller and ends the function. |
| [Reroute](reroute.md) | Passes one wire through a point you can move, to tidy the graph. |
| [Sequence](sequence.md) | Starts its outputs in order, from the first to the last, without waiting for a Delay on any of them. |
| [Switch on Int](switch-on-int.md) | Runs the output whose number matches an integer value, or Default if none match. |
| [Switch on String](switch-on-string.md) | Runs the output whose text matches a string value, or Default if none match. |
| [While Loop](while-loop.md) | Repeats Loop Body for as long as Condition is true. |

## Variables

| Node | Description |
| --- | --- |
| [Get Variable](get-variable.md) | Returns the current value of a variable. |
| [Set By-Ref Var](set-by-ref-var.md) | Writes **Value** into the variable connected to **Target**, such as a Pass-By-Reference function input. |
| [Set Variable](set-variable.md) | Sets a variable to a new value and passes that value on. |
| [Validated Get](validated-get.md) | Reads an object variable and runs **Is Valid** only if it holds an object. |

## Functions

| Node | Description |
| --- | --- |
| [Call Function](call-function.md) | Calls a function defined on a class and continues when it returns. |
| [Call Parent Function](call-parent-function.md) | Runs the parent class's version of the function this override replaces, and returns its outputs. |

## Event Dispatchers

| Node | Description |
| --- | --- |
| [Bind Event to Event Dispatcher](bind-event-to-event-dispatcher.md) | Adds an event to an Event Dispatcher, so each Call runs it. |
| [Call Event Dispatcher](call-event-dispatcher.md) | Runs every event bound to an Event Dispatcher, in the order they were bound, then continues. |
| [Create Event](create-event.md) | A delegate that runs a chosen custom event or function on an object. |
| [Unbind All Events From Event Dispatcher](unbind-all-events-from-event-dispatcher.md) | Removes every event bound to an Event Dispatcher. |
| [Unbind Event From Event Dispatcher](unbind-event-from-event-dispatcher.md) | Removes an event from an Event Dispatcher. |

## Global Events

| Node | Description |
| --- | --- |
| [Call Global Event](call-global-event.md) | Runs a Global Event on every object that receives it, in the order they began, then continues. |
| [Global Event](global-event.md) | Runs when any graph calls this Global Event. |

## Interface

| Node | Description |
| --- | --- |
| [Call Interface Function](call-interface-function.md) | Calls a Script Interface method on another object and continues when it returns. |

## Casting

| Node | Description |
| --- | --- |
| [Cast to Object](cast-to.md) | Tests whether an object belongs to a class and returns it as that class if so. |
| [Float to Int](float-to-int.md) | Converts a Float to an Int by dropping the fractional part. |
| [Int to Float](int-to-float.md) | Converts an Int to a Float with the same value. |
| [Wildcard Is](wildcard-is.md) | Returns true when a value's type name matches the given tag. |
| [Wildcard to Bool](wildcard-to-bool.md) | Converts an Any value to a Bool and reports whether it worked. |
| [Wildcard to Color](wildcard-to-color.md) | Converts an Any value to a Color and reports whether it worked. |
| [Wildcard to Float](wildcard-to-float.md) | Converts an Any value to a Float and reports whether it worked. |
| [Wildcard to Int](wildcard-to-int.md) | Converts an Any value to an Int and reports whether it worked. |
| [Wildcard to Object](wildcard-to-object.md) | Converts an Any value to an Object Reference and reports whether it worked. |
| [Wildcard to Quaternion](wildcard-to-quaternion.md) | Converts an Any value to a Quaternion and reports whether it worked. |
| [Wildcard to Rotator](wildcard-to-rotator.md) | Converts an Any value to a Rotator and reports whether it worked. |
| [Wildcard to String](wildcard-to-string.md) | Converts any value to text and never fails. |
| [Wildcard to Transform](wildcard-to-transform.md) | Converts an Any value to a Transform and reports whether it worked. |
| [Wildcard to Vector2](wildcard-to-vector2.md) | Converts an Any value to a Vector2 and reports whether it worked. |
| [Wildcard to Vector3](wildcard-to-vector3.md) | Converts an Any value to a Vector3 and reports whether it worked. |
| [Wildcard to Vector4](wildcard-to-vector4.md) | Converts an Any value to a Vector4 and reports whether it worked. |
| [Wildcard Type of](wildcard-type-of.md) | Returns the name of the type a value holds, such as int or vec3. |

## Literal

| Node | Description |
| --- | --- |
| [Make Asset](make-asset.md) | Returns a reference to an asset that you pick on the node. |
| [Make Bool](make-bool.md) | Returns a Bool value that you set on the node. |
| [Make Class](make-class.md) | Returns a class that you pick on the node. |
| [Make Float](make-float.md) | Returns a Float value that you set on the node. |
| [Make Int](make-int.md) | Returns an Int value that you set on the node. |
| [Make Quaternion (Literal)](make-quaternion-literal.md) | Returns a Quaternion value that you enter on the node. |
| [Make String](make-string.md) | Returns a String value that you set on the node. |
| [To String (Bool)](to-string-bool.md) | Converts a Bool to the text true or false. |
| [To String (Color)](to-string-color.md) | Converts a Color to text that lists its four components. |
| [To String (Float)](to-string-float.md) | Converts a Float to its text form, such as 1.5. |
| [To String (Int)](to-string-int.md) | Converts an Int to its text form, such as 42. |
| [To String (Rotator)](to-string-rotator.md) | Converts a Rotator to text that lists its pitch, roll and yaw. |
| [To String (Vector2)](to-string-vector2.md) | Converts a Vector2 to text that lists its x and y values. |
| [To String (Vector3)](to-string-vector3.md) | Converts a Vector3 to text that lists its x, y and z values. |
| [To String (Vector4)](to-string-vector4.md) | Converts a Vector4 to text that lists its four values. |

## Math

| Node | Description |
| --- | --- |
| [Abs](abs.md) | Returns the input with any negative sign removed. |
| [Abs Int](abs-int.md) | Returns a whole number with any negative sign removed. |
| [Acos (Degrees)](acos-degrees.md) | Returns the arccosine of the input as an angle in degrees. |
| [Acos (Radians)](acos.md) | Returns the arccosine of the input as an angle in radians. |
| [Add](add.md) | Returns the sum of two numbers or vectors. |
| [Asin (Degrees)](asin-degrees.md) | Returns the arcsine of the input as an angle in degrees. |
| [Asin (Radians)](asin.md) | Returns the arcsine of the input as an angle in radians. |
| [Atan (Degrees)](atan-degrees.md) | Returns the arctangent of the input as an angle in degrees. |
| [Atan (Radians)](atan.md) | Returns the arctangent of the input as an angle in radians. |
| [Atan2 (Degrees)](atan2-degrees.md) | Returns the angle in degrees of the point (X, Y), measured from the positive X axis. |
| [Atan2 (Radians)](atan2.md) | Returns the angle in radians of the point (X, Y), measured from the positive X axis. |
| [Bitwise And](bitwise-and.md) | Returns the bits set in both of two integers. |
| [Bitwise Not](bitwise-not.md) | Flips every bit of an integer. |
| [Bitwise Or](bitwise-or.md) | Returns the bits set in either of two integers. |
| [Bitwise Xor](bitwise-xor.md) | Returns the bits set in exactly one of two integers. |
| [And Bool](and-bool.md) | Returns true only when both inputs are true. |
| [Equal Bool](equal-bool.md) | Returns true when two Bool values are the same. |
| [Get PI](get-pi.md) | Returns the number PI, about 3.14159. |
| [Not Bool](not-bool.md) | Returns the opposite of the input: true becomes false and false becomes true. |
| [Not Equal Bool](not-equal-bool.md) | Returns true when two Bool values differ. |
| [Or Bool](or-bool.md) | Returns true when at least one input is true. |
| [Xor Bool](xor-bool.md) | Returns true when exactly one of two booleans is true. |
| [Ceil](ceil.md) | Rounds the input up to the nearest whole number. |
| [Clamp](clamp.md) | Limits a value so that it stays between a minimum and a maximum. |
| [Clamp Int](clamp-int.md) | Limits a whole number so that it stays between a minimum and a maximum. |
| [Clamp Angle](clamp-angle.md) | Limits an angle in degrees to an arc. |
| [Cos (Degrees)](cos-degrees.md) | Returns the cosine of an angle in degrees. |
| [Cos (Radians)](cos.md) | Returns the cosine of an angle in radians. |
| [Degrees to Radians](degrees-to-radians.md) | Converts the input from degrees to radians. |
| [Divide](divide.md) | Returns the first number or vector divided by the second. |
| [Ease](ease.md) | Blends between two numbers along an easing curve. |
| [Equal](equal.md) | Returns true when two numbers are exactly equal. |
| [Exp](exp.md) | Returns e raised to a power. |
| [Interp to Float](interp-to-float.md) | Moves a number smoothly toward a target, slowing as it arrives. |
| [Interp to Constant Float](interp-to-constant-float.md) | Moves a number toward a target at a steady speed. |
| [Floor](floor.md) | Rounds the input down to the nearest whole number. |
| [Fraction](fraction.md) | Returns the part of a number after its whole number. |
| [Greater or Equal](greater-or-equal.md) | Returns true when **A** is greater than or equal to **B**. |
| [Greater Than](greater-than.md) | Returns true when **A** is greater than **B**. |
| [Lerp](lerp.md) | Blends from one value to another by an amount between 0 and 1. |
| [Less or Equal](less-or-equal.md) | Returns true when **A** is less than or equal to **B**. |
| [Less Than](less-than.md) | Returns true when **A** is less than **B**. |
| [Logarithm](logarithm.md) | Returns the logarithm of a number to a chosen base. |
| [Math Expression](math-expression.md) | Computes a formula of numbers and vectors that you type on the node. |
| [Max](max.md) | Returns the larger of two numbers. |
| [Max Int](max-int.md) | Returns the larger of two whole numbers. |
| [Min](min.md) | Returns the smaller of two numbers. |
| [Min Int](min-int.md) | Returns the smaller of two whole numbers. |
| [Modulo](modulo.md) | Returns the remainder after dividing one number by another. |
| [Multiply](multiply.md) | Returns the product of two numbers or vectors. |
| [Natural Log](natural-log.md) | Returns the natural logarithm of a number. |
| [Nearly Equal](nearly-equal.md) | Returns true when two numbers are almost the same. |
| [Negate](negate.md) | Flips the sign of a number, or points a vector the opposite way. |
| [Normalize Axis](normalize-axis.md) | Wraps an angle in degrees to between -180 and 180. |
| [Not Equal](not-equal.md) | Returns true when two numbers are not exactly equal. |
| [Power](power.md) | Raises a base number to the power of an exponent. |
| [Radians to Degrees](radians-to-degrees.md) | Converts the input from radians to degrees. |
| [Round](round.md) | Rounds the input to the nearest whole number. |
| [Shift Left](shift-left.md) | Moves an integer's bits toward the high end. |
| [Shift Right](shift-right.md) | Moves an integer's bits toward the low end. |
| [Sign](sign.md) | Returns -1, 0 or 1 depending on the sign of the input. |
| [Sign Int](sign-int.md) | Returns -1, 0 or 1 depending on the sign of a whole number. |
| [Sin (Degrees)](sin-degrees.md) | Returns the sine of an angle in degrees. |
| [Sin (Radians)](sin.md) | Returns the sine of an angle in radians. |
| [Snap to Grid](snap-to-grid.md) | Rounds a number to the nearest multiple of a grid size. |
| [Sqrt](sqrt.md) | Returns the square root of the input. |
| [Square](square.md) | Multiplies a number by itself. |
| [Subtract](subtract.md) | Returns the first number or vector minus the second. |
| [Tan (Degrees)](tan-degrees.md) | Returns the tangent of an angle in degrees. |
| [Tan (Radians)](tan.md) | Returns the tangent of an angle in radians. |
| [Truncate](truncate.md) | Drops the fraction of a number, rounding toward zero. |
| [Wrap](wrap.md) | Keeps a number within a range by wrapping it round. |

## Vector

| Node | Description |
| --- | --- |
| [Angle Between Vector3](angle-between-vector3.md) | Returns the angle between two vectors in degrees. |
| [Break Vector2](break-vector2.md) | Splits a Vector2 into its X and Y numbers. |
| [Break Vector3](break-vector3.md) | Splits a Vector3 into its X, Y and Z numbers. |
| [Break Vector4](break-vector4.md) | Splits a Vector4 into its X, Y, Z and W numbers. |
| [Clamp Vector3 Size](clamp-vector3-size.md) | Keeps a vector's length between a minimum and a maximum. |
| [Cross Vector3](cross-vector3.md) | Returns a vector perpendicular to both input vectors. |
| [Distance Vector2](distance-vector2.md) | Returns the distance between two points. |
| [Distance Vector3](distance-vector3.md) | Returns the distance between two points. |
| [Distance Vector4](distance-vector4.md) | Returns the distance between two Vector4 values. |
| [Dot Vector2](dot-vector2.md) | Returns the dot product of two vectors. |
| [Dot Vector3](dot-vector3.md) | Returns the dot product of two vectors. |
| [Dot Vector4](dot-vector4.md) | Returns the dot product of two vectors. |
| [Equal Vector2](equal-vector2.md) | Returns true when two Vector2 values are exactly the same. |
| [Equal Vector3](equal-vector3.md) | Returns true when two Vector3 values are exactly the same. |
| [Equal Vector4](equal-vector4.md) | Returns true when two Vector4 values are exactly the same. |
| [Get Unit Direction](get-unit-direction.md) | Returns the one-unit direction from one point to another. |
| [Lerp Vector2](lerp-vector2.md) | Blends between two vectors using a factor from 0 to 1. |
| [Lerp Vector3](lerp-vector3.md) | Blends between two vectors using a factor from 0 to 1. |
| [Lerp Vector4](lerp-vector4.md) | Blends between two vectors using a factor from 0 to 1. |
| [Not Equal Vector2](not-equal-vector2.md) | Returns true when two Vector2 values are not exactly the same. |
| [Not Equal Vector3](not-equal-vector3.md) | Returns true when two Vector3 values are not exactly the same. |
| [Not Equal Vector4](not-equal-vector4.md) | Returns true when two Vector4 values are not exactly the same. |
| [Vector2 to Vector3](vector2-to-vector3.md) | Turns a Vector2 into a Vector3 with the same X and Y and the Z you give it. |
| [Vector3 to Vector2](vector3-to-vector2.md) | Turns a Vector3 into a Vector2 with the same X and Y, dropping Z. |
| [Make Vector2](make-vector2.md) | Builds a Vector2 from X and Y numbers. |
| [Make Vector3](make-vector3.md) | Builds a Vector3 from X, Y and Z numbers. |
| [Make Vector4](make-vector4.md) | Builds a Vector4 from X, Y, Z and W numbers. |
| [Mirror Vector3 by Normal](mirror-vector3-by-normal.md) | Bounces a vector off a surface. |
| [Normalize Vector2](normalize-vector2.md) | Returns the vector scaled to a length of 1, keeping its direction. |
| [Normalize Vector3](normalize-vector3.md) | Returns the vector scaled to a length of 1, keeping its direction. |
| [Normalize Vector4](normalize-vector4.md) | Returns the vector scaled to a length of 1, keeping its direction. |
| [Project Vector3 Onto Plane](project-vector3-onto-plane.md) | Flattens a vector onto a plane. |
| [Project Vector3 Onto Vector3](project-vector3-onto-vector3.md) | Returns the part of a vector that points along another. |
| [Interp to Vector3](interp-to-vector3.md) | Moves a vector smoothly toward a target, slowing as it arrives. |
| [Interp to Vector2](interp-to-vector2.md) | Moves a vector smoothly toward a target, slowing as it arrives. |
| [Interp to Vector4](interp-to-vector4.md) | Moves a vector smoothly toward a target, slowing as it arrives. |
| [Interp to Constant Vector3](interp-to-constant-vector3.md) | Moves a vector straight toward a target at a steady speed. |
| [Length Vector2](length-vector2.md) | Returns the length of a vector. |
| [Length Squared Vector2](length-squared-vector2.md) | Returns the length of a vector multiplied by itself. |
| [Length Vector3](length-vector3.md) | Returns the length of a vector. |
| [Length Squared Vector3](length-squared-vector3.md) | Returns the length of a vector multiplied by itself. |
| [Nearly Equal Vector3](nearly-equal-vector3.md) | Returns true when two vectors are almost the same. |
| [Nearly Equal Vector2](nearly-equal-vector2.md) | Returns true when two vectors are almost the same. |
| [Nearly Equal Vector4](nearly-equal-vector4.md) | Returns true when two vectors are almost the same. |
| [Length Vector4](length-vector4.md) | Returns the length of a vector. |
| [Length Squared Vector4](length-squared-vector4.md) | Returns the length of a vector multiplied by itself. |

## Rotator

| Node | Description |
| --- | --- |
| [Break Rotator](break-rotator.md) | Splits a rotator into its pitch, yaw and roll angles in degrees. |
| [Combine Rotators](combine-rotators.md) | Combines two rotators into a single rotation. |
| [Delta Rotator](delta-rotator.md) | Returns the rotation that turns one rotator into another. |
| [Equal Rotator](equal-rotator.md) | Returns true when two rotators turn to exactly the same angles. |
| [Find Look at Rotation](find-look-at-rotation.md) | Returns the rotation that makes forward point from one location toward another. |
| [Get Forward Vector](get-forward-vector.md) | Returns the forward direction of a rotator as a unit vector. |
| [Get Right Vector](get-right-vector.md) | Returns the right direction of a rotator as a unit vector. |
| [Get Up Vector](get-up-vector.md) | Returns the up direction of a rotator as a unit vector. |
| [Inverse Rotator](inverse-rotator.md) | Returns the rotation that undoes a given rotator. |
| [Lerp Rotator](lerp-rotator.md) | Blends between two rotators along the shortest turn, using Alpha as the amount. |
| [Make Rotator](make-rotator.md) | Builds a rotator from pitch, yaw and roll angles in degrees. |
| [Interp to Rotator](interp-to-rotator.md) | Turns a rotator smoothly toward a target, slowing as it arrives. |
| [Nearly Equal Rotator](nearly-equal-rotator.md) | Returns true when two rotators are equal within a small tolerance. |
| [Not Equal Rotator](not-equal-rotator.md) | Returns true when two rotators do not turn to exactly the same angles. |

## Quaternion

| Node | Description |
| --- | --- |
| [Break Quaternion](break-quaternion.md) | Splits a quaternion into its X, Y, Z and W components. |
| [Inverse Quaternion](inverse-quaternion.md) | Returns the quaternion that undoes a rotation. |
| [Make Quaternion](make-quaternion.md) | Builds a quaternion from X, Y, Z and W components. |
| [Multiply Quaternion](multiply-quaternion.md) | Combines two quaternion rotations into one. |
| [Normalize Quaternion](normalize-quaternion.md) | Scales a quaternion to a length of 1 so it is a valid rotation. |
| [Quaternion to Rotator](quaternion-to-rotator.md) | Converts a quaternion into a rotator in degrees. |
| [Rotate Vector](rotate-vector.md) | Rotates a vector by a quaternion and returns the result. |
| [Rotator to Quaternion](rotator-to-quaternion.md) | Converts a rotator in degrees into a quaternion. |
| [Slerp Quaternion](slerp-quaternion.md) | Blends between two quaternions along the shortest path, using Alpha as the amount. |

## Transform

| Node | Description |
| --- | --- |
| [Add Actor Local Offset](add-actor-local-offset.md) | Moves the actor along its own axes, as its rotation turns them; its scale does not stretch the move. |
| [Add Actor Local Rotation](add-actor-local-rotation.md) | Turns the actor about its own axes. |
| [Add Actor World Rotation](add-actor-world-rotation.md) | Turns the actor about the world's axes. |
| [Add Actor World Offset](add-actor-world-offset.md) | Moves an actor along the world's axes by adding an offset to its location. |
| [Break Transform](break-transform.md) | Splits a transform into its location, rotation and scale. |
| [Get Actor Forward Vector](get-actor-forward-vector.md) | Returns the direction an actor faces, as a unit vector along its forward axis. |
| [Get Actor Location](get-actor-location.md) | Returns an actor's location as a vector. |
| [Get Actor Right Vector](get-actor-right-vector.md) | Returns the direction to an actor's right, as a unit vector along its right axis. |
| [Get Actor Rotation](get-actor-rotation.md) | Returns an actor's rotation as a rotator in degrees. |
| [Get Actor Scale](get-actor-scale.md) | Returns an actor's scale on each axis as a vector. |
| [Get Actor Transform](get-actor-transform.md) | Returns an actor's location, rotation and scale as one transform. |
| [Get Actor Up Vector](get-actor-up-vector.md) | Returns the direction above an actor, as a unit vector along its up axis. |
| [Get Actor World Location](get-actor-world-location.md) | Returns where an actor is in the world, through every parent it is attached to. |
| [Get Actor World Rotation](get-actor-world-rotation.md) | Returns which way an actor faces in the world, through every parent it is attached to, as a rotator in degrees. |
| [Get Actor World Scale](get-actor-world-scale.md) | Returns an actor's size in the world on each axis, through every parent it is attached to. |
| [Get Component Forward Vector](get-component-forward-vector.md) | Returns the component's forward direction in the world, of length 1. |
| [Get Component Relative Location](get-component-relative-location.md) | Returns the component's location relative to the component it is attached to, or to its actor. |
| [Get Component Relative Rotation](get-component-relative-rotation.md) | Returns the component's rotation relative to the component it is attached to, or to its actor. |
| [Get Component Relative Scale](get-component-relative-scale.md) | Returns the component's scale relative to the component it is attached to, or to its actor. |
| [Get Component Relative Transform](get-component-relative-transform.md) | Returns the component's transform relative to the component it is attached to, or to its actor. |
| [Get Component Right Vector](get-component-right-vector.md) | Returns the component's right direction in the world, of length 1. |
| [Get Component Up Vector](get-component-up-vector.md) | Returns the component's up direction in the world, of length 1. |
| [Get Component World Location](get-component-world-location.md) | Returns the component's location in the world. |
| [Get Component World Rotation](get-component-world-rotation.md) | Returns the component's rotation in the world. |
| [Get Component World Scale](get-component-world-scale.md) | Returns the component's scale in the world. |
| [Get Component World Transform](get-component-world-transform.md) | Returns the component's transform in the world. |
| [Make Transform](make-transform.md) | Builds a transform from a location, a rotation and an optional scale. |
| [Set Actor Location](set-actor-location.md) | Moves an actor to a new location. |
| [Set Actor Rotation](set-actor-rotation.md) | Sets an actor's rotation from pitch, yaw and roll angles in degrees. |
| [Set Actor Scale](set-actor-scale.md) | Sets the scale of an actor on each axis. |
| [Set Actor Transform](set-actor-transform.md) | Sets an actor's location, rotation and scale from one transform. |
| [Set Actor World Location](set-actor-world-location.md) | Moves an actor to a location in the world, even when it is attached to a parent. |
| [Set Actor World Rotation](set-actor-world-rotation.md) | Turns an actor to face a rotation in the world, even when it is attached to a parent. |
| [Set Actor World Scale](set-actor-world-scale.md) | Sets an actor's size in the world on each axis, even when it is attached to a parent. |
| [Set Component Relative Location](set-component-relative-location.md) | Sets the component's location relative to the component it is attached to, or to its actor. |
| [Set Component Relative Rotation](set-component-relative-rotation.md) | Sets the component's rotation relative to the component it is attached to, or to its actor. |
| [Set Component Relative Scale](set-component-relative-scale.md) | Sets the component's scale relative to the component it is attached to, or to its actor. |
| [Set Component Relative Transform](set-component-relative-transform.md) | Sets the component's transform relative to the component it is attached to, or to its actor. |
| [Set Component World Location](set-component-world-location.md) | Sets the component's location in the world; it stays attached and keeps that place until its parent moves. |
| [Set Component World Rotation](set-component-world-rotation.md) | Sets the component's rotation in the world; it stays attached and keeps that place until its parent moves. |
| [Set Component World Scale](set-component-world-scale.md) | Sets the component's scale in the world; it stays attached and keeps that place until its parent moves. |
| [Set Component World Transform](set-component-world-transform.md) | Sets the component's transform in the world; it stays attached and keeps that place until its parent moves. |
| [Teleport](teleport.md) | Moves and turns the actor at once, without sweeping through what lies between. |

## Color

| Node | Description |
| --- | --- |
| [Break Color](break-color.md) | Splits a color into its red, green, blue and alpha values. |
| [Color to HSV](color-to-hsv.md) | Splits a color into hue, saturation and value. |
| [HSV to Color](hsv-to-color.md) | Builds a color from hue, saturation and value. |
| [Nearly Equal Color](nearly-equal-color.md) | Returns true when two colors are equal within a small tolerance. |
| [Lerp Color](lerp-color.md) | Returns a color blended between two colors, using Alpha as the mix amount. |
| [Make Color](make-color.md) | Builds a color from red, green, blue and alpha values. |
| [Multiply Color](multiply-color.md) | Multiplies two colors channel by channel. |

## Color Palettes

| Node | Description |
| --- | --- |
| [Equal Palette Color](equal-palette-color.md) | Returns true when two Palette Colors pick the same color of the same palette. |
| [Get Palette Color](get-palette-color.md) | Returns the color a Palette Color picks from a project palette, and whether that color still exists. |
| [Get Palette Color by Name](get-palette-color-by-name.md) | Returns a project palette color by its palette's name and its own name. |
| [Get Palette Color Names](get-palette-color-names.md) | Returns the names of the colors in a project palette, in palette order. |
| [Get Palette Names](get-palette-names.md) | Returns the names of the project's color palettes, in Project Settings order. |
| [Make Palette Color](make-palette-color.md) | Returns the Palette Color that names a palette and one of its colors. |
| [Not Equal Palette Color](not-equal-palette-color.md) | Returns true when two Palette Colors pick different colors. |

## String

| Node | Description |
| --- | --- |
| [Concat](concat.md) | Joins two strings end to end, with A first and B second. |
| [Has Substring](has-substring.md) | Returns true when a string includes the search text anywhere. |
| [Ends With](ends-with.md) | Returns true when a string finishes with a given suffix. |
| [Equal String](equal-string.md) | Returns true when two strings are exactly the same. |
| [Find Substring](find-substring.md) | Returns where a piece of text first appears in a string. |
| [Format Float](format-float.md) | Turns a number into text with a fixed number of decimals. |
| [Format String](format-string.md) | Builds text from a template, replacing each placeholder with a wired value. |
| [Join](join.md) | Combines an array of strings into one string with a separator between items. |
| [Get String Length](get-string-length.md) | Returns the number of characters in a string. |
| [Pad Left](pad-left.md) | Adds characters before a string until it reaches a length. |
| [Pad Right](pad-right.md) | Adds characters after a string until it reaches a length. |
| [Parse Float](parse-float.md) | Converts text such as 3.5 into a Float and reports whether it worked. |
| [Parse Int](parse-int.md) | Converts text such as 42 into an Int and reports whether it worked. |
| [Replace](replace.md) | Replaces every occurrence of the search text in a string with new text. |
| [Reverse String](reverse-string.md) | Returns a string with its characters in reverse order. |
| [Split](split.md) | Splits a string into an array of pieces at each separator. |
| [Starts With](starts-with.md) | Returns true when a string begins with a given prefix. |
| [Is String Empty](is-string-empty.md) | Returns true when a string has no characters. |
| [Substring](substring.md) | Returns part of a string, from a start position up to an end position. |
| [To Lower](to-lower.md) | Converts every letter in a string to lower case. |
| [To Upper](to-upper.md) | Converts every letter in a string to upper case. |
| [Trim](trim.md) | Removes spaces and other whitespace from both ends of a string. |

## Array

| Node | Description |
| --- | --- |
| [Add Unique Array Item](add-unique-array-item.md) | Adds an item to the end of the array variable connected to **Target Array**, unless the array already holds it. |
| [Append Array](append-array.md) | Adds the items of a second array to the end of the array variable connected to **Target Array**. |
| [Append Array Item](append-array-item.md) | Adds an item to the end of the array variable connected to **Target Array**. |
| [Clear Array](clear-array.md) | Removes every item from the array variable connected to **Target Array**. |
| [Has Array Item](has-array-item.md) | Returns true when an array holds an item equal to the given item. |
| [Get First Array Item](get-first-array-item.md) | Returns the first item of an array. |
| [Get Array Item](get-array-item.md) | Returns the item at an index, and whether that index exists. |
| [Insert Array Item](insert-array-item.md) | Inserts an item at an index of the array variable connected to **Target Array**. |
| [Get Last Array Item](get-last-array-item.md) | Returns the last item of an array. |
| [Get Array Length](get-array-length.md) | Returns how many items an array holds. |
| [Reverse Array](reverse-array.md) | Puts the items of the array variable connected to **Target Array** in reverse order. |
| [Slice Array](slice-array.md) | Returns a new array holding the items from a start index up to an end index. |
| [Find Array Item](find-array-item.md) | Returns the index of the first item equal to the given item. |
| [Find Array Item by Field](find-array-item-by-field.md) | Returns the first Structure in an array whose field, picked on the node, equals a value. |
| [Is Array Empty](is-array-empty.md) | Returns true when an array has no items. |
| [Is Valid Array Index](is-valid-array-index.md) | Returns true when an index points at an item in an array. |
| [Get Last Array Index](get-last-array-index.md) | Returns the index of the last item in an array. |
| [Make Array](make-array.md) | Builds an array from its item inputs. |
| [Max of Float Array](max-of-float-array.md) | Returns the largest number in an array and its index. |
| [Max of Int Array](max-of-int-array.md) | Returns the largest integer in an array and its index. |
| [Min of Float Array](min-of-float-array.md) | Returns the smallest number in an array and its index. |
| [Min of Int Array](min-of-int-array.md) | Returns the smallest integer in an array and its index. |
| [Remove Array Item at](remove-array-item-at.md) | Removes the item at an index of the array variable connected to **Target Array**. |
| [Remove Array Item](remove-array-item.md) | Removes the first item equal to **Item** from the array variable connected to **Target Array**. |
| [Resize Array](resize-array.md) | Cuts or extends the array variable connected to **Target Array** to a number of items. |
| [Set Array Item](set-array-item.md) | Replaces the item at an index of the array variable connected to **Target Array**. |
| [Sort Array](sort-array.md) | Puts the items of the array variable connected to **Target Array** in ascending or descending order. |
| [Sort Array by Field](sort-array-by-field.md) | Puts the Structures in the array variable connected to **Target Array** in order of one field, picked on the node. |
| [Swap Array Items](swap-array-items.md) | Swaps two items of the array variable connected to **Target Array**. |

## Map

| Node | Description |
| --- | --- |
| [Break Map](break-map.md) | Splits a map into an array of keys and an array of values. |
| [Is Map Empty](is-map-empty.md) | Returns true when a map has no entries. |
| [Make Map](make-map.md) | Builds a map from key and value pairs. |
| [Clear Map](clear-map.md) | Removes every key and value from the map variable connected to **Target Map**. |
| [Get Map Value](get-map-value.md) | Returns the value stored for a key, and whether the key exists. |
| [Has Map Key](has-map-key.md) | Returns true when a map contains a key. |
| [Get Map Keys](get-map-keys.md) | Returns all keys of a map as an array. |
| [Remove Map Key](remove-map-key.md) | Removes a key and its value from the map variable connected to **Target Map**. |
| [Set Map Value](set-map-value.md) | Sets a key of the map variable connected to **Target Map** to a value, adding the key when it is missing. |
| [Get Map Size](get-map-size.md) | Returns how many key and value pairs a map holds. |
| [Get Map Values](get-map-values.md) | Returns all values of a map as an array. |

## Select

| Node | Description |
| --- | --- |
| [Select Asset](select-asset.md) | Returns one of two Asset values, chosen by a Bool condition. |
| [Select Bool](select-bool.md) | Returns one of two Bool values, chosen by a Bool condition. |
| [Select Class](select-class.md) | Returns one of two Object Class values, chosen by a Bool condition. |
| [Select Color](select-color.md) | Returns one of two Color values, chosen by a Bool condition. |
| [Select Float](select-float.md) | Returns one of two Float values, chosen by a Bool condition. |
| [Select Int](select-int.md) | Returns one of two Int values, chosen by a Bool condition. |
| [Select Object](select-object.md) | Returns one of two Object Reference values, chosen by a Bool condition. |
| [Select Quaternion](select-quaternion.md) | Returns one of two Quaternion values, chosen by a Bool condition. |
| [Select Rotator](select-rotator.md) | Returns one of two Rotator values, chosen by a Bool condition. |
| [Select String](select-string.md) | Returns one of two String values, chosen by a Bool condition. |
| [Select Tag](select-tag.md) | Returns one of two Tag values, chosen by a Bool condition. |
| [Select TagContainer](select-tagcontainer.md) | Returns one of two TagContainer values, chosen by a Bool condition. |
| [Select Transform](select-transform.md) | Returns one of two Transform values, chosen by a Bool condition. |
| [Select Vector2](select-vector2.md) | Returns one of two Vector2 values, chosen by a Bool condition. |
| [Select Vector3](select-vector3.md) | Returns one of two Vector3 values, chosen by a Bool condition. |
| [Select Vector4](select-vector4.md) | Returns one of two Vector4 values, chosen by a Bool condition. |

## Enum

| Node | Description |
| --- | --- |
| [To String (Enum)](to-string-enum.md) | Returns the name of an enum member as text. |
| [Equal Enum](equal-enum.md) | Returns true when two enum values are the same member. |
| [Make Enum](make-enum.md) | Returns a member of an enum that you choose on the node. |
| [Not Equal Enum](not-equal-enum.md) | Returns true when two enum values are different members. |
| [Select](select.md) | Returns the value wired to the option that matches an enum member. |
| [Switch on Enum](switch-on-enum.md) | Runs one execution path depending on which enum member a value holds. |
| [Enum to Int](enum-to-int.md) | Returns the value an enum member has in its Enum asset. |
| [Int to Enum](int-to-enum.md) | Returns the enum member that has a value, and whether one does. |
| [String to Enum](string-to-enum.md) | Returns the enum member with a name, and whether one has it. |
| [Get Enum Count](get-enum-count.md) | Returns how many members an enum has. |
| [For Each Enum](for-each-enum.md) | Runs Loop Body once for every member of an enum, in list order. |

## Struct

| Node | Description |
| --- | --- |
| [Break Structure](break-structure.md) | Splits a structure value into its individual fields. |
| [Make Structure](make-structure.md) | Builds a structure value from its fields. |
| [Set Structure Members](set-structure-members.md) | Returns a copy of a structure value with the fields you give replaced. |

## Range

| Node | Description |
| --- | --- |
| [Clamp Int to Range](clamp-int-to-range.md) | Returns **Value** limited to **Min** and **Max**. |
| [Clamp Vector3 to Range](clamp-vector3-to-range.md) | Returns **Value** limited to **Min** and **Max**, axis by axis. |
| [Is Float in Range](is-float-in-range.md) | Returns true when **Value** lies between **Min** and **Max**. |
| [Is Int in Range](is-int-in-range.md) | Returns true when **Value** lies between **Min** and **Max**. |
| [Lerp Float Range](lerp-float-range.md) | Returns the value at **Alpha** between **Min** and **Max**. |
| [Map Float Range](map-float-range.md) | Maps **Value** from **In Min** – **In Max** to **Out Min** – **Out Max**. |

## Random

| Node | Description |
| --- | --- |
| [Get Global Randomization Seed](get-global-randomization-seed.md) | Returns the global seed and how many values have been drawn from it. |
| [Get Step Count](get-step-count.md) | Returns how many values have been drawn from **Seed**. |
| [Random Array Item](random-array-item.md) | Returns a random item of the Array and its index. |
| [Random Bool](random-bool.md) | Returns true or false with equal chance. |
| [Random Bool With Weight](random-bool-with-weight.md) | Returns true with the chance **Weight**. |
| [Random Float](random-float.md) | Returns a random number from 0 up to, but not including, 1. |
| [Random Float in Range](random-float-in-range.md) | Returns a random number from **Min** up to, but not including, **Max**. |
| [Random Int in Range](random-int-in-range.md) | Returns a random whole number from **Min** to **Max**. |
| [Random Rotator in Range](random-rotator-in-range.md) | Returns a random rotator between **Min** and **Max**, with each axis drawn on its own. |
| [Random Unit Vector](random-unit-vector.md) | Returns a random direction of length 1. |
| [Random Vector2 in Range](random-vector2-in-range.md) | Returns a random Vector2 between **Min** and **Max**, with each axis drawn on its own. |
| [Random Vector3 in Range](random-vector3-in-range.md) | Returns a random vector between **Min** and **Max**, with each axis drawn on its own. |
| [Seeded Random Array Item](seeded-random-array-item.md) | Returns a random item of the Array and its index, drawn from **Seed**. |
| [Seeded Random Bool](seeded-random-bool.md) | Returns true or false with equal chance, drawn from **Seed**. |
| [Seeded Random Bool With Weight](seeded-random-bool-with-weight.md) | Returns true with the chance **Weight**, drawn from **Seed**. |
| [Seeded Random Float](seeded-random-float.md) | Returns a random number from 0 up to, but not including, 1, drawn from **Seed**. |
| [Seeded Random Float in Range](seeded-random-float-in-range.md) | Returns a random number from **Min** up to, but not including, **Max**, drawn from **Seed**. |
| [Seeded Random Int in Range](seeded-random-int-in-range.md) | Returns a random whole number from **Min** to **Max**, drawn from **Seed**. |
| [Seeded Random Rotator in Range](seeded-random-rotator-in-range.md) | Returns a random rotator between **Min** and **Max**, drawn from **Seed**. |
| [Seeded Random Unit Vector](seeded-random-unit-vector.md) | Returns a random direction of length 1, drawn from **Seed**. |
| [Seeded Random Vector2 in Range](seeded-random-vector2-in-range.md) | Returns a random Vector2 between **Min** and **Max**, drawn from **Seed**. |
| [Seeded Random Vector3 in Range](seeded-random-vector3-in-range.md) | Returns a random vector between **Min** and **Max**, drawn from **Seed**. |
| [Seeded Shuffle Array](seeded-shuffle-array.md) | Puts the items of the array variable connected to **Target Array** in a random order drawn from **Seed**. |
| [Set Global Randomization Seed](set-global-randomization-seed.md) | Makes the normal Random nodes continue from **Seed**. |
| [Shuffle Array](shuffle-array.md) | Puts the items of the array variable connected to **Target Array** in a random order. |

## Curve

| Node | Description |
| --- | --- |
| [Evaluate Color Curve](evaluate-color-curve.md) | Returns the Color Curve's value at **Time**. |
| [Evaluate Float Curve](evaluate-float-curve.md) | Returns the Float Curve's value at **Time**. |
| [Evaluate Vector Curve](evaluate-vector-curve.md) | Returns the Vector Curve's value at **Time**. |
| [Get Color Curve Time Range](get-color-curve-time-range.md) | Returns the times of the Color Curve's first and last keys. |
| [Get Float Curve Time Range](get-float-curve-time-range.md) | Returns the times of the Float Curve's first and last keys. |
| [Get Float Curve Value Range](get-float-curve-value-range.md) | Returns the lowest and highest key values of a Float Curve. |
| [Get Vector Curve Time Range](get-vector-curve-time-range.md) | Returns the times of the Vector Curve's first and last keys. |

## Global Parameters

| Node | Description |
| --- | --- |
| [Get Global Color Parameter](get-global-color-parameter.md) | Returns a Color parameter of a Global Parameter Collection. |
| [Get Global Float Parameter](get-global-float-parameter.md) | Returns a Float parameter of a Global Parameter Collection. |
| [Get Global Vector2 Parameter](get-global-vector2-parameter.md) | Returns a Vector2 parameter of a Global Parameter Collection. |
| [Get Global Vector3 Parameter](get-global-vector3-parameter.md) | Returns a Vector3 parameter of a Global Parameter Collection. |
| [Get Global Vector4 Parameter](get-global-vector4-parameter.md) | Returns a Vector4 parameter of a Global Parameter Collection. |
| [Set Global Color Parameter](set-global-color-parameter.md) | Sets a Color parameter of a Global Parameter Collection for the rest of Play. |
| [Set Global Float Parameter](set-global-float-parameter.md) | Sets a Float parameter of a Global Parameter Collection for the rest of Play. |
| [Set Global Vector2 Parameter](set-global-vector2-parameter.md) | Sets a Vector2 parameter of a Global Parameter Collection for the rest of Play. |
| [Set Global Vector3 Parameter](set-global-vector3-parameter.md) | Sets a Vector3 parameter of a Global Parameter Collection for the rest of Play. |
| [Set Global Vector4 Parameter](set-global-vector4-parameter.md) | Sets a Vector4 parameter of a Global Parameter Collection for the rest of Play. |

## Curve Object

| Node | Description |
| --- | --- |
| [Get Color Curve](get-color-curve.md) | Returns a copy of the asset's curve as a **Color Curve** value. |
| [Get Color Curve Object](get-color-curve-object.md) | Returns the read-only object for a Color Curve asset. |
| [Get Float Curve](get-float-curve.md) | Returns a copy of the asset's curve as a **Float Curve** value. |
| [Get Float Curve Object](get-float-curve-object.md) | Returns the read-only object for a Float Curve asset. |
| [Get Key Count (Color Curve)](get-key-count-color-curve.md) | Returns how many keys the Color Curve has. |
| [Get Key Count (Float Curve)](get-key-count-float-curve.md) | Returns how many keys the Float Curve has. |
| [Get Key Count (Vector Curve)](get-key-count-vector-curve.md) | Returns how many keys the Vector Curve has. |
| [Get Time Range (Color Curve)](get-time-range-color-curve.md) | Returns the times of the Color Curve's first and last keys. |
| [Get Time Range (Float Curve)](get-time-range-float-curve.md) | Returns the times of the Float Curve's first and last keys. |
| [Get Time Range (Vector Curve)](get-time-range-vector-curve.md) | Returns the times of the Vector Curve's first and last keys. |
| [Get Value at Time (Color Curve)](get-value-at-time-color-curve.md) | Returns the Color Curve's value at **Time**. |
| [Get Value at Time (Float Curve)](get-value-at-time-float-curve.md) | Returns the Float Curve's value at **Time**. |
| [Get Value at Time (Vector Curve)](get-value-at-time-vector-curve.md) | Returns the Vector Curve's value at **Time**. |
| [Get Value Range (Float Curve)](get-value-range-float-curve.md) | Returns the lowest and highest key values of the Float Curve. |
| [Get Vector Curve](get-vector-curve.md) | Returns a copy of the asset's curve as a **Vector Curve** value. |
| [Get Vector Curve Object](get-vector-curve-object.md) | Returns the read-only object for a Vector Curve asset. |

## Tags

| Node | Description |
| --- | --- |
| [Actor Has Tag](actor-has-tag.md) | True when one of the actor's Tags is Tag or, unless Exact Match is on, a child of it. |
| [Add Actor Tag](add-actor-tag.md) | Gives the actor Tag for the rest of its life, unless removed. |
| [Add Tag](add-tag.md) | Adds a Tag to the TagContainer variable connected to **Target Tags**. |
| [Assign Tag](assign-tag.md) | Assigns a Tag to a variable and returns the assigned Tag. |
| [Assign TagContainer](assign-tagcontainer.md) | Assigns a TagContainer to a variable and returns the assigned TagContainer. |
| [Clear TagContainer](clear-tagcontainer.md) | Removes every Tag from the TagContainer variable connected to **Target Tags**. |
| [Difference Tags](difference-tags.md) | Returns a TagContainer with the Tags from the first that are not in the second. |
| [Equal Tag](equal-tag.md) | Returns true when two Tags are the same Tag. |
| [Equal TagContainer](equal-tagcontainer.md) | Returns true when two TagContainers hold exactly the same Tags. |
| [Get Actor Tags](get-actor-tags.md) | Returns the actor's Tags: its Class's Tags, the placed actor's own, or what scripts set since. |
| [Get All Actors With Tag](get-all-actors-with-tag.md) | Returns every actor with Tag or, unless Exact Match is on, a child of it, in spawn order. |
| [Get Tags](get-tags.md) | Returns the Tags held in a TagContainer as an array. |
| [Has All Tags](has-all-tags.md) | Returns true when a TagContainer matches every Tag in a second TagContainer. |
| [Has Any Tags](has-any-tags.md) | Returns true when a TagContainer matches at least one Tag in a second TagContainer. |
| [Has Tag](has-tag.md) | Returns true when a TagContainer holds a Tag, or a child of that Tag. |
| [Intersect Tags](intersect-tags.md) | Returns a TagContainer with only the Tags found in both TagContainers. |
| [Is TagContainer Empty](is-tagcontainer-empty.md) | Returns true when a TagContainer holds no Tags. |
| [Is Valid Tag](is-valid-tag.md) | Returns true when a Tag exists in the project's Tags. |
| [Make Tag](make-tag.md) | Returns a Tag chosen from the project's Tags. |
| [Make TagContainer](make-tagcontainer.md) | Returns a TagContainer holding the Tags you select. |
| [Make TagContainer From Array](make-tagcontainer-from-array.md) | Returns a TagContainer built from an array of Tags. |
| [Matches Tag](matches-tag.md) | Returns true when a Tag is the same as, or a child of, a query Tag. |
| [Not Equal Tag](not-equal-tag.md) | Returns true when two Tags are different Tags. |
| [Remove Actor Tag](remove-actor-tag.md) | Takes Tag off the actor; its child Tags stay. |
| [Remove Tag](remove-tag.md) | Removes a Tag from the TagContainer variable connected to **Target Tags**. |
| [Select by Tag](select-by-tag.md) | Returns the value that belongs to the case matching a Tag. |
| [Switch on Tag](switch-on-tag.md) | Runs the output for the case that matches a Tag. |
| [Get Tag Count](get-tag-count.md) | Returns how many Tags a TagContainer holds. |
| [To String (Tag)](to-string-tag.md) | Returns the full dotted path of a Tag as text. |
| [Union Tags](union-tags.md) | Returns a TagContainer with every Tag from either of two TagContainers. |

## Data

| Node | Description |
| --- | --- |
| [Read Unknown Data Entry (Async)](read-unknown-data-entry-async.md) | Loads a Data Tree and the Data Definition picked on the node in the background, then reads one entry from it. |
| [Get Data Children](get-data-children.md) | Returns the paths of an entry's immediate children, in sibling order. |
| [Get Data Descendants](get-data-descendants.md) | Returns the paths of every entry below an entry, with parents listed before their children. |
| [Get Data Parent](get-data-parent.md) | Returns the path of an entry's parent. |
| [Read Data Entry](read-data-entry.md) | Reads an entry's values from a Data Tree that is already loaded and returns a copy. |
| [Read Unknown Data Entry](read-unknown-data-entry.md) | Reads an entry's values from a loaded Data Tree as the Data Definition picked on the node, and returns a copy. |

## Actor

| Node | Description |
| --- | --- |
| [Attach Actor](attach-actor.md) | Makes an actor a child of another actor so it follows its parent. |
| [Attach to Bone](attach-to-bone.md) | Attaches an actor to a named bone of another actor's model so it follows that bone. |
| [Destroy Actor](destroy-actor.md) | Removes an actor, and all of its components, from the game. |
| [Detach Actor](detach-actor.md) | Removes an actor's parent so it no longer follows another actor. |
| [Find Nearest Actor](find-nearest-actor.md) | Returns the actor of a list that is nearest a location, and its distance. |
| [Finish Deferred Spawn Actor](finish-deferred-spawn-actor.md) | Puts an actor created by **Spawn Actor Deferred** into the game, running its **Event Begin Play**. |
| [Get Actor Name](get-actor-name.md) | Returns the name of an actor as text. |
| [Get Actor of Class](get-actor-of-class.md) | Returns one actor of a Class, or an empty reference when none exists. |
| [Get All Actors of Class](get-all-actors-of-class.md) | Returns every actor in the game that is an instance of a Class. |
| [Get Direction to Actor](get-direction-to-actor.md) | Returns the one-unit direction from one actor's world location toward another's. |
| [Get Distance to](get-distance-to.md) | Returns the distance between the two actors' world locations, or 0 when either is missing. |
| [Get Owner](get-owner.md) | Returns the actor that owns another actor. |
| [Get Parent](get-parent.md) | Returns the actor that another actor is attached to. |
| [Get Self](get-self.md) | Returns a reference to the object that is running this graph. |
| [Is Actor Hidden in Game](is-actor-hidden-in-game.md) | True while the actor is hidden. |
| [Is Valid](is-valid.md) | Returns true when an object reference points to an object, and false when it is empty. |
| [Set Actor Hidden in Game](set-actor-hidden-in-game.md) | Hides or shows the actor and all its components. |
| [Set Owner](set-owner.md) | Records an actor as the owner of another actor, without attaching or moving it. |
| [Spawn Actor](spawn-actor.md) | Creates a new actor from a Class, runs its **Event Begin Play** and returns a reference to it. |
| [Spawn Actor Deferred](spawn-actor-deferred.md) | Creates a new actor from a Class without starting it, so you can set it up before its **Event Begin Play** runs. |

## Object

| Node | Description |
| --- | --- |
| [Class Is Child of](class-is-child-of.md) | True when Test Class is Parent Class or one of its child Classes. |
| [Collect Garbage](collect-garbage.md) | Collects the objects made by **Create Object** that nothing refers to any more, at the end of the current tick. |
| [Create Object](create-object.md) | Creates an object of a Class whose parent is Object, runs its **Event On Init**, and returns it. |
| [Equal Object](equal-object.md) | Returns true when two references point to the same object. |
| [Get Class](get-class.md) | Returns the object's Class, or None for a missing object. |
| [Get Display Name](get-display-name.md) | Returns an actor's or component's name, or the Class of any other object. |
| [Not Equal Object](not-equal-object.md) | Returns true when two references point to different objects. |

## Component

| Node | Description |
| --- | --- |
| [Add Component](add-component.md) | Adds a new component of a chosen type to an actor and returns it. |
| [Get All Components of Type](get-all-components-of-type.md) | Returns every component of a type across all actors in the game. |
| [Get Component](get-component.md) | Returns the component of a given type on one actor. |
| [Get Component Ref](get-component-ref.md) | Returns a component of an actor as a typed reference. |
| [Get First Component of Type](get-first-component-of-type.md) | Returns the first component of a type found on any actor in the game. |
| [Has Component](has-component.md) | Returns true when an actor has a component of a given type. |
| [Is Visible](is-visible.md) | True while the component draws, unless Set Visibility turned it off. |
| [Remove Component](remove-component.md) | Destroys a component and takes it off its actor. |
| [Set Visibility](set-visibility.md) | Shows or hides what the component draws. |

## Camera

| Node | Description |
| --- | --- |
| [Deproject Screen to World](deproject-screen-to-world.md) | Returns the ray from the camera through a point on the game view. |
| [Get Field of View](get-field-of-view.md) | Returns a camera's field of view in degrees. |
| [Get Orthographic Size](get-orthographic-size.md) | Returns half the height of an orthographic camera's view, in world units. |
| [Get Scene Camera Manager](get-scene-camera-manager.md) | Returns the Scene Camera Manager, which reports what the Scene's view looks through. |
| [Is Camera Shake Paused](is-camera-shake-paused.md) | Returns whether a camera shake is paused. |
| [Is Camera Shake Playing](is-camera-shake-playing.md) | Returns whether a camera shake is still playing. |
| [Pause Camera Shake](pause-camera-shake.md) | Holds a camera shake where it is. |
| [Play Camera Shake](play-camera-shake.md) | Shakes the player's view with a Camera Shake asset. |
| [Play Camera Shake on Scene Layer](play-camera-shake-on-scene-layer.md) | Shakes a Scene Layer's own view with a Camera Shake asset. |
| [Play World Camera Shake](play-world-camera-shake.md) | Shakes the view more the closer it is to a point, as an explosion would. |
| [Possess Camera](possess-camera.md) | Makes the camera on an actor the view the player sees. |
| [Possess Camera With Blend](possess-camera-with-blend.md) | Makes the camera on an actor the view the player sees, moving the view there smoothly. |
| [Project World to Screen](project-world-to-screen.md) | Returns where a point in the world shows on the game view. |
| [Resume Camera Shake](resume-camera-shake.md) | Lets a paused camera shake play on. |
| [Set Camera Shake Scale](set-camera-shake-scale.md) | Changes how strongly a playing camera shake moves the view. |
| [Set Field of View](set-field-of-view.md) | Sets a camera's field of view in degrees. |
| [Set Orthographic Size](set-orthographic-size.md) | Sets half the height of an orthographic camera's view, in world units. |
| [Stop All Camera Shakes](stop-all-camera-shakes.md) | Stops every playing camera shake. |
| [Stop Camera Shake](stop-camera-shake.md) | Stops a playing camera shake. |

## Light

| Node | Description |
| --- | --- |
| [Get Light Color](get-light-color.md) | Returns the color of a light. |
| [Get Light Intensity](get-light-intensity.md) | Returns how bright a light is. |
| [Is Light Enabled](is-light-enabled.md) | Returns whether a light is on. |
| [Set Light Color](set-light-color.md) | Sets the color of a light. |
| [Set Light Enabled](set-light-enabled.md) | Turns a light on or off. |
| [Set Light Intensity](set-light-intensity.md) | Sets how bright a light is. |

## Physics

| Node | Description |
| --- | --- |
| [Add Force](add-force.md) | Pushes an actor's Rigid Body for one frame. |
| [Add Impulse](add-impulse.md) | Applies an instant push to an actor's dynamic Rigid Body. |
| [Add Torque](add-torque.md) | Twists an actor's Rigid Body for one frame. |
| [Box Overlap Actors](box-overlap-actors.md) | Returns the actors whose colliders overlap a box at a given point. |
| [Box Trace](box-trace.md) | Sweeps a box from a start point to an end point and reports the first hit. |
| [Capsule Overlap Actors](capsule-overlap-actors.md) | Returns the actors whose colliders overlap a capsule at a given point. |
| [Capsule Trace](capsule-trace.md) | Sweeps a capsule from a start point to an end point and reports the first hit. |
| [Get Actor Enable Collision](get-actor-enable-collision.md) | Returns whether an actor's collision is on. |
| [Get Physics Angular Velocity in Degrees](get-physics-angular-velocity-in-degrees.md) | Returns how fast an actor's Rigid Body is spinning. |
| [Get Physics Linear Velocity](get-physics-linear-velocity.md) | Returns how fast an actor's Rigid Body is moving. |
| [Line Trace](line-trace.md) | Casts a ray from a start point to an end point and reports the first thing it hits. |
| [Move Character](move-character.md) | Moves an actor by a distance, sliding along solid colliders instead of passing through them. |
| [Multi Line Trace](multi-line-trace.md) | Casts a ray from a start point to an end point and reports every actor it passes through. |
| [Multi Sphere Trace](multi-sphere-trace.md) | Sweeps a sphere from a start point to an end point and reports every actor it touches. |
| [Sample Water Surface](sample-water-surface.md) | Samples the rendered water surface at a world position, including wave motion. |
| [Set Actor Enable Collision](set-actor-enable-collision.md) | Turns all of an actor's collision off, or back on. |
| [Get Motion Type](get-motion-type.md) | Returns how an actor's Rigid Body moves: Dynamic, Kinematic or Static. |
| [Set Collider Box Shape](set-collider-box-shape.md) | Makes a Collider component a box of the size you give. |
| [Set Collider Capsule Shape](set-collider-capsule-shape.md) | Makes a Collider component an upright capsule of the radius and height you give. |
| [Set Collider Sphere Shape](set-collider-sphere-shape.md) | Makes a Collider component a sphere of the radius you give. |
| [Set Motion Type](set-motion-type.md) | Changes how an actor's Rigid Body moves, such as turning physics simulation on or off. |
| [Get Lock Position](get-lock-position.md) | Returns which world axes an actor's Rigid Body cannot move along. |
| [Set Lock Position](set-lock-position.md) | Locks or frees an actor's Rigid Body along the world X, Y and Z axes, so it cannot move along a locked axis. |
| [Get Lock Rotation](get-lock-rotation.md) | Returns which world axes an actor's Rigid Body cannot turn about. |
| [Set Lock Rotation](set-lock-rotation.md) | Locks or frees an actor's Rigid Body's rotation about the world X, Y and Z axes, so it cannot turn about a locked axis. |
| [Set Physics Angular Velocity in Degrees](set-physics-angular-velocity-in-degrees.md) | Sets how fast an actor's Rigid Body spins. |
| [Set Physics Linear Velocity](set-physics-linear-velocity.md) | Sets how fast an actor's Rigid Body moves. |
| [Sphere Overlap Actors](sphere-overlap-actors.md) | Returns the actors whose colliders overlap a sphere at a given point. |
| [Sphere Shape Sweep](sphere-shape-sweep.md) | Sweeps a sphere from a start point to an end point and reports the first hit. |

## Input

| Node | Description |
| --- | --- |
| [Add Input Action Binding](add-input-action-binding.md) | Adds a key binding to an Input Action while the game runs. |
| [Add Input Axis Binding](add-input-axis-binding.md) | Adds a key binding to an Input Axis while the game runs. |
| [Calibrate Tilt](calibrate-tilt.md) | Makes the device's current pose the zero point for tilt. |
| [Event Input Action](event-input-action.md) | Runs when a chosen Input Action starts, stays held or is released. |
| [Event Input Axis](event-input-axis.md) | Runs when a chosen Input Axis moves away from zero, stays active or returns to zero. |
| [Export Input Bindings](export-input-bindings.md) | Returns the player's binding changes as text that can be saved. |
| [Find Touch](find-touch.md) | Returns the touch with a given finger number this tick. |
| [Get 2D Joystick Movement Vector](get-2d-joystick-movement-vector.md) | Returns where a placed 2D Joystick's stick is pushed, read straight from its actor. |
| [Get Cursor Position](get-cursor-position.md) | Returns the pointer position over the game view. |
| [Get Device Motion](get-device-motion.md) | Returns how the phone or tablet is tilted, moving and turning. |
| [Get Input Bindings](get-input-bindings.md) | Returns the current bindings of an Input Action or Input Axis. |
| [Get Input Axis Value](get-input-axis-value.md) | Returns an Input Axis's value this tick. |
| [Get Input Mode](get-input-mode.md) | Returns whether the game, its Scene Layers or both receive input. |
| [Get Touch](get-touch.md) | Returns one of this tick's touches by its place in the list. |
| [Get Touch Count](get-touch-count.md) | Returns how many touches the game view has this tick. |
| [Hide Cursor](hide-cursor.md) | Hides the mouse pointer over the game view, and on touch the ring at the last touch point. |
| [Import Input Bindings](import-input-bindings.md) | Applies binding changes exported earlier, replacing the current changes. |
| [Is Input Action Held](is-input-action-held.md) | Returns whether an Input Action is held this tick. |
| [Event On Any Key Pressed](event-on-any-key-pressed.md) | Runs for each key, mouse button or gamepad control that is newly pressed. |
| [Event On Gamepad Connected](event-on-gamepad-connected.md) | Runs when a gamepad connects, with its index. |
| [Event On Gamepad Disconnected](event-on-gamepad-disconnected.md) | Runs when a gamepad disconnects, with its index. |
| [Event On Touch Began](event-on-touch-began.md) | Runs when a finger, a pen or the left mouse button touches the game view. |
| [Event On Touch Ended](event-on-touch-ended.md) | Runs when a touch lifts from the game view or is cancelled. |
| [Event On Touch Moved](event-on-touch-moved.md) | Runs when a touch moves across the game view. |
| [Is Mouse Locked](is-mouse-locked.md) | Returns whether the mouse is locked to the game view now. |
| [Project Cursor to Scene](project-cursor-to-scene.md) | Casts a ray from the active camera through the cursor and returns what it hits. |
| [Project Touch to Scene](project-touch-to-scene.md) | Casts a ray from the active camera through a touch and returns what it hits. |
| [Remove Input Action Binding](remove-input-action-binding.md) | Removes every binding of a key from an Input Action. |
| [Remove Input Axis Binding](remove-input-axis-binding.md) | Removes every binding of a key from an Input Axis. |
| [Reset All Input Bindings](reset-all-input-bindings.md) | Removes all player binding changes and restores every authored binding. |
| [Reset Input Bindings](reset-input-bindings.md) | Restores one Input Action or Input Axis to its authored bindings. |
| [Set Gamepad Rumble](set-gamepad-rumble.md) | Vibrates a gamepad for a set time. |
| [Set Input Action Binding](set-input-action-binding.md) | Changes the key of an existing Input Action binding. |
| [Set Input Axis Binding](set-input-axis-binding.md) | Changes the key of an existing Input Axis binding. |
| [Set Input Mode](set-input-mode.md) | Chooses whether the game, its Scene Layers or both receive pointer, key, touch and gamepad input. |
| [Set Mouse Lock](set-mouse-lock.md) | Locks the mouse to the game view while the cursor is hidden, or keeps it free. |
| [Show Cursor](show-cursor.md) | Shows the mouse pointer over the game view. On touch, it draws a ring at the last touch point instead. |
| [Vibrate Device](vibrate-device.md) | Vibrates the phone or tablet for a set time. |

## Audio

| Node | Description |
| --- | --- |
| [Fade In Sound](fade-in-sound.md) | Raises a sound from silent to a volume over time. |
| [Fade Out Sound](fade-out-sound.md) | Lowers a sound to silent over time, then stops it. |
| [Get Channel Volume](get-channel-volume.md) | Returns the volume an Audio Channel plays at in the current session. |
| [Get Global Volume](get-global-volume.md) | Returns the master volume sounds play at in the current session. |
| [Get Sound Pitch](get-sound-pitch.md) | Returns the pitch multiplier of a playing sound. |
| [Get Sound Volume](get-sound-volume.md) | Returns the volume of a playing sound. |
| [Is Sound Paused](is-sound-paused.md) | Returns true while Pause Sound holds a playing sound. |
| [Is Sound Playing](is-sound-playing.md) | Returns whether a sound is still playing. |
| [Pause Sound](pause-sound.md) | Holds a playing sound where it is, until Resume Sound plays it on. |
| [Play Sound 2D](play-sound-2d.md) | Plays an Audio asset with no place in the world, at the same level wherever the listener is. |
| [Play Sound at Location](play-sound-at-location.md) | Plays an Audio asset at a fixed point in the world. |
| [Play Sound Attached](play-sound-attached.md) | Plays an Audio asset on a component, or one of its actor's bones, and keeps the sound there as it moves. |
| [Resume Sound](resume-sound.md) | Plays on a sound that Pause Sound holds, from where it stopped. |
| [Set Channel Volume](set-channel-volume.md) | Sets the volume of an Audio Channel until the game ends. |
| [Set Global Volume](set-global-volume.md) | Sets the master volume of the selected Audio Mixer until the game ends. |
| [Set Sound Pitch](set-sound-pitch.md) | Changes the pitch of a playing sound. |
| [Set Sound Volume](set-sound-volume.md) | Changes the volume of a playing sound. |
| [Stop Sound](stop-sound.md) | Stops a playing sound at once. |

## Particles

| Node | Description |
| --- | --- |
| [Spawn Particles at Location](spawn-particles-at-location.md) | Plays a Particle System once at a place in the world, without an actor class of its own. |
| [Spawn Particles Attached](spawn-particles-attached.md) | Plays a Particle System attached to an actor, or one of its bones, without an actor class of its own. |

## Animation

| Node | Description |
| --- | --- |
| [Get Anim Graph Variable](get-anim-graph-variable.md) | Returns the value of a variable on an Animation Graph component. |
| [Get Animation Tick Mode](get-animation-tick-mode.md) | Returns when an Animation Graph runs: Always, When Visible or Never. |
| [Get Current State](get-current-state.md) | Returns the name and ID of the state an Animation Graph is in. |
| [Is Slot Active](is-slot-active.md) | Whether a slot is playing an Animation, blending out included. |
| [Jump to State](jump-to-state.md) | Switches an Animation Graph to a named state, skipping its transitions. |
| [Play Slot Animation](play-slot-animation.md) | Plays an Animation or Sprite Animation once on a slot of the graph, over what the slot shows. |
| [Set Anim Graph Variable](set-anim-graph-variable.md) | Sets a variable on an Animation Graph component. |
| [Set Animation Tick Mode](set-animation-tick-mode.md) | Changes when an Animation Graph runs, for example to stop animating characters nobody can see. |
| [Stop Slot Animation](stop-slot-animation.md) | Blends a slot's Animation out over Blend Out Time. |

## Behaviour Tree

| Node | Description |
| --- | --- |
| [Finish Execute](finish-execute.md) | Ends the running task and reports success or failure to the Behaviour Tree. |
| [Get Blackboard](get-blackboard.md) | Returns the value stored under a key in the tree's Blackboard. |
| [Event On Abort](event-on-abort.md) | Runs when the Behaviour Tree stops this task before it finishes. |
| [Event On Activate](event-on-activate.md) | Runs once when the Behaviour Tree starts this task. |
| [Event On Evaluate](event-on-evaluate.md) | Runs when the Behaviour Tree checks this decorator's condition. |
| [Event On Tick](event-on-tick.md) | Runs every update while a task is active, or as its node starts and at each interval for a service. |
| [Return Condition](return-condition.md) | Sets whether a decorator allows its branch to run. |
| [Set Blackboard](set-blackboard.md) | Stores a value under a key in the tree's Blackboard. |
| [Get Blackboard Value](get-blackboard-value.md) | Returns a key's value from a Behaviour Tree component's Blackboard, and whether the key exists. |
| [Set Blackboard Value](set-blackboard-value.md) | Stores a value under a key in a Behaviour Tree component's Blackboard. |

## Navigation

| Node | Description |
| --- | --- |
| [Add Obstacle](add-obstacle.md) | Blocks part of the navigation mesh with an unwalkable box or cylinder. |
| [Find Path to](find-path-to.md) | Finds a walkable route between two points on the navigation mesh. |
| [Get Closest Navigable Point](get-closest-navigable-point.md) | Finds the point on the navigation mesh nearest to a position. |
| [Get Random Point in Radius](get-random-point-in-radius.md) | Picks a random walkable point within a radius of a position. |
| [Is Navigation Being Built](is-navigation-being-built.md) | Returns whether the navigation mesh is being built while the game runs. |
| [Is Path Valid](is-path-valid.md) | Checks whether a walkable route exists between two points. |
| [Move to](move-to.md) | Sends an actor toward a destination along the navigation mesh. |
| [Remove Obstacle](remove-obstacle.md) | Removes an obstacle that Add Obstacle placed, making the area walkable again. |
| [Stop Movement](stop-movement.md) | Stops an actor that is walking along a navigation path. |

## Scene

| Node | Description |
| --- | --- |
| [Change Scene](change-scene.md) | Leaves the current Scene and loads another one. |
| [Get Scene Actor](get-scene-actor.md) | Returns an actor this Scene or Scene Layer places, in its Scene Script or Scene Layer Script. |
| [Get Scene Actor Component](get-scene-actor-component.md) | Returns a component of an actor this Scene or Scene Layer places, in its script. |
| [Clear Persistent State](clear-persistent-state.md) | Forgets what Persistent State keeps for a Scene Streaming Actor, so its Scene starts fresh the next time it loads. |
| [Get Scene Load Progress](get-scene-load-progress.md) | Returns how far a streamed Scene has loaded, from 0 to 1. |
| [Get Scene State](get-scene-state.md) | Returns whether a streamed Scene is unloaded, loading, loaded or unloading. |
| [Get Timeline Clip](get-scene-timeline-clip.md) | Returns a Timeline Clip of this Scene or Scene Layer, in its script, to play and control. |
| [Get Target Scene Name](get-target-scene-name.md) | Returns the name of the Scene that a Scene Streaming Actor loads. |
| [Is Scene Loaded](is-scene-loaded.md) | Returns true once all actors and render resources of a streamed Scene are ready. |
| [Load Scene (Async)](load-scene-async.md) | Starts loading a Scene Streaming Actor's Scene while the game keeps running. |
| [Load Scene (Blocking)](load-scene-blocking.md) | Loads a Scene Streaming Actor's Scene and waits until it is ready, pausing the game. |
| [Register Scene Post-Processing](register-scene-post-processing.md) | Adds a post-process Material after the current Scene's post-process passes and returns the new pass's Material Object. |
| [Unload Scene (Async)](unload-scene-async.md) | Starts unloading a Scene Streaming Actor's Scene while the game keeps running. |
| [Unload Scene (Blocking)](unload-scene-blocking.md) | Unloads a Scene Streaming Actor's Scene and waits until it is gone, pausing the game. |
| [Unregister Scene Post-Processing](unregister-scene-post-processing.md) | Removes the first of the current Scene's post-process passes that uses a Material. |

## Scene Layer

| Node | Description |
| --- | --- |
| [Canvas to Drawn Location](canvas-to-drawn-location.md) | Returns where the current screen draws a place on a Scene Layer's canvas, after an actor's anchors. |
| [Clear Scene Layer](clear-scene-layer.md) | Removes every Scene Layer and all of their actors. |
| [Create Scene Layer](create-scene-layer.md) | Creates a Scene Layer from an asset and waits until it is ready. |
| [Drawn to Canvas Location](drawn-to-canvas-location.md) | Returns the place on a Scene Layer's canvas that the current screen draws at a location, before an actor's anchors. |
| [Get Actor Z-Order](get-actor-z-order.md) | Returns an actor's draw order in a 2D view: higher draws in front. |
| [Get Canvas Position](get-canvas-position.md) | Returns where layout placed a Scene Layer actor for the current screen, after its anchors: the centre and size of its rectangle. |
| [Get Canvas Slot](get-canvas-slot.md) | Returns the anchors and Alignment of a Scene Layer actor that sits directly on its layer. |
| [Get Layout Container](get-layout-container.md) | Returns the padding a Scene Layer actor or 2D component keeps around its children, whether it sizes itself to them and how it clips them. |
| [Get Layout Slot](get-layout-slot.md) | Returns the slot that places a Scene Layer actor or 2D component in its parent. |
| [Get Owning Scene Layer](get-owning-scene-layer.md) | Returns the Scene Layer an actor belongs to. |
| [Get Render Transform](get-render-transform.md) | Returns the render transform of a Scene Layer actor or component. |
| [Get Scene Layer Z-Order](get-scene-layer-z-order.md) | Returns a Scene Layer's order among the layers on screen: higher draws on top. |
| [Get Size Limits](get-size-limits.md) | Returns the smallest and largest size a Scene Layer actor or 2D component may take. |
| [Register Scene Layer Post-Processing](register-scene-layer-post-processing.md) | Adds a post-process Material to the passes every Scene Layer shares and returns the new pass's Material Object. |
| [Remove Scene Layer](remove-scene-layer.md) | Removes a Scene Layer and all of its actors. |
| [Set Actor Z-Order](set-actor-z-order.md) | Sets an actor's draw order in a 2D view: higher draws in front. |
| [Set Canvas Alignment](set-canvas-alignment.md) | Sets which point of a Scene Layer actor its Position names, the point that stays put when its content resizes it. |
| [Set Canvas Anchors](set-canvas-anchors.md) | Sets which points of the layer a Scene Layer actor follows when the screen is a different shape from the canvas. |
| [Set Clipping](set-clipping.md) | Sets whether a Scene Layer container draws its children outside its rectangle. |
| [Get Element Visibility](get-element-visibility.md) | Returns the Visibility of a Scene Layer actor or 2D component. |
| [Set Element Visibility](set-element-visibility.md) | Sets the Visibility of a Scene Layer actor or 2D component: whether it draws, keeps its place in the layout and takes input. |
| [Set Container Padding](set-container-padding.md) | Sets the space a Scene Layer actor or 2D component keeps between its edges and its children. |
| [Set Render Transform](set-render-transform.md) | Sets every value of the render transform of a Scene Layer actor or component. |
| [Set Render Transform Pivot](set-render-transform-pivot.md) | Sets the render pivot of a Scene Layer actor or component, keeping its other render transform values. |
| [Set Render Transform Rotation](set-render-transform-rotation.md) | Sets the render rotation of a Scene Layer actor or component, keeping its other render transform values. |
| [Set Render Transform Scale](set-render-transform-scale.md) | Sets the render scale of a Scene Layer actor or component, keeping its other render transform values. |
| [Set Render Transform Shear](set-render-transform-shear.md) | Sets the render shear of a Scene Layer actor or component, keeping its other render transform values. |
| [Set Render Transform Translation](set-render-transform-translation.md) | Sets the render translation of a Scene Layer actor or component, keeping its other render transform values. |
| [Set Scene Layer Z-Order](set-scene-layer-z-order.md) | Moves a Scene Layer above or below the other layers on screen. |
| [Set Size Limits](set-size-limits.md) | Sets the smallest and largest size a Scene Layer actor or 2D component may take. |
| [Set Size to Content](set-size-to-content.md) | Turns Size to Content on or off for a Scene Layer panel, button, texture or material. |
| [Set Slot Alignment](set-slot-alignment.md) | Sets where a Scene Layer actor or 2D component sits in the cell its parent gives it. |
| [Set Slot Cell](set-slot-cell.md) | Sets the grid cell a Scene Layer actor or 2D component takes, and how many rows and columns it covers. |
| [Set Slot Fill Empty Space](set-slot-fill-empty-space.md) | Sets whether a Scene Layer actor or 2D component in a Wrap Box takes a share of the space left on its line. |
| [Set Slot Name](set-slot-name.md) | Sets which 2D Named Slot of its parent actor a Scene Layer actor goes into. |
| [Set Slot Padding](set-slot-padding.md) | Sets the space a Scene Layer actor or 2D component keeps around itself inside its cell. |
| [Set Slot Size](set-slot-size.md) | Sets whether a Scene Layer actor or 2D component in a stack takes its own size or a share of the space left. |
| [Unregister Scene Layer Post-Processing](unregister-scene-layer-post-processing.md) | Removes a post-process Material from the passes every Scene Layer shares. |

## Rich Text

| Node | Description |
| --- | --- |
| [Get Tag Value](get-tag-value.md) | Returns the value the tag a Letter Effect or a Rich Text Decorator is running for gives one of its keywords. |

## Render

| Node | Description |
| --- | --- |
| [Capture Render Target](capture-render-target.md) | Requests one capture from a Render Target Capture actor. |
| [Clear Tile](clear-tile.md) | Empties one cell of an actor's Tilemap while the game runs. |
| [Get Sprite Flip](get-sprite-flip.md) | Returns whether a Sprite component's image is mirrored left to right and top to bottom. |
| [Get Sprite Tint](get-sprite-tint.md) | Returns the Tint a Sprite component's image is multiplied by. |
| [Get Tile](get-tile.md) | Returns the tile on one cell of a Tilemap layer. |
| [Recapture Reflection Probes](recapture-reflection-probes.md) | Recaptures every Reflection Probe in the play world. |
| [Convert to Sprite](convert-to-sprite.md) | Turns a Texture into a Sprite value, so Set Sprite can show the whole image without a Sprite asset. |
| [Get Capture Actors](get-capture-actors.md) | Returns the list of actors that a capture is limited to. |
| [Get Capture Enabled](get-capture-enabled.md) | Returns whether a Render Target Capture actor is allowed to capture. |
| [Get Capture Every Frame](get-capture-every-frame.md) | Returns whether a Render Target Capture actor updates every frame. |
| [Get Capture Far Clip](get-capture-far-clip.md) | Returns the far clip distance of a capture actor's camera. |
| [Get Capture Field of View](get-capture-field-of-view.md) | Returns the field of view of a capture actor's camera, in degrees. |
| [Get Capture Near Clip](get-capture-near-clip.md) | Returns the near clip distance of a capture actor's camera. |
| [Get Capture Only Actors](get-capture-only-actors.md) | Returns whether a capture draws only the actors in its list. |
| [Get Capture Render Target](get-capture-render-target.md) | Returns the Render Target that a Render Target Capture actor draws into. |
| [Get Render Target Mode](get-render-target-mode.md) | Returns what a Render Target records: Scene Color, Depth Pass or World Normal. |
| [Get Texture Render Target](get-texture-render-target.md) | Returns the Render Target that a Render Target Texture displays. |
| [Set Capture Actors](set-capture-actors.md) | Sets the list of actors that a capture is limited to. |
| [Set Capture Enabled](set-capture-enabled.md) | Turns a Render Target Capture actor on or off. |
| [Set Capture Every Frame](set-capture-every-frame.md) | Sets whether a Render Target Capture actor updates every frame. |
| [Set Capture Far Clip](set-capture-far-clip.md) | Sets the far clip distance of a capture actor's camera. |
| [Set Capture Field of View](set-capture-field-of-view.md) | Sets the field of view of a capture actor's camera, in degrees. |
| [Set Capture Near Clip](set-capture-near-clip.md) | Sets the near clip distance of a capture actor's camera. |
| [Set Capture Only Actors](set-capture-only-actors.md) | Sets whether a capture draws only the actors in its list. |
| [Set Capture Render Target](set-capture-render-target.md) | Changes the Render Target that a Render Target Capture actor draws into. |
| [Set Sprite Flip](set-sprite-flip.md) | Mirrors a Sprite component's image left to right, top to bottom, or both. |
| [Set Sprite Tint](set-sprite-tint.md) | Sets the color a Sprite component's image is multiplied by, its Tint. |
| [Set Tile](set-tile.md) | Places one tile on a cell of an actor's Tilemap while the game runs. |
| [Spawn Decal](spawn-decal.md) | Projects a pooled runtime decal onto opaque world surfaces at a location and orientation. |
| [Tile to World](tile-to-world.md) | Returns the world location of a Tilemap cell's centre. |
| [World to Tile](world-to-tile.md) | Returns the Tilemap cell under a world location. |

## Scalability

| Node | Description |
| --- | --- |
| [Get Effective Scalability](get-effective-scalability.md) | Returns the quality settings you requested and the ones the renderer is using. |
| [Reset Scalability to Defaults](reset-scalability-to-defaults.md) | Clears all temporary quality and rendering changes made during this session. |
| [Set Anti-Aliasing Method](set-anti-aliasing-method.md) | Overrides the project's Anti-Aliasing Method for the current session. |
| [Set Anti-Aliasing Quality](set-anti-aliasing-quality.md) | Sets how much the project's anti-aliasing may cost: Low, Medium or High. |
| [Set CEL Outlines](set-cel-outlines.md) | Turns global CEL outlines on or off and sets their color and width. |
| [Set CEL Shading](set-cel-shading.md) | Changes CEL banding, specular highlights, light mixing and outlines. |
| [Set Environment Lighting](set-environment-lighting.md) | Changes image-based lighting: whether it is on, its intensity, rotation and CEL strength. |
| [Set Frame Cap](set-frame-cap.md) | Limits how many frames per second the game presents. |
| [Set Geometry Quality](set-geometry-quality.md) | Turns automatic Model level of detail on or off and scales when simpler levels take over. |
| [Set Lighting Quality](set-lighting-quality.md) | Chooses automatic or manual limits on how many local lights are drawn. |
| [Set Material Quality](set-material-quality.md) | Sets which input every Quality Switch node in a Material takes. |
| [Set Occlusion Culling](set-occlusion-culling.md) | Overrides the project's Occlusion Culling for the current session. |
| [Set Pixel Art](set-pixel-art.md) | Changes whether the world draws as Pixel Art, its pixel style, the picture's height and its outlines. |
| [Set Pixel Art Enabled](set-pixel-art-enabled.md) | Turns drawing the world as Pixel Art on or off for the current session. |
| [Set Pixel Art Style](set-pixel-art-style.md) | Chooses what Pixel Art's game pixels stay with while the camera moves: the screen or the world. |
| [Set Pixel Art Outlines](set-pixel-art-outlines.md) | Turns Pixel Art's outlines on or off and sets their color and width in game pixels. |
| [Set Post-Processing Quality](set-post-processing-quality.md) | Scales the resolution of post-process passes that allow scalable resolution, and sets the Anti-Aliasing Quality. |
| [Set Render Mode](set-render-mode.md) | Switches between PBR and CEL rendering for the current session. |
| [Set Render Resolution](set-render-resolution.md) | Locks the rendered output to a fixed width and height, with black bars if needed. |
| [Set Render Scale](set-render-scale.md) | Sets the render scale of the 3D world. |
| [Set Rendering Effects](set-rendering-effects.md) | Sets the color pipeline, tone mapping, exposure, contrast, bloom and vignette. |
| [Set Resolution Quality](set-resolution-quality.md) | Sets the render scale of the 3D world. |
| [Set Scalability Preset](set-scalability-preset.md) | Applies a Low, Medium, High or Ultra quality tier to the current session. |
| [Set Shadow Appearance](set-shadow-appearance.md) | Overrides the project's shadow filter, contact hardening, bias and distance fade for the current session. |
| [Set Shadow Quality](set-shadow-quality.md) | Sets shadow map size, filter quality, distance and the limits for local-light shadows. |
| [Set Shadows Enabled](set-shadows-enabled.md) | Turns shadows on or off for the current session without losing their settings. |
| [Set Texture Quality](set-texture-quality.md) | Sets texture detail bias, anisotropic filtering and the texture memory budget. |
| [Set Vignette Color](set-vignette-color.md) | Sets the vignette tint color for the current session. |
| [Set Water Quality](set-water-quality.md) | Caps the rendering cost of water, including shading, mesh density, reflections and wave detail. |
| [Set Water Style](set-water-style.md) | Changes the look of all water for the current session. |

## Material

| Node | Description |
| --- | --- |
| [Get Material Asset](get-material-asset.md) | Returns the Material or Material Instance asset that a Material Object renders. |
| [Get Material Color Parameter](get-material-color-parameter.md) | Returns the current value of a named Color parameter on a Material Object. |
| [Get Material Float Parameter](get-material-float-parameter.md) | Returns the current value of a named Float parameter on a Material Object. |
| [Get Material Texture Parameter](get-material-texture-parameter.md) | Returns the Texture assigned to a named Texture parameter on a Material Object. |
| [Get Material Vector2 Parameter](get-material-vector2-parameter.md) | Returns the current value of a named Vector2 parameter on a Material Object. |
| [Get Material Vector3 Parameter](get-material-vector3-parameter.md) | Returns the current value of a named Vector3 parameter on a Material Object. |
| [Get Material Vector4 Parameter](get-material-vector4-parameter.md) | Returns the current value of a named Vector4 parameter on a Material Object. |
| [Get Post-Process Entry](get-post-process-entry.md) | Returns the Material Object of one post-process pass of a Scene, or of the passes every Scene Layer shares. |
| [Reset Material Color Parameter](reset-material-color-parameter.md) | Restores a Color parameter on a Material Object to its original value. |
| [Reset Material Float Parameter](reset-material-float-parameter.md) | Restores a Float parameter on a Material Object to its original value. |
| [Reset Material Texture Parameter](reset-material-texture-parameter.md) | Restores a Texture parameter on a Material Object to its original Texture. |
| [Reset Material Vector2 Parameter](reset-material-vector2-parameter.md) | Restores a Vector2 parameter on a Material Object to its original value. |
| [Reset Material Vector3 Parameter](reset-material-vector3-parameter.md) | Restores a Vector3 parameter on a Material Object to its original value. |
| [Reset Material Vector4 Parameter](reset-material-vector4-parameter.md) | Restores a Vector4 parameter on a Material Object to its original value. |
| [Set Material Color Parameter](set-material-color-parameter.md) | Sets a named Color parameter on a Material Object. |
| [Set Material Float Parameter](set-material-float-parameter.md) | Sets a named Float parameter on a Material Object. |
| [Set Material Instance](set-material-instance.md) | Assigns a Material Instance to a mesh component and returns its Material Object. |
| [Set Material Texture Parameter](set-material-texture-parameter.md) | Sets a named Texture parameter on a Material Object, loading the Texture first. |
| [Set Material Vector2 Parameter](set-material-vector2-parameter.md) | Sets a named Vector2 parameter on a Material Object. |
| [Set Material Vector3 Parameter](set-material-vector3-parameter.md) | Sets a named Vector3 parameter on a Material Object. |
| [Set Material Vector4 Parameter](set-material-vector4-parameter.md) | Sets a named Vector4 parameter on a Material Object. |

## Timeline

| Node | Description |
| --- | --- |
| [Bind Actor to Timeline Proxy](bind-actor-to-timeline-proxy.md) | Adds an actor to an Actor proxy of a Timeline Clip asset instance, so the proxy's tracks animate it. |
| [Bind Component to Timeline Proxy](bind-component-to-timeline-proxy.md) | Adds a component to a Component proxy of a Timeline Clip asset instance, so the proxy's tracks animate it. |
| [Create Timeline Clip](create-timeline-clip.md) | Creates an instance of a 2D or 3D Timeline Clip asset, with its own playhead and proxy bindings, and binds the objects connected to its proxy inputs. |
| [Get Loaded Timeline Clips](get-loaded-timeline-clips.md) | Returns every loaded clip of a Timeline asset. |
| [Get Timeline Clip](get-timeline-asset-clip.md) | Returns one of a Timeline asset's clips through its Timeline, to play and control from any script. |
| [Get Timeline Clip Length](get-timeline-clip-length.md) | Returns a Timeline Clip's Length, in seconds. |
| [Get Timeline Clip Play Rate](get-timeline-clip-play-rate.md) | Returns a Timeline Clip's current Play Rate. |
| [Get Timeline Clip Position](get-timeline-clip-position.md) | Returns where a Timeline Clip is, in seconds. |
| [Get Timeline Object Reference From Timeline Asset](get-timeline-object-reference-from-timeline-asset.md) | Returns the Timeline object of a Timeline asset, to reach its clips and listen to their events from any script. |
| [Get Timeline Proxy](get-timeline-proxy.md) | Returns the objects bound to a proxy of a Timeline Clip asset instance. |
| [Is Timeline Clip Playing](is-timeline-clip-playing.md) | Returns true while a Timeline Clip plays, forwards or in reverse. |
| [Is Timeline Clip Reversed](is-timeline-clip-reversed.md) | Returns true when a Timeline Clip plays, or last played, in reverse. |
| [Pause Timeline Clip](pause-timeline-clip.md) | Stops a Timeline Clip where it is. |
| [Play Timeline Clip](play-timeline-clip.md) | Plays a Timeline Clip forwards from where it is. |
| [Play Timeline Clip From Start](play-timeline-clip-from-start.md) | Plays a Timeline Clip forwards from its start. |
| [Reverse Timeline Clip](reverse-timeline-clip.md) | Plays a Timeline Clip backwards from where it is. |
| [Reverse Timeline Clip From End](reverse-timeline-clip-from-end.md) | Plays a Timeline Clip backwards from its end. |
| [Set Timeline Clip Loop Mode](set-timeline-clip-loop-mode.md) | Sets whether a Timeline Clip stops at its end, starts over or turns around. |
| [Set Timeline Clip Play Rate](set-timeline-clip-play-rate.md) | Sets how fast a Timeline Clip plays. |
| [Set Timeline Clip Position](set-timeline-clip-position.md) | Moves a Timeline Clip to a time and applies its values there. |
| [Stop Timeline Clip](stop-timeline-clip.md) | Stops a Timeline Clip and returns it to its start, or to its end while it plays backwards. |
| [Unbind All Timeline Proxies](unbind-all-timeline-proxies.md) | Clears every proxy of a Timeline Clip asset instance, so none of its tracks apply. |
| [Unbind Timeline Proxy](unbind-timeline-proxy.md) | Clears every object bound to one proxy of a Timeline Clip asset instance, so its tracks stop applying. |

## Time

| Node | Description |
| --- | --- |
| [Add Days to Date](add-days-to-date.md) | Returns the calendar date a number of days after, or before, a date. |
| [Days Between Dates](days-between-dates.md) | Returns how many calendar days lie from one date to another. |
| [Format Time](format-time.md) | Shows a number of seconds as clock text, such as 1:05 or 1:02:03. |
| [Get Current Frame Count](get-current-frame-count.md) | Returns how many logic frames the game has finished since Play started. |
| [Get Date Now](get-date-now.md) | Returns today's date in UTC. |
| [Get Delta Seconds](get-delta-seconds.md) | Returns the length of the current frame in seconds, scaled by time dilation. |
| [Get Frames per Second](get-frames-per-second.md) | Returns how many frames the game showed per second, over the last second. |
| [Get Game Time in Seconds](get-game-time-in-seconds.md) | Returns the game time since Play started, scaled by time dilation. |
| [Get Local Date Now](get-local-date-now.md) | Returns today's date in the device's time zone. |
| [Get Local Time Now](get-local-time-now.md) | Returns the current time of day in the device's time zone. |
| [Get Real Time in Seconds](get-real-time-in-seconds.md) | Returns the time since Play started, ignoring time dilation. |
| [Get Time Dilation](get-time-dilation.md) | Returns how fast game time runs. |
| [Get Time in Milliseconds](get-time-in-milliseconds.md) | Returns the current Unix time in milliseconds. |
| [Get Time Now](get-time-now.md) | Returns the current time of day in UTC. |
| [Set Time Dilation](set-time-dilation.md) | Sets how fast game time runs, for slow motion or a freeze. |

## Timers

| Node | Description |
| --- | --- |
| [Clear and Invalidate Timer by Handle](clear-and-invalidate-timer-by-handle.md) | Stops the timer and empties the Handle variable connected to it, so the handle names no timer. |
| [Clear Timer by Handle](clear-timer-by-handle.md) | Stops the timer; it will not run its event again. |
| [Delay](delay.md) | Waits for a number of seconds, then continues. |
| [Delay One Tick](delay-one-tick.md) | Waits until the next frame, then continues. |
| [Does Timer Exist by Handle](does-timer-exist-by-handle.md) | True until the timer is cleared, its owner is destroyed or, when not looping, it has run. |
| [Get Timer Elapsed Time by Handle](get-timer-elapsed-time-by-handle.md) | Seconds since the timer last ran or started, or -1 when there is no timer. |
| [Get Timer Remaining Time by Handle](get-timer-remaining-time-by-handle.md) | Seconds until the timer runs its event, or -1 when there is no timer. |
| [Is Timer Active by Handle](is-timer-active-by-handle.md) | True while the timer exists and is not paused. |
| [Is Timer Paused by Handle](is-timer-paused-by-handle.md) | True while the timer exists and is paused. |
| [Pause Timer by Handle](pause-timer-by-handle.md) | Holds the timer where it is until Unpause Timer by Handle. |
| [Retriggerable Delay](retriggerable-delay.md) | Waits for a number of seconds after its latest call, then continues once. |
| [Set Timer by Event](set-timer-by-event.md) | Runs Event after Time seconds of game time, and again every Time seconds while Looping is on. |
| [Unpause Timer by Handle](unpause-timer-by-handle.md) | Lets a paused timer count on from where it stopped. |

## Tween

| Node | Description |
| --- | --- |
| [Tween 2D Opacity](tween-2d-opacity.md) | Fades the opacity of a 2D component from A to B over Duration seconds. |
| [Tween 2D Tint](tween-2d-tint.md) | Blends the tint color of a 2D component from A to B over Duration seconds. |
| [Tween Actor Location](tween-actor-location.md) | Moves an actor from position A to position B over Duration seconds. |
| [Tween Actor Rotation](tween-actor-rotation.md) | Rotates an actor from rotation A to rotation B over Duration seconds. |
| [Tween Actor Scale](tween-actor-scale.md) | Scales an actor from scale A to scale B over Duration seconds. |
| [Tween Actor Transform](tween-actor-transform.md) | Moves, rotates and scales an actor from Transform A to Transform B together. |
| [Tween Color](tween-color.md) | Animates a Color variable from A to B, blending every color channel. |
| [Tween Component Location](tween-component-location.md) | Moves a component from position A to position B over Duration seconds. |
| [Tween Component Rotation](tween-component-rotation.md) | Rotates a component from rotation A to rotation B over Duration seconds. |
| [Tween Component Scale](tween-component-scale.md) | Scales a component from scale A to scale B over Duration seconds. |
| [Tween Component Transform](tween-component-transform.md) | Moves, rotates and scales a component from Transform A to Transform B together. |
| [Tween Float](tween-float.md) | Animates a Float variable from A to B over Duration seconds. |
| [Tween Int](tween-int.md) | Animates an Int variable from A to B in whole-number steps. |
| [Tween Layer Camera Location](tween-layer-camera-location.md) | Pans a Layer Camera from location A to location B over Duration seconds. |
| [Tween Layer Camera Rotation](tween-layer-camera-rotation.md) | Turns a Layer Camera from angle A to angle B over Duration seconds. |
| [Tween Layer Camera Zoom](tween-layer-camera-zoom.md) | Zooms a Layer Camera from A to B over Duration seconds. |
| [Tween Layout Size](tween-layout-size.md) | Resizes a 2D layout component from size A to size B over Duration seconds. |
| [Tween Quaternion](tween-quaternion.md) | Animates a Quaternion variable from A to B along the shortest rotation. |
| [Tween Render Transform Rotation](tween-render-transform-rotation.md) | Turns the drawing of a Scene Layer actor or component from render rotation A to B over Duration seconds. |
| [Tween Render Transform Scale](tween-render-transform-scale.md) | Scales the drawing of a Scene Layer actor or component from render scale A to B over Duration seconds. |
| [Tween Render Transform Shear](tween-render-transform-shear.md) | Slants the drawing of a Scene Layer actor or component from render shear A to B over Duration seconds. |
| [Tween Render Transform Translation](tween-render-transform-translation.md) | Moves the drawing of a Scene Layer actor or component from render translation A to B over Duration seconds. |
| [Tween Rotator](tween-rotator.md) | Animates a Rotator variable from A to B by blending pitch, yaw and roll. |
| [Tween Scroll Offset](tween-scroll-offset.md) | Scrolls a 2D Scroll Box, 2D Virtualized List or 2D Virtualized Grid from offset A to offset B over Duration seconds. |
| [Tween Text Color](tween-text-color.md) | Blends the text color of a 2D text component from A to B over Duration seconds. |
| [Tween Text Font Size](tween-text-font-size.md) | Changes the font size of a 2D text component from A to B over Duration seconds. |
| [Tween Text Outline](tween-text-outline.md) | Changes the outline width of a 2D text component from A to B over Duration seconds. |
| [Tween Text Outline Color](tween-text-outline-color.md) | Blends the outline color of a 2D text component from A to B over Duration seconds. |
| [Tween Text Wrap Size](tween-text-wrap-size.md) | Changes the wrap width and height of a 2D text component from A to B over Duration seconds. |
| [Tween Transform](tween-transform.md) | Animates a Transform variable from A to B, blending location, rotation and scale. |
| [Tween Vector2](tween-vector2.md) | Animates a Vector2 variable from A to B over Duration seconds. |
| [Tween Vector3](tween-vector3.md) | Animates a Vector3 variable from A to B over Duration seconds. |
| [Tween Vector4](tween-vector4.md) | Animates a Vector4 variable from A to B over Duration seconds. |

## Assets

| Node | Description |
| --- | --- |
| [Load Asset (Async)](load-asset-async.md) | Loads an asset and its required dependencies in the background while gameplay continues. |
| [Load Assets (Async)](load-assets-async.md) | Loads several assets and their required dependencies as one request while gameplay continues. |
| [Load Class (Async)](load-class-async.md) | Loads a Class, with its scripts and required resources, in the background while gameplay continues. |
| [Get Asset Load State](get-asset-load-state.md) | Returns whether an asset is Unloaded, Loading, Loaded or Failed. |
| [Get Load Handle Progress](get-load-handle-progress.md) | Returns how much of a load has finished, from 0 to 1. |
| [Get Load Handle State](get-load-handle-state.md) | Returns whether a load handle is Loading, Loaded, Failed or Released. |
| [Is Asset Loaded](is-asset-loaded.md) | Returns true when an asset is loaded and ready to use right now. |
| [Load Asset (Blocking)](load-asset-blocking.md) | Loads an asset at High priority and pauses the game until loading finishes. |
| [Load Assets (Blocking)](load-assets-blocking.md) | Loads several assets together at High priority and pauses the game until loading finishes. |
| [Load Class (Blocking)](load-class-blocking.md) | Loads a Class at High priority and pauses the game until loading finishes. |
| [Release Load Handle](release-load-handle.md) | Cancels a load that is still pending and releases the handle's hold on its assets. |
| [Request Load (Async)](request-load-async.md) | Starts loading assets in the background and returns a handle at once, without waiting. |
| [Unload Asset](unload-asset.md) | Releases the load handles that include an asset and belong to the calling object. |
| [Wait for Load Handle](wait-for-load-handle.md) | Waits for a load handle to finish loading while gameplay continues. |

## Asset Registry

| Node | Description |
| --- | --- |
| [Find Assets](find-assets.md) | Lists the assets that match every part of a filter, sorted by path. |
| [Folder Has Assets](folder-has-assets.md) | Returns true when a folder holds at least one packaged asset. |
| [Get Asset by Path](get-asset-by-path.md) | Looks up an asset by its full storage path and returns its details. |
| [Get Asset Data](get-asset-data.md) | Looks up an asset in the packaged asset catalog and returns its details. |
| [Get Asset Dependencies](get-asset-dependencies.md) | Lists the catalog assets that an asset references, sorted by path. |
| [Get Asset Referencers](get-asset-referencers.md) | Lists the catalog assets that reference an asset, sorted by path. |
| [Get Assets by Class](get-assets-by-class.md) | Lists the Class assets of a chosen Class, and optionally of Classes that inherit from it. |
| [Get Assets by Path](get-assets-by-path.md) | Lists the assets in a folder, sorted by path. |
| [Get Assets by Type](get-assets-by-type.md) | Lists the assets of one type, sorted by path. |
| [Get Sub Folders](get-sub-folders.md) | Lists the full paths of the folders below a folder. |

## Save Game

| Node | Description |
| --- | --- |
| [Delete Save](delete-save.md) | Deletes a saved slot, including the older copies kept for migration. |
| [Get Migration Field](get-migration-field.md) | Reads a field of the save being migrated, chosen by its permanent field ID. |
| [Get Save Data](get-save-data.md) | Returns the current values of the default Save Game as one record. |
| [Get Save Field](get-save-field.md) | Returns the value of a Save Game field, chosen by its permanent field ID. |
| [List Saves](list-saves.md) | Lists the saved slots of a profile. |
| [Is Loading](is-loading.md) | Runs **True** while the game loads a save or a streamed Scene gets its kept state back, and **False** at any other time. |
| [Load Game](load-game.md) | Restores the game from a saved slot. |
| [New Game](new-game.md) | Resets the game's save data to its defaults, ready for a fresh playthrough. |
| [Register Save Actor](register-save-actor.md) | Gives a spawned actor a persistent ID, so that loading a save restores the one your game spawned instead of replacing it. |
| [Register Save Migration](register-save-migration.md) | Registers a step that upgrades saves from an older Save Game schema version. |
| [Save Game](save-game.md) | Writes the current save data to a slot. |
| [Set Migration Field](set-migration-field.md) | Sets a field of the save being migrated, chosen by its permanent field ID. |
| [Set Save Field](set-save-field.md) | Sets the value of a Save Game field in memory, chosen by its permanent field ID. |

## Game Instance

| Node | Description |
| --- | --- |
| [Get Game Instance](get-game-instance.md) | Returns the Game Instance that lives for the whole play session. |
| [Get Scene Loading Progress](get-scene-loading-progress.md) | Returns how far the main Scene has loaded, from 0 to 1. |
| [Get Scene Reference](get-scene-reference.md) | Returns the main Scene, or null while no Scene is loaded. |

## Subsystem

| Node | Description |
| --- | --- |
| [Get Subsystem](get-subsystem.md) | Returns the running subsystem of a chosen class, or null if none is alive. |

## Project

| Node | Description |
| --- | --- |
| [Get Project Name](get-project-name.md) | Returns the name of the project. |
| [Get Project Version](get-project-version.md) | Returns the version of the project as text. |
| [Get Build Number](get-build-number.md) | Returns the build number of the project. |
| [Get Third-Party Notices](get-third-party-notices.md) | Reads the licence notices of the open-source software the game runs on. |

## System

| Node | Description |
| --- | --- |
| [Copy to Clipboard](copy-to-clipboard.md) | Copies text to the device's clipboard. |
| [Get Locale](get-locale.md) | Returns the player's language and region. |
| [Get Platform](get-platform.md) | Returns the operating system of the device the game runs on. |
| [Get Viewport Size](get-viewport-size.md) | Returns the size of the game view. |
| [Is Development Build](is-development-build.md) | Returns true unless the game is a release export. |
| [Is Game Paused](is-game-paused.md) | Returns true while the game is paused. |
| [Is in Editor](is-in-editor.md) | Returns true while the game runs inside the editor. |
| [Is Touch Device](is-touch-device.md) | Returns true when the device has a touch screen. |
| [New GUID](new-guid.md) | Returns a new random identifier. |
| [Open URL](open-url.md) | Opens a web address in a new browser tab. |
| [Quit Game](quit-game.md) | Ends the game. |
| [Set Game Paused](set-game-paused.md) | Pauses or resumes the game. |

## Debug

| Node | Description |
| --- | --- |
| [Assert](assert.md) | Reports an error for this node when a condition is false. |
| [Assert Equal](assert-equal.md) | Reports an error for this node when two values differ, naming both values. |
| [Assert Is Valid](assert-is-valid.md) | Reports an error for this node when an object reference is empty. |
| [Draw Debug Arrow](draw-debug-arrow.md) | Draws an arrow from a start position to an end position. |
| [Draw Debug Box](draw-debug-box.md) | Draws a wireframe box at a world position. |
| [Draw Debug Circle](draw-debug-circle.md) | Draws a circle outline at a world position. |
| [Draw Debug Cone](draw-debug-cone.md) | Draws a wireframe cone from a tip point along a direction. |
| [Draw Debug Coordinate System](draw-debug-coordinate-system.md) | Draws red, green and blue axis lines for a position and rotation. |
| [Draw Debug Cylinder](draw-debug-cylinder.md) | Draws a wireframe cylinder between two world positions. |
| [Draw Debug Frustum](draw-debug-frustum.md) | Draws a camera view frustum from a position and rotation. |
| [Draw Debug Line](draw-debug-line.md) | Draws a line between two world positions. |
| [Draw Debug Point](draw-debug-point.md) | Draws a small three-axis cross at a world position. |
| [Draw Debug Rectangle](draw-debug-rectangle.md) | Draws a rectangle outline at a world position. |
| [Draw Debug Sphere](draw-debug-sphere.md) | Draws a wireframe sphere at a world position. |
| [Draw Debug Square](draw-debug-square.md) | Draws a square outline at a world position. |
| [Execute Console Command](execute-console-command.md) | Runs a console command and waits for it to finish. |
| [Execute Script](execute-script.md) | Runs your own TypeScript or JavaScript function body inline, with custom input and output pins. |
| [Log](log.md) | Writes a message to the Output Log with a chosen severity and category. |
| [Print](print.md) | Shows any value as on-screen text while the game runs. |
| [Print String](print-string.md) | Shows a string as on-screen text while the game runs. |
| [Report Command](report-command.md) | Sets the success flag and output text returned by the running console command. |

## Editor

| Node | Description |
| --- | --- |
| [Add Data Entry](add-data-entry.md) | Adds a new entry to a Data Tree under a parent entry. |
| [Create Data Tree](create-data-tree.md) | Creates a new, empty Data Tree asset in the project. |
| [Get Editable Data Children](get-editable-data-children.md) | Returns the paths of an entry's immediate children in order, including unsaved edits. |
| [Get Editable Data Descendants](get-editable-data-descendants.md) | Returns the paths of every entry below an entry, including unsaved edits. |
| [Get Editable Data Parent](get-editable-data-parent.md) | Returns the path of an entry's parent, including unsaved edits. |
| [List Data Trees](list-data-trees.md) | Lists the Data Trees in the project, optionally only those that use a chosen Data Definition. |
| [Move Data Subtree](move-data-subtree.md) | Moves an entry and its children under a new parent in a Data Tree. |
| [Read Editable Data Entry](read-editable-data-entry.md) | Reads the values of one Data Tree entry, including unsaved edits. |
| [Read Editable Data Tree](read-editable-data-tree.md) | Returns the paths of every entry in a Data Tree, including unsaved edits. |
| [Remove Data Subtree](remove-data-subtree.md) | Removes an entry and everything below it from a Data Tree. |
| [Reorder Data Children](reorder-data-children.md) | Sets the order of an entry's immediate children in a Data Tree. |
| [Update Data Entry](update-data-entry.md) | Changes the values of an existing Data Tree entry. |
