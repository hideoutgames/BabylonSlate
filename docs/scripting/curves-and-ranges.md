# Curves and ranges

Haptic has built-in Structures for two common kinds of tuning value: a **range** (a lowest and a highest value, such as a spawn count of 2 to 5) and a **curve** (a value that changes over time, such as damage that falls off with distance). Choose them like any other Structure: pick **Structure / Data Definition** as the variable or pin type, then the type under **Record Type**.

They are ordinary Structures, so **Make** and **Break** work as for any Structure, and the nodes below add the common reads.

## Ranges

| Structure | Fields |
| --- | --- |
| **Int Range** | **Min** and **Max**, whole numbers. |
| **Float Range** | **Min** and **Max**, numbers. |
| **Vector2 Range** | **Min** and **Max**, Vector2 values. |
| **Vector Range** | **Min** and **Max**, vectors. |
| **Rotator Range** | **Min** and **Max**, rotators. |

**Min** is always at most **Max**, axis by axis for vectors and rotators:

- Dragging **Min** past **Max** pushes **Max** along, and the other way round. Drag back and the pushed end returns.
- Typing a **Min** above **Max**, or a **Max** below **Min**, swaps the two when you finish typing.
- A stored range whose ends cross, for example one built with **Make Int Range**, reads as swapped in the **Inspector**.

## Use a range in range nodes

The range nodes, such as [Random Float in Range](class/random-float-in-range.md) and [Clamp Int to Range](class/clamp-int-to-range.md), take **Min** and **Max** as two separate inputs rather than a range, so you can type the two values on the node or connect any two values. To use a range variable or field:

1. Drag from the range's pin and add **Break** for its range type, such as **Break Float Range**.
2. Connect the Break node's **Min** to the range node's **Min**, and its **Max** to the range node's **Max**.

The Random, Clamp and Is in Range nodes swap a **Min** above **Max**, axis by axis for vectors and rotators, the same way the **Inspector** does. [Lerp Float Range](class/lerp-float-range.md) and [Map Float Range](class/map-float-range.md) run in either direction instead: **Min** is always the start and **Max** the end, so a range can go downwards. Map Float Range takes two pairs: **In Min** and **In Max**, and **Out Min** and **Out Max**.

## Edit ranges in the Inspector

A range variable, Structure field, Data Definition field or unwired node pin shows one row:

- **Int Range** and **Float Range** edit **Min** and **Max** side by side in the row.
- **Vector2 Range**, **Vector Range** and **Rotator Range** show a one-line summary, such as **−5.00, 0.00, −5.00 – 5.00, 2.00, 5.00**. Tap it to expand one **Min** – **Max** pair per axis.

Data Tree grids and the Play **Inspector** show the same summary. In a Data Tree, edit a range in **Values**.

Ranges and curves can also be [Save Game](save-games.md) fields: set the field's **Type** to **Structure** and pick the range or curve.

## Curves

| Structure | Keys |
| --- | --- |
| **Float Curve** | **Float Curve Key** values. |
| **Vector Curve** | **Vector Curve Key** values: a key sets all three axes, or only the axes in its **Axes**. |
| **Color Curve** | **Color Curve Key** values: one key holds the whole color, including alpha. |

A curve has three fields:

- **Keys**: the keys, in time order.
- **Before** and **After**: what the curve does before its first key and after its last key.

Each key has a **Time**, a **Value**, an **Interpolation** and two tangents, **Arrive Tangent** and **Leave Tangent**. A key's interpolation decides how the curve travels from that key to the next one:

| Interpolation | Between this key and the next |
| --- | --- |
| **Constant** | Holds this key's value, then jumps to the next. |
| **Linear** | A straight line. |
| **Auto** | A smooth curve shaped by the neighbouring keys. It stays flat at a peak or a dip, so it does not overshoot them. |
| **Custom** | A smooth curve shaped by the tangents. A tangent is a slope in value per second; Vector and Color keys have one per channel. |
| An easing curve, such as **Quad In** or **Bounce Out** | The same shape as that [easing curve](class/index.md#tween) in Tween nodes. |
| A custom easing curve, listed as its Class name followed by **(Custom)** | The shape of your own [custom easing curve](#custom-easing-curves). |

A **Vector Curve Key** also has **Axes**: the axes it sets, added up from X 1, Y 2 and Z 4. The default, 7, sets all three. A key that sets fewer leaves the other axes to their own keys, so each axis can have keys at different times and with its own interpolation. Between the curve's first and last key, an axis outside its own keys holds its nearest value; **Before** and **After** apply to the whole curve.

**Before** and **After** take a **Curve Extrapolation**:

| Extrapolation | Outside the keys |
| --- | --- |
| **Constant** | Holds the first or last key's value. |
| **Linear** | Continues at the slope the curve has at that end. |
| **Cycle** | Repeats the keys. |
| **Oscillate** | Repeats the keys forwards, then backwards. |

A curve without keys is zero everywhere, and a curve with one key holds that key's value. Keys are kept at least 0.001 seconds apart.

## Edit curves in the Inspector

A curve variable, Structure field, Data Definition field or unwired node pin shows one row with a preview and its key count:

- A **Float Curve** shows a sparkline.
- A **Vector Curve** shows one sparkline per axis, in the axis colors.
- A **Color Curve** shows its gradient.

Tap the row to expand the editor in place. A **Color Curve** opens as a gradient with stops; tap **Channels** to edit its red, green, blue and alpha curves instead.

In the curve plot:

- A time ruler runs along the top and a value ruler down the side. Outside the first and last key the plot is hatched and the curve is dashed: that part follows **Before** and **After**.
- Tap or click a key to select it, and drag it to change its time and value; a second finger puts it back and zooms instead. On a **Vector Curve**, each axis has its own handle; use **X**, **Y** and **Z** to show or hide axes. The selected axis draws on top.
- On a **Vector Curve**, dragging one axis's handle sideways moves that axis on its own, as its own key; drag it back onto the other axes to join them again. Removing a handle removes only that axis, choosing an interpolation for one axis changes only that axis, and a new key sets the axes that are shown.
- To select several keys, Shift-click to add a key and Ctrl/Cmd-click to add or drop one. With a mouse, drag across empty space to select the keys in a box; on touch, hold empty space, then drag. Tap or click empty space to clear the selection.
- Drag any selected key to move them all together. Arrow keys nudge the selected keys; hold Shift to move ten times as far. Where times snap to steps, such as a Timeline Clip's frames, <kbd>Left</kbd> and <kbd>Right</kbd> move by whole steps. **Delete** removes them.
- Double-click empty space to add a key there, or right-click it and choose **Add Key Here**. On touch, hold empty space, lift your finger without moving it, and choose **Add Key Here**.
- Right-drag (or drag with one finger on touch) to pan, and pinch or Ctrl/Cmd-scroll to zoom. Editing keys leaves the view where it is; choose **Fit** to frame every key again.
- **Auto** and **Custom** keys show tangent handles. Drag a handle to set the key's slope; an **Auto** key becomes **Custom** and keeps its shape until you move the handle. With several keys selected, every selected **Auto** or **Custom** key on that channel takes the same slope.
- With a mouse, hover over the plot to read each channel's value at that time.
- Below the plot, edit the selected key's **Time**, **Value** and **Interpolation** (the easing curves, then your custom easing curves, are grouped under **Ease**), and the curve's **Before** and **After**. With several keys selected, a field shows **Mixed Values** where they differ; a value or interpolation you set applies to all of them, and **Time** moves them together.

Each drag, and each other change, is one step in **Undo**. Data Tree grids and the Play **Inspector** show the same previews.

## Curve assets

When many classes should share one curve, make a **Float Curve**, **Vector Curve** or **Color Curve** asset instead of a curve variable. Scripts read it through a read-only **Curve Object**: [Get Float Curve Object](class/get-float-curve-object.md) turns the asset into the object, and nodes such as [Get Value at Time](class/get-value-at-time-float-curve.md) read it. See [Curve](../assets/curve.md).

## Custom easing curves

When none of the built-in easing curves has the shape you want, script your own:

1. Create a [Class](classes.md) with **Custom Easing Curve** as its parent.
2. In the Class, tap **+** next to **Functions** and choose **Evaluate**.
3. Build the curve in **Evaluate**. It receives **Alpha**, from 0 to 1, and returns the curve's **Value** there. For example, multiply **Alpha** by itself for a curve that starts slowly and speeds up.

A curve can also be written as a [Code](code.md#what-each-parent-gives-you) asset whose `evaluate(alpha: number): number` returns the value.

The curve is then listed after the built-in curves, as its Class name followed by **(Custom)**, wherever you choose an easing curve:

- **Curve** on Tween nodes and on [Ease](class/ease.md), and **Blend Function** on [Possess Camera With Blend](class/possess-camera-with-blend.md).
- A curve key's **Interpolation**, in the curve editor, on [Curve](../assets/curve.md) assets and in the [Timeline](../scenes/timeline.md).
- **Appear Transition** on [2D Rich Text](../components/2d-rich-text.md).
- Any **Easing Curve**, **Curve Interpolation** or **Text 2D Appear Transition** value, such as a pin, a variable, a Structure field or a **Make**, **Switch** or **Select** node.

A Class whose parent is your curve, and which does not override **Evaluate**, has the same shape as its parent.

How the curve runs:

- Haptic calls **Evaluate** 129 times, at evenly spaced **Alpha** values, when scripts load at the start of Play. Anything that eases along the curve blends between those samples; **Evaluate** never runs while the curve is in use. The curve is fixed for the session, and a script hot reload samples it again.
- The curve's values at **Alpha** 0 and 1 are its own: it need not start at 0 or end at 1. A tween and a camera blend still finish exactly at their target, and a 2D Rich Text letter is hidden until it starts appearing and fully shown once it has.
- **Evaluate** runs on its own object of the Class, which starts with the Class's variable defaults and is not part of any scene.
- A sample that is not a number reads as Linear at that point. An **Evaluate** that waits, for example on a Delay, makes the whole curve Linear, and so does a curve whose Class no longer exists. A setting that names a missing Class keeps it and shows its name with **(Custom)**, so you can see and change it.

Editor previews do not run scripts: the curve editor, curve previews and the Timeline's preview in the viewport draw a custom curve as Linear until you play in the editor, and from then on with the samples of the latest Play session.

## Nodes

| Node | What it does |
| --- | --- |
| [Random Int in Range](class/random-int-in-range.md), [Random Float in Range](class/random-float-in-range.md), [Random Vector2 in Range](class/random-vector2-in-range.md), [Random Vector3 in Range](class/random-vector3-in-range.md), [Random Rotator in Range](class/random-rotator-in-range.md) | Pick a random value between **Min** and **Max**. Ints include both ends; other values go from **Min** up to, but not including, **Max**. |
| [Clamp Int to Range](class/clamp-int-to-range.md), [Clamp Vector3 to Range](class/clamp-vector3-to-range.md) | Limit a value to **Min** and **Max**. For a Float, use [Clamp](class/clamp.md). |
| [Is Int in Range](class/is-int-in-range.md), [Is Float in Range](class/is-float-in-range.md) | Test whether a value is between **Min** and **Max**, both ends included. |
| [Lerp Float Range](class/lerp-float-range.md), [Map Float Range](class/map-float-range.md) | Blend from **Min** to **Max**, or remap a value from one pair of bounds to another. |
| [Evaluate Float Curve](class/evaluate-float-curve.md), [Evaluate Vector Curve](class/evaluate-vector-curve.md), [Evaluate Color Curve](class/evaluate-color-curve.md) | Read a curve's value at a time. |
| [Get Float Curve Time Range](class/get-float-curve-time-range.md), [Get Vector Curve Time Range](class/get-vector-curve-time-range.md), [Get Color Curve Time Range](class/get-color-curve-time-range.md), [Get Float Curve Value Range](class/get-float-curve-value-range.md) | Return the times of the first and last keys, or the lowest and highest key values. |

The Random nodes draw from the global seed, as [Random Float](class/random-float.md) does, and each has a Seeded version that draws from a Seed variable instead. See [Random numbers](random-numbers.md).
