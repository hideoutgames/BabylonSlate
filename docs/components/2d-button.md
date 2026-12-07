---
component: 2DButtonComponent
---

# 2D Button

Makes an actor react to taps, clicks, hover and keyboard or gamepad focus.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Input > 2D Button**. You can also place a ready-made actor from **Place Actors > Input > 2D Button**.

A button draws nothing itself. It uses the actor's visual as its tap area: a [2D Texture](2d-texture.md), [2D Material](2d-material.md), [2D Panel](2d-panel.md), [2D Text](2d-text.md) or [2D Rich Text](2d-rich-text.md) on the same actor, or on the parent actor when the button sits on a child. With no visual, it covers a 100 × 100 pixel square that draws nothing but can still be selected in the viewport.

## Settings

| Setting | Description |
| --- | --- |
| Focus Enabled | Lets keyboard and gamepad navigation reach this button. Default on. |
| Initial Focus | Gives this button focus when the layer becomes active. Default off. |
| Focus Up, Focus Down, Focus Left, Focus Right | Which element receives focus in that direction. Automatic picks the nearest one. Or pick another focus target in the layer. A chosen target that is hidden or disabled stops navigation. |
| Hit Test | Block (default) takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. Ignore lets it pass without counting. |
| Opacity | Fades the button and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- In a Scene Layer Actor class, the button adds [Event On Click](../scripting/class/event-on-click.md), [Event On Press Start](../scripting/class/event-on-press-start.md), [Event On Press End](../scripting/class/event-on-press-end.md), [Event On Mouse Enter](../scripting/class/event-on-mouse-enter.md) and [Event On Mouse Leave](../scripting/class/event-on-mouse-leave.md). They fire for mouse and touch.
- Releasing always runs On Press End. On Click runs only when the pointer is still over the button at release.
- Pressing a button also gives it focus.
- Focus adds [Event On Focus Enter](../scripting/class/event-on-focus-enter.md), [Event On Focus Leave](../scripting/class/event-on-focus-leave.md) and [Event On Focus Activate](../scripting/class/event-on-focus-activate.md), the read-only **Focused** variable, and the **Set Focus** and **Clear Focus** functions.
- The Hit Test value is also a variable, so a graph can change it. An actor with several buttons gets one set of events per button.
- Navigation keys and inputs are set in **Project Settings > Focus Navigation**.
- A label added as a child actor is centred in the button by default, its alignment and slot Padding placing it, and keeps its letters' size however the button is resized. A new button starts with **Size To Content** on, so it grows and shrinks with its label and Padding; until it holds something it keeps its own size. Turn it off to give the button a fixed **Size**: a label wider than the button then wraps inside it ([Elements inside elements](../scenes/scene-layers.md#size-size-limits-and-size-to-content)). An actor with a 2D Panel and a button is a button too: its children are centred. An actor with only a button under a parent that draws something just makes that parent clickable and is not placed.
- **Clipping** in the **Layout** section of its card decides whether child actors that run past its edges are drawn there: **Clip** cuts them off at its rectangle, **Allow Overflow** lets them show, and **Inherit** (default) does what the container holding it does ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Focus Target](2d-focus-target.md)
- [2D Texture](2d-texture.md)
