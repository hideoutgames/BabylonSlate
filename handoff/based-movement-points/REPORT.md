# The review's points on moving ground

| Branch | Code head | On `main` |
| --- | --- | --- |
| `agent/based-movement-s15an` | `111f77aa9b` | `6602e03f88` merged in |

C1 to C5 of the last review are closed. Below them is the report on B1 and S1 to S9 as it was. The owner's answer on the sinking lift ("Lower, as Unreal") is built too. The start of game time is decided and not built. This branch and `agent/hosts-physics-s15at` also merge with each other without conflicts.

| Commit | Points |
| --- | --- |
| `6e3f87ab82` | C1 |
| `1af0d25a74` | C2 |
| `f3c014be4b` | C3, C4, C5 |
| `111f77aa9b` | A sinking lift lowers the jump |

## The sinking lift

The upward speed at take-off, in metres a second, with a Jump Speed of 6, in 3D. It is the same at 60, 75, 90 and 144 frames a second and in each of six frames in a row. The tests hold it in 2D too.

| Case | Capsule, before | Capsule, now | Dynamic Rigid Body, before | Dynamic Rigid Body, now |
| --- | --- | --- | --- | --- |
| Level ground | 6.00 | 6.00 | 6.16 | 6.16 |
| Lift sinks at 3 | 6.00 | 3.00 | 6.16 | 3.16 |
| Lift sinks at 8 | 6.00 | -2.00 | 6.16 | -1.84 |
| Lift sinks at 3, Keep Base Velocity off | 6.00 | 6.00 | 6.16 | 6.16 |
| Lift rises at 3 | 9.00 | 9.00 | 9.16 | 9.16 |
| Add Velocity of 6 upwards, lift rises at 3 | 12.00 | 9.00 | 9.16 | 9.16 |
| Add Velocity of 6 upwards, lift sinks at 3 | 3.00 | 3.00 | 6.16 | 3.16 |

The Rigid Body's 0.16 is one step of gravity, which that mode takes after the jump.

- **As Unreal, as far as I know:** a jump sets the speed upwards, the character begins to fall, and the base's velocity is added with its sign while Impart Base Velocity Z is on. I am fairly sure of that, from knowledge and not from running it.
- **Unsure:** a lift that sinks faster than the jump goes up. By that sum Unreal's character starts downwards too, and I built that. Whether its floor check catches it again in the next moment I do not know. Here it leaves the lift.
- **Found with it:** what a script throws up from a rising lift got the lift's speed twice in the capsule's mode (12 in place of 9). That was this branch's own fault.
- **Pages:** both Movement pages no longer say that a sinking lift takes nothing away. A slope that goes down still does not.

## C1 to C4, measured

A base at a steady 3 m/s in 3D, no input. The speed across that the character keeps, in metres a second, over eight frames in a row for C3 and twelve heights of the fall for C4. "Before" is `7f9194787c`. The tests hold the same in 2D.

| Point | Case | Capsule, before | Capsule, now | Dynamic Rigid Body, before | Dynamic Rigid Body, now |
| --- | --- | --- | --- | --- | --- |
| C1 | Jump in Coyote Time, Air Control 1, 0.2 s later | 3.00 | 3.00 | 0.00 | 3.00 |
| C2 | Add Velocity (0, 600, 0) on the base | 3.00 | 3.00 | 0.00 | 3.00 |
| C2 | Set Velocity (0, 600, 0) on the base | 3.00 | 3.00 | 0.00 | 3.00 |
| C3 | Root motion, 60 and 90 frames a second | 3.00 | 3.00 | 3.00 | 3.00 |
| C3 | Root motion, 15.5 and 17.8 ms in turn | 2.61 to 3.45 | 3.00 | 2.61 to 3.45 | 3.00 |
| C3 | Root motion, one frame in four twice as long | 1.50 to 5.98 | 3.00 | 1.50 to 5.98 | 3.00 |
| C4 | Buffered jump, 25 frames a second | 2.40 to 3.60 | 3.00 | 2.40 to 3.60 | 3.00 |
| C4 | Buffered jump, 45 frames a second | 2.00 to 3.00 | 3.00 | 2.00 to 3.00 | 3.00 |
| C4 | Buffered jump, 50 frames a second | 1.80 to 3.00 | 3.00 | 1.80 to 3.00 | 3.00 |

- **C2, Set Velocity:** on a base it sets the actor's own velocity, and the base's comes on top as it takes off. In the air it replaces everything. As far as I know Unreal does the same: Launch Character starts a fall, and a fall gets the base's velocity while the Impart settings are on, whether the launch overrides the velocity or adds to it. The page says it. With Keep Base Velocity off the actor flies with the written velocity alone.
- **C3:** the base is looked at a second time, as the next frame begins and before its time counts. That also takes in scripts that go on after the frame, such as an Execute Script that waited for a Delay. Tested with root motion inside the frame and with a move once it is over.
- **C4:** who lands takes the way that the base goes in this frame, for Kinematic and static bases. A base under a parent that moves, or one that moves late in frames of uneven length, is still told by the step there, until the next frame.
- **C5:** the test now runs what Movement does for a base without the engine, and takes off what drawing any body makes. It measures 168 to 200 bytes a frame in 3D and 184 to 216 in 2D: numbers that are boxed on the way, and `Math.hypot`. The limits are 212 and 228. One object of three coordinates is 48 bytes and goes over them: with one put into the motor the test failed in both, and the test adds one itself each time. On the way three sources went: two objects a step for the motor's settings, one for each look at the capsule, and the entries of the loop over all motors.

## Checks

At `111f77aa9b`: runtime, physics and docs, 5,313 passed, 40 skipped; moving bases in four hosts, 1 passed; lint, hygiene and the player's types are clean. Not run again there: the two other Movement specs, the Feature Test gate and the tooling tests.

At `50b7440eac`: runtime, physics, docs, the Feature Test gate and the node list, 5,365 passed, 40 skipped. Tooling 316 passed. Lint, the type checks of the changed packages and the player, and public hygiene are clean. Browser: moving bases in four hosts and both Movement specs, 4 passed.

# B1 and S1 to S9, at `7f9194787c`

B1 and S1 to S9 are closed. Nothing was built for the sinking lift, which waits for the owner's answer.

| Commit | Points |
| --- | --- |
| `86a9501213` | B1, S1 to S5, S7 |
| `1e94a94c10` | S6 |
| `b898c9cd23` | S8 |
| `0acea82436` | S9 |
| `7f9194787c` | The two sentences on triggers from the sound review, and three more places with the same words |

B1 to S5 are one commit, because they rewrite the same functions.

## B1, measured

A platform at a steady 3 m/s in 3D, a jump without input, from eight frames in a row at each rate. "Lands" is how far from the spot it jumped from, in metres. "Top" is how high it gets above a lift that rises at 3 m/s, in metres, its own middle included.

| Frames a second | Kept, before | Kept, now | Lands, before | Lands, now | Top, before | Top, now |
| --- | --- | --- | --- | --- | --- | --- |
| 30 | 3.00 | 3.00 | 0.00 | 0.00 | 2.94 | 2.94 |
| 60 | 3.00 | 3.00 | 0.00 | 0.00 | 2.95 | 2.95 |
| 75 | 2.40 to 4.80 | 3.00 | -0.72 to 2.21 | -0.03 to 0.01 | 2.60 to 4.22 | 2.95 to 2.97 |
| 90 | 2.00 to 4.00 | 3.00 | -1.20 to 1.23 | -0.02 to 0.02 | 2.41 to 3.60 | 2.95 to 2.96 |
| 120 | 3.00 | 3.00 | 0.00 | 0.00 | 2.95 | 2.95 |
| 144 | 2.50 to 3.75 | 3.00 | -0.60 to 0.92 | -0.02 to 0.00 | 2.67 to 3.43 | 2.95 to 2.96 |
| 15.5 and 17.8 ms in turn | 2.79 to 3.20 | 3.00 | -0.25 to 0.25 | 0.00 to 0.01 | 2.87 to 3.11 | 2.99 |

Beside a Dynamic Rigid Body the kept speed is 3.00 at every rate too, it lands within 0.02, and its top is 2.92 to 2.97, where it was 1.71 to 3.95.

- **How:** as each frame's physics begins, the motor notes where the base is. The speed kept is the way since the last frame over that frame's game time. The ride still uses each step's own way.
- **Other bases:** one that Event Physics Tick or physics moves gives the step's speed. One that a script moves every few frames (a Tick Interval) counts over those frames, except for its very first move.
- **`lift` on `main`:** it varied as you thought, by the rate and not by the frame. At 90 frames a second a jump from that lift reached 2.40, against 2.95 at 60. Beside a Dynamic Rigid Body `main` is worse: at most rates the top is about 1.1, as the body is thrown off the lift, and with uneven frames anything from 1.71 to 3.10. Both now use the kept speed.

## The other points

- **S1, S2, S3:** done as asked. After a script turns it, a character keeps exactly that facing until the next step. The drift on its platform at 144 frames a second is under 1 cm.
- **S4:** a motor runs after the one it stands on and is drawn after it, with a guard against a circle. A steered body on a walking character goes after that one too. Tested with the rider made first and last, at 60 and 144.
- **Found with it:** a steered Rigid Body lost a rising lift in every second step off 60 frames a second, since the steps differ in speed. It now follows each step.
- **S5:** bytes a frame with one step, more than a character takes that stands on a floor:

| | Before | Now |
| --- | --- | --- |
| 3D, on a parked platform | 1,275 | 213 |
| 3D, carried | 3,601 | 1,394 |
| 2D, on a parked platform | 1,450 | 427 |
| 2D, carried | 4,355 | 2,996 |

What is left is mostly the engines' own: answers to reads and the extra sweep. I did not take those apart further. Standing on a floor costs about 6,400 in 3D in any case. Still ground costs one comparison a frame more than before (has its actor been written), and one a step as before.

- **S6:** the lift is carried at any speed, and both pages say that Velocity leaves out moving ground.
- **S7:** bases moved by a Timeline and by root motion, collision switched off under the rider, and the walk-off and the turntable in both modes at 60, 90 and 144.
- **Seen with S7:** beside a Dynamic Rigid Body the ground check ignores collision, as its page says. So with collision switched off the character counts as grounded until it has sunk into the ground. That is older and unchanged.
- **S8:** the passenger must face as the ferry does within 10 degrees. `FT_PhysJumper` jumps off without input and must be 0.8 to 2.5 m/s fast in the air.
- **S9:** a rider jumps six times on a barge at 3 m/s. In all four hosts it lands within 15 cm and is never slower than the barge.

## Checks

On the tree of `7f9194787c`.

- Runtime, physics and Movement settings: 5,168 passed, 40 skipped.
- Docs, nodes, scripting, object model, Code API, property rows and boundaries: 3,469 passed. The Feature Test gate: 62 passed. Tooling: 316 passed.
- Type checks of the changed packages and the editor, lint and public hygiene are clean.
- Browser: moving bases in four hosts, both Movement specs and the Feature Test smoke: 5 passed.
- Still ground: the walk over a slope and a step with jumps gives the same positions, rotations and velocities as `main` to the last bit, in all four modes.
