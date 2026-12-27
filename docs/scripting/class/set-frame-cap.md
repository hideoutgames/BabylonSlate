---
node: scalability.setFrameCap
---

# Set Frame Cap

Limits how many frames per second the game runs and presents.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Frames per Second | Float | Highest number of frames each second. 0 follows the display's refresh rate. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- 0 follows the display's refresh rate on every device, as **Display Refresh Rate** in **Play Frame Cap** does. To return to the project's setting, which is 30 on phones and tablets while it is **Automatic**, use the `framecap reset` console command; [**Reset Scalability to Defaults**](reset-scalability-to-defaults.md) returns it together with every other session override. A negative value makes **Result** report a failure.
- The game runs one frame of logic for each frame it presents, so the cap also limits how often [**Event Tick**](event-tick.md) runs. The physics rate does not change.
- The cap is paced in whole refreshes of the display, so frames stay evenly spaced: the game runs at the fastest rate at or below the cap that divides the display's refresh rate, such as 48 frames a second for a cap of 60 on a 144 Hz display. See [Frame cap](../../graphics/index.md#frame-cap).
- The change lasts for the session; the next Play starts from **Play Frame Cap** in Project Settings.
