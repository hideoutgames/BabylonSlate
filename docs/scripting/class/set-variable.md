---
node: variables.set
---

# Set Variable

Sets a variable to a new value and passes that value on.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | Object that owns the variable. Shown only for variables that belong to another object. |
| Value | Float |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Value | Float | The value that was written, so you can reuse it without reading the variable again. |

## Notes

- **Add Node** lists a Set entry for each writable variable. Read-only variables have none.
- The Value pins take the variable's name and type.
- Setting a component's asset (a Material, Mesh, Texture and so on) that has not loaded yet loads it first: the component keeps its current asset until then, while reading the variable returns the new one at once. See [Soft and Hard assets](../variables.md#soft-and-hard-assets).
- A variable of another class needs its **Target** connected. When it is connected to an empty reference nothing is written and an error is logged; an empty **Value** is written as it is.
- A number of a component, such as a size, a location or a color, keeps its value when **Value** is not a finite number, and a warning is logged once for the node. A variable of your own takes it.
