---
node: select.asset
---

# Select Asset

Returns one of two Asset values, chosen by a Bool condition.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Condition | Bool | When true, **Out** is the **True** value; otherwise it is the **False** value. |
| False | Asset | Leave it empty to select no asset. |
| True | Asset | Leave it empty to select no asset. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Asset |
