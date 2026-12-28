---
node: anim.actor.setVariable
---

# Set Anim Graph Variable

Sets a variable on an Animation Graph component.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | AnimationGraphComponent Reference | The Animation Graph component to change. |
| Name | String | Name of the Animation Graph variable. |
| Value | Any | The new value. For an Enum variable, one of the members of its Enum. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Transition rules and the Animation Object graph read the new value the next time the graph updates.
- For an Enum variable, **Value** takes that Enum and lists its members when **Name** is typed on the node and **Target** is wired from one of the Class's own or inherited Animation Graph components with a graph set. Otherwise it takes any value, for example from [Make Enum](make-enum.md).
- A value that is not a member of an Enum variable's Enum is refused: the variable keeps its value, and the **Output Log** warns with the Enum's members, once per component, variable and value. In Code, give the member's name: `Engine.Animation.setAnimGraphVariable(graph, "Stance", "Crouched")`.
- A **Name** the Animation Graph does not declare sets nothing, and the **Output Log** warns with the graph's variables, once per component and name.
- An empty **Name** sets nothing and shows a warning in **Compiler Results**.
- Does nothing if the target is invalid. A target that is not an Animation Graph component (from Code) warns once per node and object in the **Output Log** and the **Preview Session Report**.
- Available in Actor class graphs and in Scene and Scene Layer scripts.
