---
node: render-target.capture
---

# Capture Render Target

Requests one capture from a Render Target Capture actor.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Capture | RenderTargetCapture Reference | An actor with a Render Target Capture component. |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- Use it when **Capture Every Frame** is off. Several requests in one frame become a single capture.
- A request made while the capture is disabled captures nothing, then or later: ask again once it is enabled. One made while it has no Render Target, or its first one still loads, waits for it.
- The editor viewport does not run captures.
