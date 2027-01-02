# Input

Input Actions and Input Axes turn keys, mouse buttons and movement, gamepad controls, on-screen joysticks, touch gestures and device tilt into named inputs your graphs respond to.

## Actions and axes

| Asset | Value | Examples |
| --- | --- | --- |
| [Input Action](../assets/input-action.md) | On or off. | Jump, Interact, Fire |
| [Input Axis](../assets/input-axis.md) | A number from -1 to 1, or an X and Y pair. With a [Mouse Axis](#mouse-movement) control, also how far the mouse moved. | Move, Look, Throttle |

Create them in the **Content Browser** with **New Asset > Input > Input Action** or **Input Axis**. Each input is its own asset, so you can rename, move and reference it like any other.

## Add controls

Open the asset. The **Bindings** window lists its controls; the **Inspector** edits the selected one.

1. Tap **Add Control** and choose **Keyboard**, **Mouse Button**, **Gamepad Button**, **Gamepad Axis**, **Mouse Axis** (Input Axes only) or **Touch**.
2. Pick the control from its list. For a key, you can tap **Listen** and press it instead; <kbd>Esc</kbd> cancels. A binding on <kbd>Esc</kbd> works in packaged games and Preview Build only: in **Play** and **Simulate**, <kbd>Esc</kbd> stops the game ([Stop with Esc](../debugging/index.md#stop-with-esc)).
3. Add more controls as needed. Any of them can trigger the input.

For an Input Axis, set **Value** to **1D Number** or **2D X and Y**. **Add Preset** adds a set of controls in one step and keeps the **Value**: a 1D axis offers **A / D**, **Left / Right Arrows**, **Left Stick X** and **Mouse X**; a 2D axis offers **WASD**, **Arrow Keys**, **Left Stick**, **Right Stick** and **Mouse**. The mouse presets start with a **Scale** of 0.2.

| Setting | Description |
| --- | --- |
| Shift Required, Control Required, Alt Required, Command / Windows Required | Keyboard only. The control counts only while that modifier is held, on either side of the keyboard. A control on the same key without it stands aside while it is held ([How controls combine](#how-controls-combine)). |
| Direction | 2D axes. Whether the control drives **X (Horizontal)** or **Y (Vertical)**. |
| Value When Held | Axes, for keys and buttons. The value while held, such as -1 for left and 1 for right. |
| Scale | Axes, for sticks, triggers, Mouse Axis and Touch controls. Multiplies the value of the stick or trigger, or the pixels the mouse moved. |
| Dead Zone | Axes, for sticks, triggers and Touch controls. Small movements below this are ignored, and past it the value rises from 0. 0 for a control you add yourself, 0.15 in the stick presets. On a 2D axis, a stick bound with both its axes uses it on how far the stick is pushed in any direction ([How controls combine](#how-controls-combine)). |
| Sensitivity | Axes, for sticks, triggers, Mouse Axis and Touch controls. An extra multiplier, useful for look controls. |
| Invert | Axes. Flips the sign. |

## Devices

- **Gamepads:** up to four. Buttons use layout-neutral names such as **Face Button Down**, **Left Bumper** and **D-Pad Up**, so one binding works for any standard controller. **Left Trigger** and **Right Trigger** are both: a Gamepad Button that is pressed past half way, and a Gamepad Axis, **Left Trigger Axis** and **Right Trigger Axis**, that reads from 0 at rest to 1 pulled through, for a throttle or a slow draw of a bow. To brake with one and accelerate with the other on one axis, add both and turn on **Invert** for the brake.
- **Mouse:** Left, Middle, Right, Back and Forward buttons, and on an Input Axis how far it moves: **Mouse X** and **Mouse Y** ([Mouse movement](#mouse-movement)). The wheel is no control: it scrolls [Scene Layer](../scenes/scene-layers.md) scroll boxes.
- **Touch:** the first finger on the screen acts as **Mouse Left**, so a Mouse Left binding also responds to taps. Every finger is also available to graphs, see [Touch](#touch). For on-screen controls, build a [Scene Layer](../scenes/scene-layers.md) with buttons, or add a [2D Joystick](../components/2d-joystick.md) and bind its **Joystick X**, **Joystick Y**, **D-Pad X** or **D-Pad Y** axis with a **Touch** control. A finger on a 2D Joystick, or on a Scene Layer control such as a 2D Slider, 2D Checkbox or 2D Text Input, is used only by that control: it does not also act as Mouse Left. A 2D Button press still does, unless [Set Input Mode](../scripting/class/set-input-mode.md) gives input to Scene Layers only.

## Respond to input in a graph

In **Add Node**, the **Input** category has [Event Input Action](../scripting/class/event-input-action.md), [Event Input Axis](../scripting/class/event-input-axis.md) and an **Event** entry for each Input asset in the project, such as **Event Jump**. When two Input assets share a name, their entries, and the Input dropdowns on nodes, show each one's folder after the name, such as **Event Jump (assets/Player)**, and typing the folder finds it.

| Pin | Runs or returns |
| --- | --- |
| Started | Once when the input becomes active. |
| Held | Every tick while active, including the first. |
| Released | Once when the input stops. Connect it to stop movement. |
| Value | True or false for an action; a number or Vector2 for an axis. |
| Held Seconds | How long the current press has lasted. |
| Last Held Seconds | How long the last press lasted. |

When several controls are active at once, an action stays held until all are released, and axis values add up. A quick tap between two ticks still runs both **Started** and **Released**.

### How controls combine

- **1D axes** add their controls and clamp the total to -1 to 1.
- **2D axes** add their controls and clamp the total to a length of 1, so moving diagonally is as fast as moving straight: <kbd>W</kbd> and <kbd>D</kbd> together give X 0.71 and Y 0.71, not 1 and 1. Keys and a stick on the same axis are added first, then clamped: <kbd>D</kbd> with the stick half up gives X 0.89 and Y 0.45.
- **Mouse movement** adds to that total and is not clamped: an axis with **Right Stick X** and **Mouse X** at a **Scale** of 0.2 reads 9 in a tick with the stick pushed fully right and the mouse moved 40 pixels right. Give the mouse an axis of its own unless you want the two added.
- **Stick dead zone:** on a 2D axis, a gamepad stick bound with both of its axes, one to X and one to Y as the **Left Stick** and **Right Stick** presets do, applies its **Dead Zone** to how far the stick is pushed in any direction, not to each axis on its own. A small diagonal push moves, and a push mostly to the right with a little up keeps its upward part. Past the dead zone the value rises smoothly from 0 to 1 at full tilt. If the two controls have different dead zones, the larger is used. On a 1D axis, or for a stick axis bound without its partner, the dead zone applies to that axis alone, as it always does for a trigger.
- **Modifiers:** a control that needs no modifier stands aside while you hold a modifier that another control on the same key needs. With **Walk** on <kbd>W</kbd> and **Sprint** on <kbd>Shift</kbd>+<kbd>W</kbd>, holding <kbd>W</kbd> walks; pressing <kbd>Shift</kbd> runs Walk's **Released** and Sprint's **Started** in the same tick, and letting go of <kbd>Shift</kbd> switches back the same way. Pressing <kbd>Shift</kbd> first and then <kbd>W</kbd> only sprints. Holding <kbd>Shift</kbd> with <kbd>Space</kbd> still jumps, as long as nothing uses <kbd>Shift</kbd>+<kbd>Space</kbd>. The same goes for a control that needs some of the held modifiers but not all: with <kbd>Shift</kbd>+<kbd>W</kbd> and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> both bound, holding all three keys runs only the second.
- The modifier rule looks at every Input Action and Input Axis in the game, including controls added or removed while it runs, and at axes as well as actions: if **Move** uses <kbd>W</kbd> and **Dash** uses <kbd>Shift</kbd>+<kbd>W</kbd>, holding <kbd>Shift</kbd> stops <kbd>W</kbd> from moving. Modifiers are <kbd>Shift</kbd>, <kbd>Ctrl</kbd>, <kbd>Alt</kbd> and <kbd>Command</kbd> or <kbd>Windows</kbd>, on either side of the keyboard.

When [Set Game Paused](../scripting/class/set-game-paused.md) pauses the game, every held input runs **Released** in the objects that the pause stops, and one still held as the game resumes counts there only once it is pressed again.

When the game's window loses focus or goes to the background, every held key, button, touch, stick and trigger runs **Released**. A gamepad button you are still holding when you come back counts again only after you let it go; a stick or a trigger bound as an axis, once it returns to rest or moves well away from where it was. When a published game resumes after a pause that kept its window in front, such as the console's `pause`, a stick or trigger axis you are holding moves the game again straight away, while a held button, like a held key, counts again only after you press it again. On a Mac, releasing Command also releases the other keys held with it, because macOS does not report their release while Command is down.

Input events work in the event graphs of classes that tick, such as Actors. They do not work in functions or Animation Graphs.

To read an input from anywhere else, such as [Event Tick](../scripting/class/event-tick.md) or a function, poll it: [Is Input Action Held](../scripting/class/is-input-action-held.md) returns whether an action is held, and [Get Input Axis Value](../scripting/class/get-input-axis-value.md) returns an axis's value. Both read the input the events run with in the same tick, by the same rules, so a polled action is held from the tick **Started** runs until the tick **Released** runs, and both read nothing while the game is paused for an object that does not tick on pause.

## Respond to input in code

A [Code](../scripting/code.md) class binds an Input Action or Input Axis with `Engine.Input.bindAction` or `bindAxis`, whose `started`, `held` and `released` handlers run exactly when the event's pins would, and reads any input with `Engine.Input.getActionValue`, `getAxisValue` and `isKeyDown`. Any key, gamepad and touch events bind the same way. See [Input in code](../scripting/code.md#input-in-code).

## More input nodes

| Node | Use |
| --- | --- |
| [Event On Any Key Pressed](../scripting/class/event-on-any-key-pressed.md) | Runs for every newly pressed key, button, trigger or stick. |
| [Get Cursor Position](../scripting/class/get-cursor-position.md) | The pointer position on the game view. |
| [Project Cursor to Scene](../scripting/class/project-cursor-to-scene.md) | What is under the pointer in the world. |
| [Project World to Screen](../scripting/class/project-world-to-screen.md), [Deproject Screen to World](../scripting/class/deproject-screen-to-world.md) | Where a world point shows on the game view, and the ray from the camera through a point on it. |
| [Show Cursor](../scripting/class/show-cursor.md), [Hide Cursor](../scripting/class/hide-cursor.md) | Show or hide the pointer over the game view. |
| [Set Mouse Lock](../scripting/class/set-mouse-lock.md), [Is Mouse Locked](../scripting/class/is-mouse-locked.md) | [Lock](#mouse-lock) the mouse to the game view or keep it free, and read whether it is locked. |
| [Set Gamepad Rumble](../scripting/class/set-gamepad-rumble.md) | Vibrates a gamepad. |
| [Vibrate Device](../scripting/class/vibrate-device.md) | Vibrates an Android phone or tablet. iPhone and iPad browsers cannot vibrate. |
| [Event On Gamepad Connected](../scripting/class/event-on-gamepad-connected.md), [Event On Gamepad Disconnected](../scripting/class/event-on-gamepad-disconnected.md) | Run when a pad appears or goes away. |

Menus in Scene Layers can also be driven by your inputs: **Project Settings > Focus Navigation** picks the Input assets that move focus between buttons.

## Mouse movement

A **Mouse Axis** control on an Input Axis reads how far the mouse moved: **Mouse X** to the right and **Mouse Y** up are positive. [Mouse look](mouse-look.md) builds a third-person camera with it.

- The value is the pixels the mouse moved since the last tick, times **Scale** and **Sensitivity**, and zero in a tick it did not move. A **Scale** of 0.2 on **Mouse X** gives a fifth of a degree per pixel to a camera that turns by the value.
- It is a movement, not a rate, so do not multiply it by **Delta Seconds**: the same travel of the mouse then turns a camera as far at 30 frames a second as at 120. A stick is a rate: multiply its value by a speed and **Delta Seconds**, on an axis of its own.
- Read it in [Event Tick](../scripting/class/event-tick.md) or its own event, once a tick. [Event Physics Tick](../scripting/class/event-physics-tick.md) can run several times in one frame, or not at all, and would count a movement as often as it runs.
- It is not limited to -1 to 1, and has no **Dead Zone**.
- **Started**, **Held** and **Released** follow the movement: **Held** runs in every tick the mouse moves, and **Released** in the first tick it does not.
- [Event On Any Key Pressed](../scripting/class/event-on-any-key-pressed.md) does not run for it, and an Input Action cannot use it.

### Mouse lock

A camera that follows the mouse needs it to go on past the edge of the screen. So a game that has a **Mouse Axis** control locks the mouse to its view while the cursor is hidden, as it is until [Show Cursor](../scripting/class/show-cursor.md):

- The first press of a mouse button on the game view locks it. The game gets that press too. A press on a Scene Layer control, such as a 2D Button, does not lock.
- While it is locked there is no cursor, the movement keeps coming however far the mouse goes, and nothing outside the game gets it. Mouse buttons work as usual. Scene Layer controls get no mouse at all, since it points at nothing.
- <kbd>Esc</kbd> lets the mouse go, in every browser, and the next press on the view locks it again. The browser usually keeps that <kbd>Esc</kbd> from the game, so to open a pause menu with it, watch [Is Mouse Locked](../scripting/class/is-mouse-locked.md) go from true to false.
- It is also let go when the game shows the cursor, when [Set Input Mode](../scripting/class/set-input-mode.md) gives input to **Layers Only**, when Play is paused, stops, or stops at a breakpoint or an error, when the game's window loses focus or goes to the background, and while the console's free camera is on. After **Show Cursor** or **Layers Only** it locks again when the game hides the cursor or takes input back, or, where the browser asks for a press, at the next one. [Set Game Paused](../scripting/class/set-game-paused.md) alone keeps it.
- Scripts read the cursor where it was when the lock began: [Get Cursor Position](../scripting/class/get-cursor-position.md) stays there, and so does the left mouse button's [touch](#touch), whose **Delta** is zero. To find what is in the middle of the view, use [Deproject Screen to World](../scripting/class/deproject-screen-to-world.md) with half of [Get Viewport Size](../scripting/class/get-viewport-size.md).
- [Set Mouse Lock](../scripting/class/set-mouse-lock.md) asks for the lock from a graph, such as when the player presses **Start**, in a game without a **Mouse Axis** control too. Turned off, it keeps the mouse free in a game that hides the cursor.

While the mouse is not locked, **Mouse X** and **Mouse Y** report how far it moves over the game view, and past its edge while a button is held. A game without a **Mouse Axis** control never locks the mouse unless it asks with **Set Mouse Lock**.

| Where the game runs | Mouse X and Mouse Y |
| --- | --- |
| Desktop browsers, Preview Build and packaged desktop games | The mouse or trackpad, which locks. |
| **Play** and **Simulate** in the editor | The same. <kbd>Esc</kbd> lets a locked mouse go, and pressed again it stops the game. |
| iPhone and iPad | A mouse or trackpad attached to an iPad, over the game view. Where the browser cannot lock the mouse, as on iPad today, the movement ends at the edge of the screen. |
| Android | An attached mouse, which locks where the browser can. |
| Fingers and pens, anywhere | Always zero. Look with a [2D Joystick](../components/2d-joystick.md) or the **Two-Finger Drag** [gesture](#gestures) instead. |

## Input mode

[Set Input Mode](../scripting/class/set-input-mode.md) decides who receives input, and [Get Input Mode](../scripting/class/get-input-mode.md) reads it:

- **Scene & Layers**: everything, as at the start of Play.
- **Scene Only**: Scene Layer controls (buttons, form controls, scroll boxes, joysticks, focus) take no taps, keys or focus, though they still draw. Every script, Scene Layer scripts included, keeps its input.
- **Layers Only**: Scene Layers alone, such as a pause menu. Everything else stops receiving input: its input events stop, after one **Released** for anything held and a cancelled **Event On Touch Ended** for each finger, and polling nodes such as [Is Input Action Held](../scripting/class/is-input-action-held.md), axes, sticks and [Get Device Motion](../scripting/class/get-device-motion.md) return resting values.

When input comes back, anything still held then, whether it was pressed before the switch or during it, does not exist for the side that regains input until it is released: no press, no hold and no release. Only a fresh press counts, and other keys, buttons and fingers work as usual meanwhile. A finger held across the switch starts no touch, tap, swipe, pinch, joystick or button press; a second finger is the only one that side sees. Gamepads that connected or disconnected meanwhile are reported once, as they stand when input comes back; one that came and went reports nothing.

The mode lasts for the whole Play session, across [Change Scene](../scripting/class/change-scene.md), and every Play session starts in **Scene & Layers**. The editor's own keys, such as **Escape** to stop Play, work in every mode.

## Touch

The touch nodes see every finger on the game view, plus pen tips and the left mouse button, so a touch game also works with a mouse. Each touch has a **Finger** number: the lowest number not in use when it begins, starting at 0. It keeps that number until it ends.

| Node | Use |
| --- | --- |
| [Event On Touch Began](../scripting/class/event-on-touch-began.md), [Event On Touch Moved](../scripting/class/event-on-touch-moved.md), [Event On Touch Ended](../scripting/class/event-on-touch-ended.md) | Run once for each touch that begins, moves or ends in a tick. |
| [Get Touch Count](../scripting/class/get-touch-count.md), [Get Touch](../scripting/class/get-touch.md) | Read every touch this tick, lowest finger first. |
| [Find Touch](../scripting/class/find-touch.md) | Read the touch with a given finger number, to follow one finger. |
| [Project Touch to Scene](../scripting/class/project-touch-to-scene.md) | What is under a touch in the world. |

Each node also returns the whole touch as a **Touch** structure:

| Field | Description |
| --- | --- |
| Finger | The touch's finger number. |
| Position | Where the touch is, in pixels from the top-left corner of the game view. |
| Delta | How far it moved this tick, in pixels. |
| Velocity | How fast it moves, in pixels per second, smoothed over the last few ticks. On **Event On Touch Ended** it is the speed of a flick. |
| Start Position | Where it began. |
| Pressure | From 0 to 1. A pen reports how hard it presses; fingers and mice without pressure report 0.5. |
| Phase | **Began**, **Moved**, **Stationary**, **Ended** or **Cancelled** this tick. |
| Type | **Finger**, **Pen** or **Mouse**. |

A touch that ends is still listed for that one tick, with its **Phase** set to **Ended**, or **Cancelled** when the device or a 2D Scroll Box took it over. Touches on a 2D Joystick or a Scene Layer control such as a 2D Slider are left to that control and never appear in the touch nodes.

### Gestures

Haptic recognizes common gestures from the touches. Bind them like any other control: in an Input Action or Input Axis, choose **Add Control > Touch** and pick one from the **Gestures** group. One input can take a gesture and a key together, such as **Swipe Up** and <kbd>Space</kbd> on a Jump action.

| Control | Active | Value |
| --- | --- | --- |
| Tap | For one frame, when a finger lifts within half a second without moving more than 8 pixels. | 1 |
| Double Tap | For one frame, on a second tap within 0.3 seconds and 32 pixels of the first. The second tap is also a **Tap**. | 1 |
| Long Press | From when a finger has stayed down half a second without moving more than 8 pixels, until it lifts or another finger touches the screen. | 1 |
| Swipe Up, Swipe Down, Swipe Left, Swipe Right | For one frame, when a finger lifts at least 48 pixels from where it began, within half a second. The direction is the one it moved most in. | 1 |
| Pinch | While two fingers spread apart or close in. | How much farther apart they are than last tick: 0.1 means 10% farther, and closing in is negative. |
| Two-Finger Rotate | While two fingers turn around each other. | The turn this tick in radians; clockwise is positive. |
| Two-Finger Drag X, Two-Finger Drag Y | While two fingers move together. | The movement this tick, as a fraction of the shorter side of the game view. Right and up are positive. |

- Tap, Double Tap, Long Press and the swipes count only for a finger that was alone on the screen, so two fingers never tap or swipe.
- Gestures are timed in real time, so they behave the same while the game slows down or pauses time with time dilation.
- Pinch, Two-Finger Rotate and Two-Finger Drag follow the two lowest-numbered fingers, from the tick both are down.
- Pinch, Two-Finger Rotate and Two-Finger Drag give small values per tick. Bind them in an Input Axis, and use the control's **Scale** or **Sensitivity** to turn them into the speed your game needs. An Input Action needs more than 0.5 in one tick, which they hardly ever reach.
- For the speed of a swipe, read **Velocity** from [Event On Touch Ended](../scripting/class/event-on-touch-ended.md).

## Motion

Phones and tablets can be steered by tilting them. In an Input Action or Input Axis, choose **Add Control > Touch** and pick one from the **Motion** group:

| Control | Value |
| --- | --- |
| Tilt X, Tilt Y | From the calibrated pose, -1 to 1: X is positive when the right side tips down, Y when the top edge tips away. 30° is a full 1. |
| Shake | Active for one tick when the device is shaken firmly, at most once every 0.75 seconds. |

Bind **Tilt X** and **Tilt Y** to the X and Y of a 2D Input Axis to steer with tilt, alongside a stick or keys.

| Node | Use |
| --- | --- |
| [Get Device Motion](../scripting/class/get-device-motion.md) | The tilt, acceleration and rotation rate. |
| [Calibrate Tilt](../scripting/class/calibrate-tilt.md) | Make the current pose zero tilt, so players can hold the device at any angle. |

- Tilt starts from the device lying flat until the game calibrates it, and follows the screen when it turns to landscape.
- The motion sensors stay off until the game uses a motion control or node. Some browsers, such as those on iPhone and iPad and recent Chrome, start them only at the player's next tap or key press, and may ask the player to allow motion then; if they refuse, tilt stays at zero.
- Computers have no motion sensors, so motion stays at zero there. Test motion on a phone or tablet.

## In this section

- [Mouse look](mouse-look.md): turn a third-person camera with the mouse.
- [Rebinding](rebinding.md): let players change their controls at runtime.
