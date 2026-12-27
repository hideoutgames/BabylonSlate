# Mouse look

Turn a third-person camera with the mouse.

The camera hangs on a [Spring Arm](../components/spring-arm.md) around the player. A 2D Input Axis reads [how far the mouse moved](index.md#mouse-movement), and the graph turns the arm by it. Because the game reads a **Mouse Axis** and the cursor is hidden, the first press on the game view [locks the mouse](index.md#mouse-lock), so the player can keep turning without reaching the edge of the screen. To lock it earlier, call [Set Mouse Lock](../scripting/class/set-mouse-lock.md) when the player presses your **Start** button.

## The Input Axis

1. In the **Content Browser**, choose **New Asset > Input > Input Axis** and name it **Look**.
2. Set **Value** to **2D X and Y**, then choose **Add Preset > Mouse**. It adds **Mouse X** on the X direction and **Mouse Y** on the Y direction, both with a **Scale** of 0.2.

The **Scale** is how much each pixel the mouse moves adds to the value. The graph below turns the camera by the value in degrees, so 0.2 is 0.2 degrees per pixel; a higher Scale turns faster. For players who want the vertical direction the other way, make the Scale of **Mouse Y** negative or turn on **Invert**.

## The camera

In the player's Class, add a **Spring Arm** and a **Camera** under it, and set the arm's **Arm Length** to the distance you want. Make sure the Scene uses this camera: set it as the Scene's default camera, or call [Possess Camera](../scripting/class/possess-camera.md) on **Event Begin Play**.

## The graph

Add two Float variables, **Yaw** and **Pitch**. Then, from [Event Tick](../scripting/class/event-tick.md):

1. [Get Input Axis Value](../scripting/class/get-input-axis-value.md) with **Look**, split into X and Y with [Break Vector2](../scripting/class/break-vector2.md).
2. **Set Yaw** to **Yaw** + X.
3. **Set Pitch** to **Pitch** − Y, through [Clamp](../scripting/class/clamp.md) with **Min** -60 and **Max** 60, so the camera never goes over the top. A positive pitch looks down, so moving the mouse up looks up.
4. [Set Component World Rotation](../scripting/class/set-component-world-rotation.md) on the Spring Arm, with a [Make Rotator](../scripting/class/make-rotator.md) of **Pitch** and **Yaw**.

Do not multiply the value by **Delta Seconds**: it already is how far the mouse moved in this tick.

## The same in Code

Create a [Code](../assets/code.md) asset named **MouseLook** with the Parent **Actor Component**, and add it to the player's Class beside the Spring Arm, from **Add Component > Project**. It replaces the graph above:

```ts
export default class MouseLook extends ActorComponent {
  yaw: number = 0;
  pitch: number = 15;

  constructor() {
    super();
    this.tickEnabled = true;
  }

  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    const look = Engine.Input.getAxisValue<HapticVector2>("assets/Look.inputaxis.hasset#8c02…").value;
    this.yaw += look.x;
    this.pitch = Engine.Math.clamp(this.pitch - look.y, -60, 60);
    const arm = this.ctx.getComponent(this.owner, "SpringArmComponent");
    if (arm) Engine.Transform.setComponentWorldRotation(arm, { pitch: this.pitch, yaw: this.yaw, roll: 0 });
  }
}
```

The text in `getAxisValue` is your own axis's reference: choose **Copy Asset Reference** on **Look** in the **Content Browser**.

## Look with a stick too

A stick says how fast to turn, not how far, so give it an Input Axis of its own with the **Right Stick** preset. Multiply its value by a speed, such as 180 degrees a second, and by **Delta Seconds**, and add the result to **Yaw** and **Pitch** as well.

On a phone or tablet, do the same with a [2D Joystick](../components/2d-joystick.md): fingers never move **Mouse X** or **Mouse Y**.

## Open a pause menu

<kbd>Esc</kbd> lets the mouse go, and browsers usually do not pass that press on to the game. To open the menu with it, keep [Is Mouse Locked](../scripting/class/is-mouse-locked.md) in a Bool variable each tick, and open the menu when it was true and now is false.

In the menu, call [Show Cursor](../scripting/class/show-cursor.md) and [Set Input Mode](../scripting/class/set-input-mode.md) with **Layers Only**. When it closes, call [Hide Cursor](../scripting/class/hide-cursor.md) and set **Scene & Layers** again: the mouse locks again by itself or, where the browser asks for a press, at the next one on the view.

## Related

- [Input](index.md)
- [Set Mouse Lock](../scripting/class/set-mouse-lock.md)
- [Cameras](../graphics/cameras.md)
