---
node: anim.actor.getVariable
---

# Get Anim Graph Variable

Returns the value of a variable on an Animation Graph component.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | AnimationGraphComponent Reference | The Animation Graph component to read, for example from a [**Get Variable**](get-variable.md) node for that component. |
| Name | String | Name of the Animation Graph variable. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Any | The variable's current value. |

## Notes

- **Name** must match a variable defined in the Animation Graph. An empty **Name** shows a warning in **Compiler Results**. An unknown name returns an empty value and writes a warning naming the graph's variables to the **Output Log**, once per component and name. An empty target returns an empty value and logs an error. A target that is not an Animation Graph component (from Code) returns an empty value and warns once per node and object in the **Output Log** and the **Preview Session Report**.
- Available in Actor class graphs and in Scene and Scene Layer scripts.
