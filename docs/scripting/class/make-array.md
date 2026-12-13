---
node: array.make
---

# Make Array

Builds an array from its item inputs. A new Make Array has one item input.

## Inputs

| Pin | Type |
| --- | --- |
| Item 0 | Wildcard |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Array of Wildcard |

## Settings

| Setting | Description |
| --- | --- |
| Items | How many item inputs the node has, from 0 up to 32. A new Make Array has 1. |

## Notes

- Select **+ Add Pin** below the item inputs to add one, or change **Items** in the **Inspector** to add or remove several. Lowering **Items** removes the last inputs and the wires into them. Set it to 0 for an empty array.
- Right-click any pin of the node for **Add Pin**, or an item input for **Remove Pin**: it removes that input, and the inputs after it move up one, keeping their wires and values.
- Items are placed in pin order, with Item 0 first.
- All items share one type. While the node holds no values, it follows what you connect to its items or to **Out**.
- Once you type a value into an item, Make Array keeps that type. Disconnecting its wires, **Out** included, keeps the type and the values you entered, so you can wire it somewhere else. It follows its wires again only when it holds no value and has no wire.
- Connecting a wire of another type to a Make Array that holds values asks **Change Item Type?** first. **Change Type** changes the item type, removes the values that cannot be converted and disconnects the node's wires of the old type, as one step you can undo. **Cancel** changes nothing. When nothing would be lost (Int values when the type becomes Float, say), the type changes without asking. A wire that already fits, such as a Material Instance into an array of Materials, connects as usual.
