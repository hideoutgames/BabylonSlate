---
node: time.formatTime
---

# Format Time

Shows a number of seconds as clock text, such as 1:05 or 1:02:03.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Seconds | Float | The duration to show. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | String | The duration as `M:SS`, or `H:MM:SS` from one hour. |

## Notes

- Under an hour the text is minutes, a colon and two-digit seconds: 5 seconds is `0:05`, 61 is `1:01`, 3599 is `59:59`.
- From one hour it is hours, two-digit minutes and two-digit seconds: 3600 is `1:00:00`, 3723 is `1:02:03`, 90000 is `25:00:00`. Hours keep counting past 24.
- The fraction of a second is dropped, so 5.9 seconds shows `0:05`.
- A negative duration starts with `-`: -61.5 is `-1:01`. A duration between -1 and 0 shows `0:00`, and so does one that is not a number.
