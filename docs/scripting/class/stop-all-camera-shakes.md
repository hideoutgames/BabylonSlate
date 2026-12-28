---
node: camera.stopAllShakes
---

# Stop All Camera Shakes

Stops every playing camera shake.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Immediately | Bool | Stops them at once instead of blending them out. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- [Paused](pause-camera-shake.md) shakes go on to fade out.
- This includes shakes on Scene Layer views.
