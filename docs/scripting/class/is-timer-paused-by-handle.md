---
node: timers.isTimerPaused
---

# Is Timer Paused by Handle

True while the timer exists and is paused.

## Inputs

| Pin | Type |
| --- | --- |
| Handle | Timer Handle |

## Outputs

| Pin | Type |
| --- | --- |
| Paused | Boolean |

## Notes

- **Handle** comes from [Set Timer by Event](set-timer-by-event.md); keep it in a Timer Handle variable to reach the timer later.
