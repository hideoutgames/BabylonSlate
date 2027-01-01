---
node: debug.log
---

# Log

Writes a message to the Output Log with a chosen severity and category.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Message | String |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Severity | Verbose, Log, Warning or Error. Defaults to Log. |
| Category | Label shown with the message. Defaults to Script. |

## Notes

- While you play, the message appears in the **Output Log** as `[Category] message`, with **Warning:** or **Error:** in front for those severities, and in the Play [console](../../debugging/console.md).
- Error entries are also reported as runtime errors for the session.
- A game exported with **Bundle Debugger** on writes the message to the browser's console. Other exports write it nowhere.
- Numbers in the message are rounded for display, so 0.1 + 0.2 shows as 0.3 ([numbers as text](../pin-types.md#numbers-as-text)).
