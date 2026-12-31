---
component: 2DJoystickComponent
---

# 2D Joystick

An on-screen touch joystick that feeds two axes into your Input Axis assets.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Input > 2D Joystick**. You can also place a ready-made actor from **Place Actors > Input > 2D Joystick**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the joystick takes no input. It keeps its place and look, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Background Material | Material for the fixed base: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Empty draws a plain circle. |
| Joystick Material | Material for the moving stick: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Empty draws a plain circle. |
| Background Radius | Radius of the base in pixels, 1 or more. Default 150. |
| Joystick Radius | Radius of the stick in pixels, 1 or more. Default 60. It cannot exceed 95% of the Background Radius. |
| Opacity | Fades the joystick, from 0 (invisible) to 1 (default) ([Opacity](../scenes/scene-layers.md#opacity)). |
| Dead Zone | Fraction of the travel, from 0 to 0.99, that is ignored. Past it, the value rises smoothly to 1. Default 0.1. |
| Horizontal Axis | Which Touch binding the left and right movement drives: Joystick X, Joystick Y, D-Pad X or D-Pad Y. Default Joystick X. |
| Vertical Axis | Which Touch binding the up and down movement drives. Default Joystick Y. |

## Variables

| Variable | Description |
| --- | --- |
| Movement Vector 2D | Read-only Vector2: where the stick is pushed, after the Dead Zone, from length 0 at rest to 1 at the edge of the base. Right and up are positive, as in an Input Axis with the **WASD** preset. Updated every tick before Event Tick runs. It is zero while the stick is released, the joystick is disabled or hidden, or its finger is lost. |

The Settings above are also variables with the same names, which scripts can get and set. To read **Movement Vector 2D** from the joystick's actor without getting the component first, use [Get 2D Joystick Movement Vector](../scripting/class/get-2d-joystick-movement-vector.md).

## Combine touch and keyboard

**Movement Vector 2D** has the same type and directions as the **Value** of a 2D Input Axis, so you can add the two:

1. Make a 2D [Input Axis](../assets/input-axis.md), such as Move, and choose **Add Preset > WASD**.
2. In the script that moves your character, add a Vector2 variable, such as Keys. Add the Move axis's [Event Input Axis](../scripting/class/event-input-axis.md): its **Held** sets Keys to **Value**, and its **Released** sets Keys to zero.
3. In **Event Tick**, get the joystick's actor (in a Scene Layer Script, **Add Node > Scene Actors** has its Get node, such as **Get Move Stick**), wire it into [Get 2D Joystick Movement Vector](../scripting/class/get-2d-joystick-movement-vector.md), and [Add](../scripting/class/add.md) Keys to it. Getting the joystick component, such as **Get 2D Joystick (Move Stick)**, and its **Get Movement Vector 2D** gives the same value.
4. The axis's value is never longer than 1 (a WASD diagonal is about (0.71, 0.71)), and neither is the stick's, but their sum can be. To keep the total no faster than straight ahead, **Normalize Vector2** it when **Length Vector2** is above 1. Use the result to move your character.

To read the stick only through the Input Axis, add **Joystick X** and **Joystick Y** Touch controls to it instead, as described below.

## Notes

- Scene Layers only.
- Scripts can also read it through a 2D [Input Axis](../assets/input-axis.md) with matching Touch controls. In the Input Axis, choose **Add Control > Touch** twice: pick **Joystick X** with **Direction** set to **X (Horizontal)**, and **Joystick Y** with **Y (Vertical)** (or the axes you chose above). Right and up are positive.
- The Material pickers accept a User Interface [Material](../assets/material.md) or a [Material Instance](../assets/material-instance.md) of one. Materials of other domains are not listed, and are not drawn if a script sets one. Materials are square, so cut a round shape with an [Ellipse](../scripting/material/ellipse.md) wired into **Opacity**.
- Mouse, touch and pen use the same path. A finger or pointer owns the joystick until it is released, even outside the base, and another finger cannot take it over. Other fingers keep working meanwhile, so you can steer with the joystick and hold a 2D Button at the same time. Release, cancel, pause or hiding the joystick returns the stick to the middle and the axes to zero. So does losing the finger to the device, such as a system gesture or another app: at once when the page is left, otherwise at the next touch.
- To drive two independent sticks, give the second one D-Pad X and D-Pad Y.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Background Radius** as you set it, so reading it and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Input](../input/index.md)
- [Scene Layers](../scenes/scene-layers.md)
