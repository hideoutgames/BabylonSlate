---
node: anim.actor.setTickMode
---

# Set Animation Tick Mode

Changes when an Animation Graph runs, for example to stop animating characters nobody can see.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | AnimationGraphComponent Reference | The Animation Graph component to change. |
| Tick Mode | AnimationTickMode | Always by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Always** runs the graph and poses the actor every frame.
- **When Visible** runs the graph every frame, in view or not, so its states, transitions, variables and Animation Events behave as with Always, but poses the actor only while a camera can see it or its shadow. When it comes into view it shows its current state, not the one it left the view in, and within a few frames the exact moment of that state's animation.
- **Never** stops the graph: the actor holds its pose, the State Machine stays where it is and no Animation Events fire. When the actor has another Animation Graph that plays, the actor shows that one at once instead of holding. Setting it back to Always or When Visible carries on from there.
- Does nothing if Target is not an Animation Graph component.
