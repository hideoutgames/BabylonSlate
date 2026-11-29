---
node: debug.executeTypeScript
---

# Execute TypeScript

Runs your own TypeScript or JavaScript function body inline, with custom input and output pins.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Inputs | Pins the body can read. Each name is a case-sensitive variable. |
| Outputs | Pins the body can set. Each name is a variable that you assign. |
| Function Body | The code that runs each time the node executes. |

## Notes

- Add input and output pins in the **Inspector**; each pin name becomes a variable in the body.
- Names must be valid identifiers, not reserved words or `extensions`, and unique across inputs and outputs, or the node fails when it runs.
- The body can call gameplay extension libraries as `extensions.<Library Name>`. See [Execute TypeScript](../typescript.md#extension-libraries).
- Types are removed when the script compiles and are not checked. See [Execute TypeScript](../typescript.md#types).
- Outputs start at their type default and keep whatever the body assigns. Syntax errors appear in **Compiler Results**.
