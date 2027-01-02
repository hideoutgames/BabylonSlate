---
component: MovementComponent
---

# Movement

Walks and jumps an actor as a character that follows input, gravity and ground, or flies it in any direction when there is no gravity. On its own it moves a capsule. Beside a dynamic [Rigid Body](rigid-body.md) it steers that body.

## Add it

Select an actor, then choose **Add Component > General > Movement**. Place the actor above a collision surface.

When the actor has exactly one capsule [Collider](collider.md), the new Movement uses it as its capsule ([use a Collider as the capsule](#use-a-collider-as-the-capsule)).

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Turns movement on or off. Off stops movement but keeps the capsule. Default on. |
| Max Speed | Top speed from input, in units per second (cm/s in 3D). Default 500. |
| Acceleration | How quickly it reaches that speed, in units per second squared. Default 3000. |
| Braking | How quickly it slows when input stops, in units per second squared. Default 4000. |
| Jump Speed | Upward speed at the start of a jump, in units per second. [Slopes and lifts](../physics/movement.md#jumps-from-slopes-and-lifts) add to it. Default 600. Unused without gravity. |
| Gravity Scale | Multiplies the scene's gravity. Default 1. 0 moves freely in every direction ([without gravity](#without-gravity)). Ignored beside a dynamic Rigid Body, which uses its own Gravity Scale. |
| Air Control | Steering while airborne, 0 to 1. 0 keeps momentum. Default 0.35. Without gravity, steering is always full. |
| Max Fall Speed | Top downward speed, in units per second. Default 4000. Unused without gravity. |
| Input Space | 3D only. **World** or **Actor**: whether input directions are fixed or relative to the actor. Default World. |
| Input Yaw | 3D only. Turns input directions around the world Y axis, in degrees. Set it from a graph for camera-relative controls. Default 0. |
| Input Scale | Scales input strength before it is limited to full movement. Default 1. |
| Dead Zone | Small inputs ignored, 0 to 0.999. Default 0.1. |
| Collider | A capsule Collider on the same actor that gives the capsule its size and position ([use a Collider as the capsule](#use-a-collider-as-the-capsule)). **None** uses Radius and Height. Default None. |
| Radius | Capsule radius in world units, centred on the actor, 0.1 or more and at most half the Height. Default 40. Hidden while a Collider is chosen. |
| Height | Total capsule height, including the rounded ends. Default 180. Hidden while a Collider is chosen. |
| Max Slope Angle | Steepest surface treated as ground, in degrees, 0 to 89.9. The actor keeps its horizontal speed on every slope up to it. Default 50. |
| Ground Snap Distance | Stays attached to ground over small drops. Beside a dynamic Rigid Body, how far below the actor still counts as ground. Default 10. |
| Coyote Time | Allows a jump briefly after walking off an edge, in seconds. Default 0.1. |
| Jump Buffer Time | Remembers a jump pressed right before landing, in seconds. Default 0.1. |
| Keep Base Velocity | The actor keeps the speed of the [moving ground](../physics/movement.md#moving-ground) it jumps or walks off. Default on. |
| Turn With Base | 3D only. Ground that turns under the actor turns the actor too. Default on. |

## Use a Collider as the capsule

With **Collider** set to None, the capsule is centred on the actor's origin. An actor whose origin is at its feet, such as the starter Mannequin, then stands half a capsule above the ground. Choose the actor's capsule Collider instead, and Movement moves that capsule: the feet stand on the ground.

- The list shows the capsule Colliders on the same actor, including the ones a Class inherits. Colliders of other shapes are not offered.
- Movement takes the Collider's radius, height and position, placed and sized as the editor draws it: with the components it is under, and by the actor's scale. While a component it is under is scaled to 0, Movement keeps the capsule it had. The capsule always stands upright, so the Collider's rotation is ignored. Friction, Restitution, Is Trigger and the collision settings of the Collider are not used.
- Change the capsule by editing the Collider. Radius and Height on Movement are hidden.
- If the Collider is deleted or changed to another shape, the row shows **Missing Collider**, Movement goes back to its own Radius and Height, and Compiler Results reports it.

## Drive it from a graph

1. Add an [Event Input Axis](../scripting/class/event-input-axis.md) for a 2D Input Axis. Connect **Held** through **Convert Input** to **Set Movement Input**, and connect **Released** to **Set Movement Input** with a zero direction.
2. Connect [Event Input Action](../scripting/class/event-input-action.md) **Started** to **Jump**.

Other functions are **Add Movement Input**, **Set Velocity**, **Add Velocity** and **Stop Immediately**. Read **Velocity**, **Speed**, **Is Grounded**, **Is in Air** and **Is Moving**. Events: [Event On Movement Started](../scripting/class/event-on-movement-started.md), [Stopped](../scripting/class/event-on-movement-stopped.md), [Jumped](../scripting/class/event-on-movement-jumped.md), [Left Ground](../scripting/class/event-on-movement-left-ground.md) and [Landed](../scripting/class/event-on-movement-landed.md).

## Without gravity

When the gravity Movement uses is zero, it moves freely in every direction: for a top-down 2D game, or a flying or swimming actor in 3D.

- The gravity that counts is the scene's gravity times **Gravity Scale** on the dynamic Rigid Body beside Movement, or on Movement itself when it moves its own capsule. Either one at 0, or a scene with no downward gravity, moves freely. Changing it during Play switches on the next physics step.
- Input steers every axis toward Max Speed: X and Y in 2D, and X, Y and Z in 3D. Acceleration and Braking apply at full strength, and Speed includes vertical movement.
- The actor never stands on ground or jumps: Is Grounded stays off, Is in Air stays on and Jump does nothing. It still stops at walls, and slides along any surface it presses into.
- In 2D, **Convert Input** turns a 2D axis into X and Y, so a stick or WASD moves up and down. In 3D, Convert Input still gives X and Z; give the Y part of the direction to **Set Movement Input** or **Add Movement Input** yourself.

## With a Rigid Body

The Rigid Body's **Motion Type** decides how Movement moves the actor.

| Setup | What happens |
| --- | --- |
| No Rigid Body, or **Kinematic** | Movement moves its own capsule, stopping at walls and floors, with its own gravity. |
| **Dynamic** | Physics moves the actor. Movement steers its horizontal speed, or every axis when the Rigid Body's Gravity Scale is 0, and the Rigid Body's mass, gravity, damping, collisions and impulses all apply. |
| **Static** | The actor cannot move, so Movement stops. Compiler Results reports this. |

With a Dynamic Rigid Body:

- Movement sets the horizontal speed from input using Max Speed, Acceleration, Braking and Air Control. Gravity and collisions decide the vertical speed. With the Rigid Body's Gravity Scale at 0, Movement steers the vertical speed too ([without gravity](#without-gravity)).
- Jump adds Jump Speed while the actor is on the ground. Coyote Time, Jump Buffer Time and Max Fall Speed work as usual.
- Turning **Enabled** off only stops the steering: the body goes on with the speed it has, which **Velocity**, **Speed** and **Is Moving** go on to read, and with a Friction of 0 it slides on. To hold it, set its speed to zero with [Set Physics Linear Velocity](../scripting/class/set-physics-linear-velocity.md).
- Gravity Scale on Movement does nothing. Set **Gravity Scale** on the Rigid Body instead; 0 there moves the actor freely.
- The actor keeps the shape of its [Colliders](collider.md) or Mesh collision, so choosing one of them as Movement's **Collider** changes nothing. With no solid shape, Movement adds its capsule.
- The actor stays upright: collisions and impulses never tip it over. Set its facing from a graph.
- Is Grounded, Is in Air, Landed and Left Ground follow a short check below the actor, using Max Slope Angle and Ground Snap Distance. Velocity, Speed and Is Moving read the body's velocity, on [moving ground](../physics/movement.md#moving-ground) without that of the ground.
- [Add Impulse](../scripting/class/add-impulse.md) pushes the body, and Movement slows the push down at its Braking rate. Give the Collider a Friction of 0 so the actor does not stick to walls.

With no Rigid Body, or a Kinematic one, Add Impulse adds the impulse divided by the actor's mass (1 without a Rigid Body) to Movement's velocity, so a launch pad can launch a walker.

## With a Ragdoll

A character can walk with Movement and go limp with a [Ragdoll](ragdoll.md) on the same actor. Leave the Ragdoll's **Enabled** off, turn it on from a graph when the character falls, and turn it off to stand up again. Movement and the Ragdoll take turns:

- Movement moves the actor until the Ragdoll's **Status** reads `active`, a frame or two after Enabled turns on. The body starts with the character's speed.
- While Status is `active`, Movement rests, as with its own Enabled off. **Set Movement Input**, **Add Movement Input**, **Jump**, **Set Velocity** and **Add Velocity** do nothing, and [Add Impulse](../scripting/class/add-impulse.md) pushes the limp body. **Velocity** and **Speed** read 0 and **Is Moving** reads off.
- **Is Grounded** and **Is in Air** keep their last value while the body is limp, even in the air. Read the Ragdoll's **Status** with **Get Variable** to tell that the character is limp.
- When the Ragdoll turns off, the character stands upright at once, with the facing the actor has, on the ground where the body lies. In the air it falls from there. Beside a wall it stands at the nearest free place on the same side.
- It starts from rest, however fast the body moved. Give the input again if you set it only once: Movement forgets it while the character is limp.

## Notes

- World scenes only. It works in 3D and 2D physics.
- World Y is up. Ground movement uses X and Z in 3D, and X in 2D. Without gravity, movement also uses Y.
- The actor covers the same distance across the ground uphill and downhill as on a flat floor. See [Slopes](../physics/movement.md#slopes).
- A capsule from Radius and Height is a fixed size: actor scale does not resize it. A capsule taken from a Collider follows that Collider and the actor's scale. Without a Rigid Body, or with a Kinematic one, Mesh collision and Colliders add no shapes while Movement owns the actor: the chosen Collider only describes Movement's capsule.
- Use one Movement per actor. A Nav Agent, Water Buoyancy, second Movement or Static Rigid Body on the same actor stops it. Compiler Results reports this.
- Ground that moves or turns carries the actor with it. See [Moving ground](../physics/movement.md#moving-ground).
- Without a Rigid Body, or with a Kinematic one, walking into a wall or standing on the floor runs no [Event On Hit](../scripting/class/event-on-hit.md) on either actor: Movement stops the capsule just short of every surface. To react when the character reaches something, give it a trigger Collider slightly larger than its solid shape and use [Event On Begin Overlap](../scripting/class/event-on-begin-overlap.md). With a Dynamic Rigid Body, hits run as for any body. See [Collision](../physics/collision.md#hits-and-overlaps).

## Related

- [Movement](../physics/movement.md)
- [Move Character](../scripting/class/move-character.md)
