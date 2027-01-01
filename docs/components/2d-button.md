---
component: 2DButtonComponent
---

# 2D Button

Makes an actor react to taps, clicks, hover and keyboard or gamepad focus.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Input > 2D Button**. You can also place a ready-made actor from **Place Actors > Common > 2D Button**.

What a button takes taps on depends on what it holds and where it sits:

- **A button that holds something** (a label, an icon, a box), as child components or child actors, is an element of its own: it takes taps on its whole rectangle, which is its content plus its **Content Padding** unless something else sizes it. So does an empty button in a layout box once it has a Material, Content Padding, **Size Limits** or slot settings, or when the box stretches it (a [2D Size Box](2d-size-box.md), [2D Safe Area](2d-safe-area.md) or [2D Grid Panel](2d-grid-panel.md)).
- **Any other button** makes a visual its tap area: a [2D Texture](2d-texture.md), [2D Material](2d-material.md), [2D Panel](2d-panel.md), [2D Text](2d-text.md) or [2D Rich Text](2d-rich-text.md) on the same actor, or on the parent actor when the button sits on a child that draws nothing itself. An actor's only button covers everything the actor draws.
- **With no visual**, a button covers a rectangle that draws nothing but can still be selected in the viewport: a 100 × 100 pixel square at the top of the layer, its content and **Content Padding** when placed inside another element. A placed one that holds nothing and has no Content Padding is 0 × 0 and takes no taps; the viewport still shows its outline and lets you select it as a small square where it sits.

With no Materials, a button draws nothing itself. Give it one for its states (below) and it draws its own rectangle.

To build a menu in one Class, add a [2D Vertical Box](2d-vertical-box.md), a 2D Button in it for each entry, and a 2D Text in each button. Each button is then laid out, drawn, tapped and focused on its own.

## Settings

| Setting | Description |
| --- | --- |
| Normal Material | The User Interface [Material](../assets/material.md) the button draws while it is in no other state. Empty for none (the default). |
| Hovered Material | Drawn while the pointer is over the button. Empty draws the Normal Material. |
| Pressed Material | Drawn while the button is held down. Empty draws the Normal Material. |
| Disabled Material | Drawn while **Is Enabled** is off. Empty draws the Normal Material. |
| Focused Material | Drawn while the button has keyboard or gamepad focus. Empty draws the Normal Material. |
| Is Enabled | Off, the button takes no clicks, hover or focus, and draws its Disabled Material. Everything it holds is off with it ([below](#is-enabled)). Default on. |
| Focus Enabled | Lets keyboard and gamepad navigation reach this button. Default on. |
| Initial Focus | Gives this button focus when the layer becomes active. Default off. |
| Focus Up, Focus Down, Focus Left, Focus Right | Which element receives focus in that direction. Automatic picks the nearest one. Or pick another focus target in the layer. A chosen target that is hidden or disabled stops navigation. |
| Hit Test | Block (default) takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. Ignore lets it pass without counting. |
| Opacity | Fades the button and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## States

A button is always in one state, and draws that state's Material:

1. **Disabled** while Is Enabled is off, its own or that of a button that holds it.
2. **Pressed** while a mouse button or finger holds it down, or while the focus Activate input (<kbd>Enter</kbd>, <kbd>Space</kbd>, the bottom face button or the project's Activate Input) holds it down while it has focus.
3. **Hovered** while the pointer is over it. On a touch screen that is only while a finger presses it.
4. **Focused** while it has keyboard or gamepad focus.
5. **Normal** otherwise.

The first that applies wins: a button that is hovered and focused draws its Hovered Material. A state with no Material draws the Normal Material, and with no Normal Material either the button draws nothing in that state.

- The button draws its laid-out rectangle, the same one its taps use, behind the elements it holds. Beside another visual on the same actor (a 2D Panel, say), it draws in component order with it.
- A button whose actor only makes its parent clickable never draws a Material.
- A button placed inside another element is the size of its label plus its Content Padding, so a button with a Normal Material and a text child shows a colored rectangle hugging the text.
- The editor shows the Normal Material, or the Disabled Material while the button is off. The other states show only in Play.
- A finger reaches at least 44 points on screen across, so a smaller button takes taps a little outside its rectangle too. A mouse or pen has to be on the button.
- A press ends when the pointer or the Activate input is released or cancelled, when the button is turned off or hidden, and when focus moves away from a button the Activate input holds. A press ended any way but a release over the button (or, for the Activate input, a release while it still has focus) runs On Press End but no On Click.

### Is Enabled

With **Is Enabled** off, the button:

- runs no On Mouse Enter, On Mouse Leave, On Press Start, On Press End or On Click;
- cannot take focus: navigation skips it, and it loses focus if it had it;
- reads false for **Hovered** and **Pressed**, and draws its Disabled Material (or the Normal Material);
- still blocks taps from reaching what is behind it while its Hit Test is Block, as a disabled button does in Unreal; inside another button, a tap on it goes to that button. With Pass Through or Ignore, taps go on as usual;
- keeps its place in the layout, and the elements it holds still draw.

A script that turns it off while it is held ends the press without On Click.

Everything the button holds is off with it, as in Unreal: other 2D Buttons, form controls, joysticks and Scroll Boxes, as child components or on its child actors, at any depth.

- They take no clicks, drags or scrolling, and no focus: navigation skips them, and one that has the focus loses it.
- Buttons and form controls show their **Disabled Material**, where they have one.
- Their own **Is Enabled** or **Enabled** keeps its value, so they work again as soon as the button is on. The focus does not come back by itself: call **Set Focus**.
- An image or panel with an empty button on it, or beside it on the same actor, is a button too, so what the image or panel holds is off with that button. A button alone on a child actor only makes its parent clickable: turning it off changes nothing else there.
- To stop only the taps on a window's background, without turning off what the window holds, put the empty button on a child actor of its own and turn that one off. The panel is then no button itself and no longer centres what it holds, so set the alignment of that. Or leave the button on and set its **Hit Test** to Ignore, which also lets the taps through to what is behind the window.

## Notes

- Scene Layers only.
- In a Scene Layer Actor class, the button adds [Event On Click](../scripting/class/event-on-click.md), [Event On Press Start](../scripting/class/event-on-press-start.md), [Event On Press End](../scripting/class/event-on-press-end.md), [Event On Mouse Enter](../scripting/class/event-on-mouse-enter.md) and [Event On Mouse Leave](../scripting/class/event-on-mouse-leave.md). They fire for mouse and touch, and On Press Start, On Press End and On Click also for the Activate input on a focused button.
- Releasing always runs On Press End. On Click runs only when the pointer is still over the button at release.
- Each finger, mouse or pen is tracked on its own, so several buttons can be held at once (a move button and a jump button, say), and lifting one finger ends only its own press. When several fingers hold the same button, it stays pressed until the last one lifts: On Press Start runs on the first finger, and On Press End and On Click run once, on the last, with On Click only if that finger is still over the button. **Hovered** and **Pressed** are on while any pointer hovers or holds it.
- Pressing a button also gives it focus, and it keeps it: <kbd>Space</kbd> or <kbd>Enter</kbd> then clicks it again. See [Keyboard and gamepad focus](../scenes/scene-layers.md#keyboard-and-gamepad-focus).
- Focus adds [Event On Focus Enter](../scripting/class/event-on-focus-enter.md), [Event On Focus Leave](../scripting/class/event-on-focus-leave.md) and [Event On Focus Activate](../scripting/class/event-on-focus-activate.md), the read-only **Focused** variable, and the **Set Focus** and **Clear Focus** functions. Set Focus in On Press End or On Focus Leave wins over the move that ran the event.
- The read-only **Hovered** and **Pressed** variables say whether the pointer is over the button and whether it is held down, by the pointer or the Activate input. **Is Enabled** and each state's Material are variables too, so a graph can turn the button off or change how it looks.
- The Hit Test value is also a variable, so a graph can change it. An actor with several buttons gets one set of events per button.
- Navigation keys and inputs are set in **Project Settings > Focus Navigation**.
- A label added as a child actor is centred in the button by default, its alignment and slot Padding placing it, and keeps its letters' size however the button is resized. To add one, select the button actor and open **Place Actors** (its title reads **Place In** and the button's name), then pick **2D Text**. This works for an actor whose only visual is the button, a 2D Panel and a button, and an image button: a [2D Texture](2d-texture.md) or [2D Material](2d-material.md) with a button, whose label is centred on the image. A button with a 2D Text or 2D Rich Text on its actor (the text is already its label), or one that only makes its parent clickable, is no place target.
- Several child actors of a button share its one cell: each is placed by its own alignment over the whole button, so with the default centring they overlap. Put them in a [2D Horizontal Box](2d-horizontal-box.md) or [2D Vertical Box](2d-vertical-box.md) inside the button to line them up.
- A button placed inside another element (in a box, say) has no size of its own, as in Unreal: it is its label plus its **Content Padding**, so it grows and shrinks with the label, also when a script changes the text. Its slot's Fill alignment, its cell and its **Size Limits** can make it larger or smaller; for a fixed size set **Min Width** and **Max Width** (and the heights), or put it in a [2D Size Box](2d-size-box.md). A label wider than that size wraps inside it ([Size, size limits and Size to Content](../scenes/scene-layers.md#size-size-limits-and-size-to-content)).
- A free button, at the top of the layer, keeps its own **Size**. A new one starts with **Size to Content** on, so it still grows and shrinks with its label and Content Padding; until it holds something it keeps its own size, and a **Size** typed on an empty button lasts only until then, as the Size row's tooltip says. Turn it off to give it a fixed **Size**.
- A 2D Panel with an empty button on or beside it is a button too: what it holds is centred, and a placed actor with the two is its content as well. An actor with only a button under a parent that draws something is not placed: while it holds nothing it makes that parent clickable, and with a label actor in it, it is a button of its own over the parent.
- **Clipping** in the **Layout** section of its card decides whether child actors that run past its edges are drawn there: **Clip** cuts them off at its rectangle, **Allow Overflow** lets them show, and **Inherit** (default) does what the container holding it does ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Focus Target](2d-focus-target.md)
- [2D Texture](2d-texture.md)
