---
node: flow.event.uiRangeChanged
---

# Event On Range Changed

Runs when the lower or upper value of a 2D Range Slider changes.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Lower Value | Float |
| Upper Value | Float |

## Notes

- Also runs when a script calls **Set Range**.
- Belongs to a **2D Range Slider** component.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Range Changed** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
