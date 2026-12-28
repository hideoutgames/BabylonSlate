# Component Members

What a [Code](code.md) class has on a reference to each engine component: every variable its **Get** and **Set** nodes have, and every function its **Call** nodes run. [Components in code](code.md#components-in-code) explains how to get a reference and what the members do.

**In graphs** is the name nodes show, and **In code** the member. A function takes the node's inputs in order and returns its output, or an object with a field per output.

Every component also has the functions that act on any component, such as `setVisibility` and `getComponentRelativeLocation`: those [Engine Functions](engine-functions.md) marks as members of ActorComponent.

This page is generated from the engine's nodes, so it always matches the engine.

## 2D Background Blur

Class: `BackgroundBlur2DComponent`. See [2D Background Blur](../components/2d-background-blur.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Hit Test | `hitTest` | `String` |
| Blur Strength | `blurStrength` | `Float` |
| Corner Radius | `cornerRadius` | `Float` |

## 2D Button

Class: `Button2DComponent`. See [2D Button](../components/2d-button.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Hit Test | `hitTest` | `String` |
| Is Enabled | `isEnabled` | `Bool` |
| Hovered | `hovered` | `Bool`, read-only |
| Pressed | `pressed` | `Bool`, read-only |
| Normal Material | `normalMaterial` | `Asset<Material>` |
| Hovered Material | `hoveredMaterial` | `Asset<Material>` |
| Pressed Material | `pressedMaterial` | `Asset<Material>` |
| Disabled Material | `disabledMaterial` | `Asset<Material>` |
| Focused Material | `focusedMaterial` | `Asset<Material>` |

## 2D Checkbox

Class: `Checkbox2DComponent`. See [2D Checkbox](../components/2d-checkbox.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Checked | `checked` | `Bool` |
| Set Checked | `setChecked(checked: Bool)` | `Bool` |

## 2D Dropdown

Class: `Dropdown2DComponent`. See [2D Dropdown](../components/2d-dropdown.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Font Size | `fontSize` | `Float` |
| Text Color | `textColor` | `String` |
| Options | `options` | `String[]` |
| Selected Index | `selectedIndex` | `Int` |
| Set Selected Index | `setSelectedIndex(index: Int)` | `Bool` |

## 2D Focus Target

Class: `FocusTarget2DComponent`. See [2D Focus Target](../components/2d-focus-target.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |

## 2D Grid Panel

Class: `GridPanel2DComponent`. See [2D Grid Panel](../components/2d-grid-panel.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Column Fill | `columnFill` | `Float[]` |
| Row Fill | `rowFill` | `Float[]` |

## 2D Horizontal Box

Class: `HorizontalBox2DComponent`. See [2D Horizontal Box](../components/2d-horizontal-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Joystick

Class: `Joystick2DComponent`. See [2D Joystick](../components/2d-joystick.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Dead Zone | `deadZone` | `Float` |
| Joystick Material | `joystickMaterial` | `Asset<Material>` |
| Background Radius | `backgroundRadius` | `Float` |
| Joystick Radius | `joystickRadius` | `Float` |
| Horizontal Axis | `horizontalAxis` | `String` |
| Vertical Axis | `verticalAxis` | `String` |
| Movement Vector 2D | `movementVector2d` | `Vector2`, read-only |

## 2D Light

Class: `Light2DComponent`. See [2D Light](../components/light-2d.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Cast Shadows | `castShadows` | `Bool` |
| Color | `color` | `Color` |
| Intensity | `intensity` | `Float` |
| Kind | `kind` | `String` |
| Inner Angle | `innerAngle` | `Float` |
| Outer Angle | `outerAngle` | `Float` |
| Radius | `radius` | `Float` |
| Inner Radius | `innerRadius` | `Float` |

## 2D Mask

Class: `Mask2DComponent`. See [2D Mask](../components/2d-mask.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Mask Panel

Class: `MaskPanel2DComponent`. See [2D Mask Panel](../components/2d-mask-panel.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Material

Class: `Material2DComponent`. See [2D Material](../components/2d-material.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Hit Test | `hitTest` | `String` |
| Material | `material` | `Asset<Material>` |

## 2D Named Slot

Class: `NamedSlot2DComponent`. See [2D Named Slot](../components/2d-named-slot.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Slot Name | `slotName` | `String`, read-only |

## 2D Numeric Input

Class: `NumericInput2DComponent`. See [2D Numeric Input](../components/2d-numeric-input.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Minimum | `minimum` | `Float` |
| Maximum | `maximum` | `Float` |
| Step | `step` | `Float` |
| Value | `value` | `Float` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Value | `setValue(value: Float)` | `Bool` |
| Increment | `increment(delta: Float)` | `Bool` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Read Only | `readOnly` | `Bool` |
| Font Size | `fontSize` | `Float` |
| Text Color | `textColor` | `String` |

## 2D Overlay Box

Class: `OverlayBox2DComponent`. See [2D Overlay Box](../components/2d-overlay-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Painter

Class: `Painter2DComponent`. See [2D Painter](../components/2d-painter.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Pixels per Unit | `pixelsPerUnit` | `Float` |
| Clear Each Frame | `clearEachFrame` | `Bool` |
| Fill | `fill` | `Bool` |
| Stroke | `stroke` | `Bool` |
| Fill Color | `fillColor` | `Color` |
| Stroke Color | `strokeColor` | `Color` |
| Stroke Width | `strokeWidth` | `Float` |
| Line Cap | `lineCap` | `String` |
| Line Join | `lineJoin` | `String` |
| Fill Rule | `fillRule` | `String` |
| Hit Test | `hitTest` | `String` |
| Clear | `clear()` | `Bool` |
| Draw Line | `drawLine(start: Vector2, end: Vector2)` | `Bool` |
| Draw Polyline | `drawPolyline(points: Vector2[])` | `Bool` |
| Draw Polygon | `drawPolygon(points: Vector2[])` | `Bool` |
| Draw Rectangle | `drawRectangle(center: Vector2, size: Vector2)` | `Bool` |
| Draw Circle | `drawCircle(center: Vector2, radius: Float)` | `Bool` |
| Draw Ellipse | `drawEllipse(center: Vector2, radius: Vector2)` | `Bool` |
| Begin Path | `beginPath()` | `Bool` |
| Move to | `moveTo(point: Vector2)` | `Bool` |
| Line to | `lineTo(point: Vector2)` | `Bool` |
| Quadratic Curve to | `quadraticCurveTo(control: Vector2, point: Vector2)` | `Bool` |
| Bezier Curve to | `bezierCurveTo(control1: Vector2, control2: Vector2, point: Vector2)` | `Bool` |
| Arc | `arc(center: Vector2, radius: Vector2, rotation: Float, startAngle: Float, endAngle: Float, anticlockwise: Bool)` | `Bool` |
| Close Path | `closePath()` | `Bool` |
| Fill Path | `fillPath()` | `Bool` |
| Stroke Path | `strokePath()` | `Bool` |
| Push Mask | `pushMask()` | `Bool` |
| Pop Mask | `popMask()` | `Bool` |
| Cut Out Path | `cutOutPath()` | `Bool` |

## 2D Panel

Class: `Panel2DComponent`. See [2D Panel](../components/2d-panel.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Hit Test | `hitTest` | `String` |
| Material | `material` | `Asset<Material>` |
| Texture | `texture` | `Asset<Texture>` |
| Source | `source` | `String` |
| Margin Left | `marginLeft` | `Float` |
| Margin Right | `marginRight` | `Float` |
| Margin Top | `marginTop` | `Float` |
| Margin Bottom | `marginBottom` | `Float` |

## 2D Progress Bar

Class: `ProgressBar2DComponent`. See [2D Progress Bar](../components/2d-progress-bar.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Minimum | `minimum` | `Float` |
| Maximum | `maximum` | `Float` |
| Step | `step` | `Float` |
| Value | `value` | `Float` |
| Orientation | `orientation` | `String` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Set Value | `setValue(value: Float)` | `Bool` |

## 2D Radio Button

Class: `RadioButton2DComponent`. See [2D Radio Button](../components/2d-radio-button.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Checked | `checked` | `Bool` |
| Set Checked | `setChecked(checked: Bool)` | `Bool` |
| Group | `group` | `String` |

## 2D Range Slider

Class: `RangeSlider2DComponent`. See [2D Range Slider](../components/2d-range-slider.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Minimum | `minimum` | `Float` |
| Maximum | `maximum` | `Float` |
| Step | `step` | `Float` |
| Orientation | `orientation` | `String` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Lower Value | `lowerValue` | `Float` |
| Upper Value | `upperValue` | `Float` |
| Set Range | `setRange(lowerValue: Float, upperValue: Float)` | `Bool` |

## 2D Rich Text

Class: `RichText2DComponent`. See [2D Rich Text](../components/2d-rich-text.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Text | `text` | `String` |
| Min Desired Width | `minDesiredWidth` | `Float` |
| Hit Test | `hitTest` | `String` |
| Size | `size` | `Float` |
| Color | `color` | `Color` |
| Font | `font` | `Asset<Font>` |
| Alignment | `alignment` | `String` |
| Set Text | `setText(text: String)` | `void` |
| Text Material | `textMaterial` | `Asset<Material>` |
| Material UV | `materialUv` | `String` |
| Renderer | `renderer` | `String` |
| Outline | `outline` | `Float` |
| Outline Color | `outlineColor` | `Color` |
| Vertical Alignment | `verticalAlignment` | `String` |
| Bold | `bold` | `Bool` |
| Italic | `italic` | `Bool` |
| Underline | `underline` | `Bool` |
| Wrap Width | `wrapWidth` | `Float` |
| Wrap Height | `wrapHeight` | `Float` |
| Auto Wrap Text | `autoWrapText` | `Bool` |
| Overflow Policy | `overflowPolicy` | `String` |
| Appear Modes | `appearModes` | `Text2DAppearMode[]` |
| Appear Transition | `appearTransition` | `Text2DAppearTransition` |
| Appear Interval | `appearInterval` | `Float` |
| Appear Duration | `appearDuration` | `Float` |
| Appear Start | `appearStart` | `Text2DAppearStart` |
| Appear Size to Revealed | `appearSizeToRevealed` | `Bool` |
| Appear Sound | `appearSound` | `Bool` |
| Appear Sound Asset | `appearSoundAsset` | `Asset<Audio>` |
| Appear Sound Play | `appearSoundPlay` | `Text2DAppearSoundPlay` |
| Appear Sound Offset | `appearSoundOffset` | `Float` |
| Appear Progress | `appearProgress` | `Float`, read-only |
| Is Revealed | `isRevealed` | `Bool`, read-only |
| Play | `play()` | `void` |
| Play From Start | `playFromStart()` | `void` |
| Play Reverse | `playReverse()` | `void` |
| Set Appear Hidden | `setAppearHidden()` | `void` |
| Set Appear Revealed | `setAppearRevealed()` | `void` |
| Refresh Text | `refreshText()` | `void` |

## 2D Safe Area

Class: `SafeArea2DComponent`. See [2D Safe Area](../components/2d-safe-area.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |
| Use Safe Area | `useSafeArea` | `Bool` |
| Safe Left | `safeLeft` | `Bool` |
| Safe Right | `safeRight` | `Bool` |
| Safe Top | `safeTop` | `Bool` |
| Safe Bottom | `safeBottom` | `Bool` |
| Inset Left | `insetLeft` | `Float` |
| Inset Right | `insetRight` | `Float` |
| Inset Top | `insetTop` | `Float` |
| Inset Bottom | `insetBottom` | `Float` |

## 2D Scale Box

Class: `ScaleBox2DComponent`. See [2D Scale Box](../components/2d-scale-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Stretch | `stretch` | `String` |
| Stretch Direction | `stretchDirection` | `String` |
| User Specified Scale | `userSpecifiedScale` | `Float` |

## 2D Scroll Box

Class: `ScrollBox2DComponent`. See [2D Scroll Box](../components/2d-scroll-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Tween Scroll Offset | `tweenScrollOffset(a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Size Box

Class: `SizeBox2DComponent`. See [2D Size Box](../components/2d-size-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Width Override | `widthOverride` | `Float` |
| Height Override | `heightOverride` | `Float` |
| Min Desired Width | `minDesiredWidth` | `Float` |
| Min Desired Height | `minDesiredHeight` | `Float` |
| Max Desired Width | `maxDesiredWidth` | `Float` |
| Max Desired Height | `maxDesiredHeight` | `Float` |
| Min Aspect Ratio | `minAspectRatio` | `Float` |
| Max Aspect Ratio | `maxAspectRatio` | `Float` |

## 2D Slider

Class: `Slider2DComponent`. See [2D Slider](../components/2d-slider.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Minimum | `minimum` | `Float` |
| Maximum | `maximum` | `Float` |
| Step | `step` | `Float` |
| Value | `value` | `Float` |
| Orientation | `orientation` | `String` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Value | `setValue(value: Float)` | `Bool` |
| Increment | `increment(delta: Float)` | `Bool` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |

## 2D Spacer

Class: `Spacer2DComponent`. See [2D Spacer](../components/2d-spacer.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Text

Class: `Text2DComponent`. See [2D Text](../components/2d-text.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Text | `text` | `String` |
| Min Desired Width | `minDesiredWidth` | `Float` |
| Hit Test | `hitTest` | `String` |
| Size | `size` | `Float` |
| Color | `color` | `Color` |
| Font | `font` | `Asset<Font>` |
| Alignment | `alignment` | `String` |
| Set Text | `setText(text: String)` | `void` |
| Text Material | `textMaterial` | `Asset<Material>` |
| Material UV | `materialUv` | `String` |
| Renderer | `renderer` | `String` |
| Outline | `outline` | `Float` |
| Outline Color | `outlineColor` | `Color` |
| Vertical Alignment | `verticalAlignment` | `String` |
| Bold | `bold` | `Bool` |
| Italic | `italic` | `Bool` |
| Underline | `underline` | `Bool` |
| Wrap Width | `wrapWidth` | `Float` |
| Wrap Height | `wrapHeight` | `Float` |
| Auto Wrap Text | `autoWrapText` | `Bool` |
| Overflow Policy | `overflowPolicy` | `String` |

## 2D Text Input

Class: `TextInput2DComponent`. See [2D Text Input](../components/2d-text-input.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Text | `text` | `String` |
| Placeholder | `placeholder` | `String` |
| Maximum Length | `maximumLength` | `Int` |
| Input Type | `inputType` | `String` |
| Read Only | `readOnly` | `Bool` |
| Font Size | `fontSize` | `Float` |
| Text Color | `textColor` | `String` |
| Set Text | `setText(text: String)` | `Bool` |
| Begin Editing | `beginEditing()` | `Bool` |
| End Editing | `endEditing()` | `void` |

## 2D Texture

Class: `Texture2DComponent`. See [2D Texture](../components/2d-texture.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Hit Test | `hitTest` | `String` |
| Texture | `texture` | `Asset<Texture>` |

## 2D Toggle

Class: `Toggle2DComponent`. See [2D Toggle](../components/2d-toggle.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Background Material | `backgroundMaterial` | `Asset<Material>` |
| Background Texture | `backgroundTexture` | `Asset<Texture>` |
| Track Material | `trackMaterial` | `Asset<Material>` |
| Track Texture | `trackTexture` | `Asset<Texture>` |
| Fill Material | `fillMaterial` | `Asset<Material>` |
| Fill Texture | `fillTexture` | `Asset<Texture>` |
| Thumb Material | `thumbMaterial` | `Asset<Material>` |
| Thumb Texture | `thumbTexture` | `Asset<Texture>` |
| Indicator Material | `indicatorMaterial` | `Asset<Material>` |
| Indicator Texture | `indicatorTexture` | `Asset<Texture>` |
| Focus Enabled | `focusEnabled` | `Bool` |
| Initial Focus | `initialFocus` | `Bool` |
| Focused | `focused` | `Bool`, read-only |
| Focus Up | `focusUp` | `String` |
| Focus Down | `focusDown` | `String` |
| Focus Left | `focusLeft` | `String` |
| Focus Right | `focusRight` | `String` |
| Set Focus | `setFocus()` | `Bool` |
| Clear Focus | `clearFocus()` | `void` |
| Checked | `checked` | `Bool` |
| Set Checked | `setChecked(checked: Bool)` | `Bool` |

## 2D Uniform Grid

Class: `UniformGrid2DComponent`. See [2D Uniform Grid](../components/2d-uniform-grid.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Min Desired Slot Width | `minDesiredSlotWidth` | `Float` |
| Min Desired Slot Height | `minDesiredSlotHeight` | `Float` |
| Slot Padding Left | `slotPaddingLeft` | `Float` |
| Slot Padding Top | `slotPaddingTop` | `Float` |
| Slot Padding Right | `slotPaddingRight` | `Float` |
| Slot Padding Bottom | `slotPaddingBottom` | `Float` |

## 2D Vertical Box

Class: `VerticalBox2DComponent`. See [2D Vertical Box](../components/2d-vertical-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |

## 2D Virtualized Grid

Class: `VirtualizedGrid2DComponent`. See [2D Virtualized Grid](../components/2d-virtualized-grid.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |
| Item Class | `itemClass` | `Class<SceneLayerActor>` |
| Item Count | `itemCount` | `Int` |
| Columns | `columns` | `Int` |
| Overscan | `overscan` | `Int` |
| Item Width | `itemWidth` | `Float` |
| Item Height | `itemHeight` | `Float` |

## 2D Virtualized List

Class: `VirtualizedList2DComponent`. See [2D Virtualized List](../components/2d-virtualized-list.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Scroll X | `scrollX` | `Float` |
| Scroll Y | `scrollY` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Scroll Axis | `scrollAxis` | `String` |
| Item Class | `itemClass` | `Class<SceneLayerActor>` |
| Item Count | `itemCount` | `Int` |
| Columns | `columns` | `Int` |
| Overscan | `overscan` | `Int` |
| Item Width | `itemWidth` | `Float` |
| Item Height | `itemHeight` | `Float` |

## 2D Wrap Box

Class: `WrapBox2DComponent`. See [2D Wrap Box](../components/2d-wrap-box.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Opacity | `opacity` | `Float` |
| Orientation | `orientation` | `String` |
| Gap | `gap` | `Float` |
| Padding Left | `paddingLeft` | `Float` |
| Padding Right | `paddingRight` | `Float` |
| Padding Top | `paddingTop` | `Float` |
| Padding Bottom | `paddingBottom` | `Float` |
| Width Mode | `widthMode` | `String` |
| Height Mode | `heightMode` | `String` |
| Line Gap | `lineGap` | `Float` |
| Wrap Size | `wrapSize` | `Float` |

## 3D Text

Class: `Text3DComponent`. See [3D Text](../components/text-3d.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Text | `text` | `String` |
| Size | `size` | `Float` |
| Color | `color` | `Color` |
| Font | `font` | `Asset<Font>` |
| Alignment | `alignment` | `String` |
| Set Text | `setText(text: String)` | `void` |

## Animation Graph

Class: `AnimationGraphComponent`. See [Animation Graph](../components/animation-graph.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Get Anim Graph Variable | `getAnimGraphVariable(name: String)` | `any` |
| Set Anim Graph Variable | `setAnimGraphVariable(name: String, value: any)` | `void` |
| Get Current State | `getCurrentState()` | `{ name: String, id: String }` |
| Jump to State | `jumpToState(state: String)` | `void` |
| Stop Slot Animation | `stopSlotAnimation(slotName?: String, blendOutTime?: Float)` | `void` |
| Is Slot Active | `isSlotActive(slotName?: String)` | `Bool` |
| Get Animation Tick Mode | `getAnimationTickMode()` | `AnimationTickMode` |
| Set Animation Tick Mode | `setAnimationTickMode(tickMode?: AnimationTickMode)` | `void` |

## Audio

Class: `AudioComponent`. See [Audio](../components/audio.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Volume | `volume` | `Float` |
| Loop | `loop` | `Bool` |
| Audio | `audio` | `Asset<Audio>` |
| Play | `play()` | `void` |
| Stop | `stop()` | `void` |

## Behaviour Tree

Class: `BehaviourTreeComponent`. See [Behaviour Tree](../components/behaviour-tree.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Get Blackboard Value | `getBlackboardValue(key: String)` | `{ value: any, found: Bool }` |
| Set Blackboard Value | `setBlackboardValue(key: String, value: any)` | `void` |

## Blocking Volume

Class: `BlockingVolumeComponent`. See [Blocking Volume](../components/blocking-volume.md).

It has no members of its own, only those of every component.

## Cable

Class: `CableComponent`. See [Cable](../components/cable.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Material | `material` | `Asset<Material>` |
| Enable Collision | `enableCollision` | `Bool` |
| Cable Length | `cableLength` | `Float` |
| Segments | `segments` | `Int` |
| Cable Width | `cableWidth` | `Float` |
| Sides | `sides` | `Int` |
| Tile Material | `tileMaterial` | `Float` |
| Attach Start | `attachStart` | `Bool` |
| Attach End | `attachEnd` | `Bool` |
| End Position | `endPosition` | `Vector3` |
| Target Actor ID | `targetActorId` | `String` |
| Target Component ID | `targetComponentId` | `String` |
| Solver Iterations | `solverIterations` | `Int` |
| Enable Stiffness | `enableStiffness` | `Bool` |
| Gravity Scale | `gravityScale` | `Float` |
| Cable Force | `cableForce` | `Vector3` |
| Damping | `damping` | `Float` |
| Substep Time | `substepTime` | `Float` |
| Max Substeps | `maxSubsteps` | `Int` |
| Collision Friction | `collisionFriction` | `Float` |
| Sleep Threshold | `sleepThreshold` | `Float` |
| Sleep Delay | `sleepDelay` | `Float` |

## Camera

Class: `CameraComponent`. See [Camera](../components/camera.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Get Field of View | `getFieldOfView()` | `Float` |
| Set Field of View | `setFieldOfView(fov: Float)` | `void` |
| Get Orthographic Size | `getOrthographicSize()` | `Float` |
| Set Orthographic Size | `setOrthographicSize(size: Float)` | `void` |
| Field of View | `fieldOfView` | `Float` |
| Near Clip | `nearClip` | `Float` |
| Far Clip | `farClip` | `Float` |
| Orthographic Size | `orthographicSize` | `Float` |
| Projection Mode | `projectionMode` | `String` |
| Possess | `possess()` | `void` |

## Code Component

Class: `CodeComponent`. See [Code Component](../components/code-component.md).

It has no members of its own, only those of every component.

## Collider

Class: `ColliderComponent`. See [Collider](../components/collider.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Set Collider Box Shape | `setColliderBoxShape(halfExtents?: Vector3)` | `void` |
| Set Collider Sphere Shape | `setColliderSphereShape(radius?: Float)` | `void` |
| Set Collider Capsule Shape | `setColliderCapsuleShape(radius?: Float, halfHeight?: Float)` | `void` |
| Layer | `layer` | `Int` |
| Mask | `mask` | `Int` |
| Overlap Mask | `overlapMask` | `Int` |
| Is Trigger | `isTrigger` | `Bool` |
| Friction | `friction` | `Float` |
| Restitution | `restitution` | `Float` |
| Render in Game | `renderInGame` | `Bool` |

## Decal

Class: `DecalComponent`. See [Decal](../components/decal.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Material | `material` | `Asset<Material>` |
| Size | `size` | `Vector3` |
| Fade Angle | `fadeAngle` | `Float` |
| Sort Order | `sortOrder` | `Int` |
| Cull Distance | `cullDistance` | `Float` |

## Deformer

Class: `DeformerComponent`. See [Deformer](../components/deformer.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Target Mesh Component ID | `targetMeshComponentId` | `String` |
| Strength | `strength` | `Float` |
| Resolution | `resolution` | `Vector3` |
| Control Point Offsets | `controlPointOffsets` | `Float[]` |
| Fit to Mesh | `fitToMesh` | `Bool` |
| Bounds Min | `boundsMin` | `Vector3` |
| Bounds Max | `boundsMax` | `Vector3` |
| Set Control Point Offset | `setControlPointOffset(index: Int, offset: Vector3)` | `Bool` |
| Reset Control Points | `resetControlPoints()` | `void` |

## Dynamic Runtime Mesh

Class: `DynamicRuntimeMeshComponent`. See [Dynamic Runtime Mesh](../components/dynamic-runtime-mesh.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Material | `material` | `Asset<Material>` |
| Material Object | `materialObject` | `MaterialObject`, read-only |
| Enable Collision | `enableCollision` | `Bool` |
| Layer | `layer` | `Int` |
| Mask | `mask` | `Int` |
| Overlap Mask | `overlapMask` | `Int` |
| Cast Shadows | `castShadows` | `Bool` |
| Receive Shadows | `receiveShadows` | `Bool` |
| Set Geometry | `setGeometry(positions: Float[], indices: Int[], normals: Float[], uvs: Float[])` | `Bool` |
| Update Vertices | `updateVertices(firstVertex: Int, positions: Float[], normals: Float[], uvs: Float[])` | `Bool` |
| Clear Geometry | `clearGeometry()` | `void` |
| Recalculate Normals | `recalculateNormals()` | `void` |
| Recalculate Bounds | `recalculateBounds()` | `void` |

## Fog Volume

Class: `FogVolumeComponent`. See [Fog Volume](../components/fog-volume.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Shape | `shape` | `String` |
| Size | `size` | `Vector3` |
| Density | `density` | `Float` |
| Edge Falloff | `edgeFalloff` | `Float` |

## Foliage

Class: `FoliageComponent`. See [Foliage](../components/foliage.md).

It has no members of its own, only those of every component.

## Global Water Volume

Class: `GlobalWaterVolumeComponent`. See [Global Water Volume](../components/global-water-volume.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Water | `water` | `Asset<Water>` |
| Length | `length` | `Float` |
| Depth | `depth` | `Float` |
| Wave Scale | `waveScale` | `Float` |
| Flow Speed | `flowSpeed` | `Float` |
| Flow Direction | `flowDirection` | `Float` |

## Hemispheric Fill Light

Class: `HemisphericFillLightComponent`. See [Hemispheric Fill Light](../components/hemispheric-fill-light.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Color | `color` | `Color` |
| Ground Color | `groundColor` | `Color` |
| Intensity | `intensity` | `Float` |

## Landscape

Class: `LandscapeComponent`. See [Landscape](../components/landscape.md).

It has no members of its own, only those of every component.

## Layer Component

Class: `LayerComponent`. See [Layer Component](../components/layer-component.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Layer Actor Class | `layerActorClass` | `Class<SceneLayerActor>` |
| Scene Layer Asset | `sceneLayerAsset` | `Asset<SceneLayer>` |
| Space | `space` | `String` |
| Draw Size | `drawSize` | `Vector2` |
| Pivot | `pivot` | `Vector2` |
| Pixels per Unit | `pixelsPerUnit` | `Float` |
| Two Sided | `twoSided` | `Bool` |
| Receive Input | `receiveInput` | `Bool` |
| Manual Redraw | `manualRedraw` | `Bool` |
| Max Draw Distance | `maxDrawDistance` | `Float` |
| Z-Order | `zOrder` | `Int` |
| Get Layer Actor | `getLayerActor()` | `SceneLayerActor` |
| Get Scene Layer | `getSceneLayer()` | `SceneLayer` |
| Request Redraw | `requestRedraw()` | `void` |
| Project Cursor to Layer Component | `projectCursorToLayerComponent()` | `{ hit: Bool, layerLocation: Vector2, canvasPosition: Vector2, distance: Float }` |
| Project Touch to Layer Component | `projectTouchToLayerComponent(finger: Int)` | `{ hit: Bool, layerLocation: Vector2, canvasPosition: Vector2, distance: Float }` |

## Light

Class: `LightComponent`. See [Light](../components/light.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Is Light Enabled | `isLightEnabled()` | `Bool` |
| Get Light Color | `getLightColor()` | `Color` |
| Get Light Intensity | `getLightIntensity()` | `Float` |
| Set Light Enabled | `setLightEnabled(enabled: Bool)` | `void` |
| Set Light Color | `setLightColor(color?: Color)` | `void` |
| Set Light Intensity | `setLightIntensity(intensity: Float)` | `void` |
| Enabled | `enabled` | `Bool` |
| Cast Shadows | `castShadows` | `Bool` |
| Color | `color` | `Color` |
| Intensity | `intensity` | `Float` |
| Kind | `kind` | `String` |
| Range | `range` | `Float` |
| Inner Angle | `innerAngle` | `Float` |
| Outer Angle | `outerAngle` | `Float` |
| Shadow Priority | `shadowPriority` | `Float` |

## Mesh

Class: `MeshComponent`. See [Mesh](../components/mesh.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Material | `material` | `Asset<Material>` |
| Material Object | `materialObject` | `MaterialObject`, read-only |
| Layer | `layer` | `Int` |
| Mask | `mask` | `Int` |
| Overlap Mask | `overlapMask` | `Int` |
| Cast Shadows | `castShadows` | `Bool` |
| Receive Shadows | `receiveShadows` | `Bool` |
| Mesh Kind | `meshKind` | `String` |
| Mesh | `mesh` | `Asset<Model>` |
| Collision Mode | `collisionMode` | `String` |
| Inside Frustum | `insideFrustum` | `Bool`, read-only |

## Mirror

Class: `MirrorComponent`. See [Mirror](../components/mirror.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Tint | `tint` | `Color` |
| Material | `material` | `Asset<Material>` |
| Update Rate | `updateRate` | `String` |
| Reflects | `reflects` | `String` |
| Resolution Scale | `resolutionScale` | `Float` |

## Movement

Class: `MovementComponent`. See [Movement](../components/movement.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Height | `height` | `Float` |
| Radius | `radius` | `Float` |
| Gravity Scale | `gravityScale` | `Float` |
| Input Space | `inputSpace` | `String` |
| Input Yaw | `inputYaw` | `Float` |
| Input Scale | `inputScale` | `Float` |
| Dead Zone | `deadZone` | `Float` |
| Max Speed | `maxSpeed` | `Float` |
| Acceleration | `acceleration` | `Float` |
| Braking | `braking` | `Float` |
| Air Control | `airControl` | `Float` |
| Jump Speed | `jumpSpeed` | `Float` |
| Max Fall Speed | `maxFallSpeed` | `Float` |
| Max Slope Angle | `maxSlopeAngle` | `Float` |
| Ground Snap Distance | `groundSnapDistance` | `Float` |
| Coyote Time | `coyoteTime` | `Float` |
| Jump Buffer Time | `jumpBufferTime` | `Float` |
| Velocity | `velocity` | `Vector3`, read-only |
| Speed | `speed` | `Float`, read-only |
| Is Grounded | `isGrounded` | `Bool`, read-only |
| Is in Air | `isInAir` | `Bool`, read-only |
| Is Moving | `isMoving` | `Bool`, read-only |
| Convert Input | `convertInput(input: Vector2, yaw: Float)` | `Vector3` |
| Set Movement Input | `setMovementInput(direction: Vector3)` | `void` |
| Add Movement Input | `addMovementInput(direction: Vector3)` | `void` |
| Set Velocity | `setVelocity(velocity: Vector3)` | `void` |
| Add Velocity | `addVelocity(velocity: Vector3)` | `void` |
| Jump | `jump()` | `void` |
| Stop Immediately | `stopImmediately()` | `void` |

## Nav Agent

Class: `NavAgentComponent`. See [Nav Agent](../components/nav-agent.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Height | `height` | `Float` |
| Radius | `radius` | `Float` |
| Max Speed | `maxSpeed` | `Float` |
| Max Acceleration | `maxAcceleration` | `Float` |
| Move to | `moveTo(destination: Vector3)` | `void` |
| Stop Movement | `stopMovement()` | `void` |

## NavMesh

Class: `NavMeshComponent`. See [NavMesh](../components/nav-mesh.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Cell Size | `cellSize` | `Float`, read-only |
| Cell Height | `cellHeight` | `Float`, read-only |
| Walkable Slope Angle | `walkableSlopeAngle` | `Float`, read-only |
| Walkable Height | `walkableHeight` | `Float`, read-only |
| Walkable Climb | `walkableClimb` | `Float`, read-only |
| Walkable Radius | `walkableRadius` | `Float`, read-only |
| Support Dynamic Obstacles | `supportDynamicObstacles` | `Bool`, read-only |

## NavMesh Blocker

Class: `NavMeshBlockerComponent`. See [NavMesh Blocker](../components/nav-mesh-blocker.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Dynamic | `dynamic` | `Bool`, read-only |
| Kind | `kind` | `String` |
| Area | `area` | `String` |
| Cost | `cost` | `Float` |

## Outline

Class: `OutlineComponent`. See [Outline](../components/outline.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Color | `color` | `Color` |
| Render Through Meshes | `renderThroughMeshes` | `Bool` |

## Particle

Class: `ParticleComponent`. See [Particle](../components/particle.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Sorting Layer | `sortingLayer` | `String` |
| Order in Layer | `orderInLayer` | `Int` |
| Particle System | `particleSystem` | `Asset<ParticleSystem>` |
| Retrigger | `retrigger` | `String` |
| Play | `play()` | `void` |
| Restart | `restart()` | `void` |
| Stop | `stop()` | `void` |
| Is Playing | `isPlaying()` | `Bool` |
| Emit Burst | `emitBurst(count: Int, slot: Int)` | `void` |
| Set Float Parameter | `setFloatParameter(name: String, value: Float)` | `void` |
| Get Float Parameter | `getFloatParameter(name: String)` | `{ value: Float, found: Bool }` |
| Set Vector2 Parameter | `setVector2Parameter(name: String, value: Vector2)` | `void` |
| Get Vector2 Parameter | `getVector2Parameter(name: String)` | `{ value: Vector2, found: Bool }` |
| Set Vector3 Parameter | `setVector3Parameter(name: String, value: Vector3)` | `void` |
| Get Vector3 Parameter | `getVector3Parameter(name: String)` | `{ value: Vector3, found: Bool }` |
| Set Color Parameter | `setColorParameter(name: String, value: Color)` | `void` |
| Get Color Parameter | `getColorParameter(name: String)` | `{ value: Color, found: Bool }` |
| Reset Parameter | `resetParameter(name: String)` | `Bool` |

## Physics Constraint

Class: `PhysicsConstraintComponent`. See [Physics Constraint](../components/physics-constraint.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Kind | `kind` | `String` |
| Target Actor ID | `targetActorId` | `String` |
| Collide Connected | `collideConnected` | `Bool` |
| Anchor A | `anchorA` | `Vector3` |
| Anchor B | `anchorB` | `Vector3` |
| Axis A | `axisA` | `Vector3` |
| Axis B | `axisB` | `Vector3` |
| Reference Axis A | `referenceAxisA` | `Vector3` |
| Reference Axis B | `referenceAxisB` | `Vector3` |
| Frame A | `frameA` | `Quaternion` |
| Frame B | `frameB` | `Quaternion` |
| Limits Enabled | `limitsEnabled` | `Bool` |
| Minimum Angle | `minimumAngle` | `Float` |
| Maximum Angle | `maximumAngle` | `Float` |
| Distance | `distance` | `Float` |
| Set Connected Actor | `setConnectedActor(actor: Actor)` | `void` |

## Portal

Class: `PortalComponent`. See [Portal](../components/portal.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Material | `material` | `Asset<Material>` |
| Resolution Scale | `resolutionScale` | `Float` |
| Link to | `linkTo` | `PortalComponent` |
| Teleport Enabled | `teleportEnabled` | `Bool` |
| Max Recursion | `maxRecursion` | `Int` |
| Max View Distance | `maxViewDistance` | `Float` |
| Enable Portal | `enablePortal()` | `void` |
| Disable Portal | `disablePortal()` | `void` |
| Enable Teleport | `enableTeleport()` | `void` |
| Disable Teleport | `disableTeleport()` | `void` |
| Link Portal | `linkPortal(linkTo: PortalComponent)` | `Bool` |

## Post-Processing Panel

Class: `PostProcessingPanel2DComponent`. See [Post-Processing Panel](../components/post-processing-panel.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Opacity | `opacity` | `Float` |
| Material | `material` | `Asset<Material>` |
| Material Object | `materialObject` | `MaterialObject`, read-only |

## Ragdoll

Class: `RagdollComponent`. See [Ragdoll](../components/ragdoll.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Layer | `layer` | `Int` |
| Mask | `mask` | `Int` |
| Overlap Mask | `overlapMask` | `Int` |
| Radius | `radius` | `Float` |
| Friction | `friction` | `Float` |
| Restitution | `restitution` | `Float` |
| Linear Damping | `linearDamping` | `Float` |
| Angular Damping | `angularDamping` | `Float` |
| Add Impulse | `addImpulse(impulse: Vector3, strength: Float)` | `void` |
| Status | `status` | `String`, read-only |
| Total Mass | `totalMass` | `Float` |
| Angular Limit | `angularLimit` | `Float` |

## Rectangular Area Light

Class: `AreaRectLightComponent`. See [Rectangular Area Light](../components/area-rect-light.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Color | `color` | `Color` |
| Intensity | `intensity` | `Float` |
| Emission Texture | `emissionTexture` | `Asset<Texture>` |

## Reflection Probe

Class: `ReflectionProbeComponent`. See [Reflection Probe](../components/reflection-probe.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Size | `size` | `Vector3` |
| Resolution | `resolution` | `Int` |

## Render Target Capture

Class: `RenderTargetCaptureComponent`. See [Render Target Capture](../components/render-target-capture.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Render Target | `renderTarget` | `Asset<RenderTarget>` |
| Capture Every Frame | `captureEveryFrame` | `Bool` |
| Update Rate | `updateRate` | `String` |
| Capture Only Actors | `captureOnlyActors` | `Bool` |
| Capture Actors | `captureActors` | `Actor[]` |
| Field of View | `fieldOfView` | `Float` |
| Near Clip | `nearClip` | `Float` |
| Far Clip | `farClip` | `Float` |

## Rigid Body

Class: `RigidBodyComponent`. See [Rigid Body](../components/rigid-body.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Gravity Scale | `gravityScale` | `Float` |
| Mass | `mass` | `Float` |
| Motion Type | `motionType` | `String` |
| Linear Damping | `linearDamping` | `Float` |
| Angular Damping | `angularDamping` | `Float` |
| Lock Position X | `lockPositionX` | `Bool` |
| Lock Position Y | `lockPositionY` | `Bool` |
| Lock Position Z | `lockPositionZ` | `Bool` |
| Lock Rotation X | `lockRotationX` | `Bool` |
| Lock Rotation Y | `lockRotationY` | `Bool` |
| Lock Rotation Z | `lockRotationZ` | `Bool` |
| Add Impulse | `addImpulse(impulse: Vector3, strength: Float)` | `void` |

## Save Game

Class: `SaveGameComponent`. See [Save Game](../components/save-game.md).

It has no members of its own, only those of every component.

## Scene Streaming

Class: `SceneStreamingComponent`. See [Scene Streaming](../components/scene-streaming.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Target Scene | `targetScene` | `Asset<Scene>` |

## Skybox

Class: `SkyboxComponent`. See [Skybox](../components/skybox.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Size | `size` | `Float` |
| Haze | `haze` | `Float` |
| Clouds | `clouds` | `Float` |
| Ground Color | `groundColor` | `Color` |

## Spline

Class: `SplineComponent`. See [Spline](../components/spline.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Closed Loop | `closedLoop` | `Bool`, read-only |
| Curvature | `curvature` | `Float`, read-only |
| Get Spline Length | `getSplineLength()` | `Float` |
| Get Location at Distance Along Spline | `getLocationAtDistanceAlongSpline(distance: Float)` | `{ location: Vector3, direction: Vector3 }` |

## Spring Arm

Class: `SpringArmComponent`. See [Spring Arm](../components/spring-arm.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Arm Length | `armLength` | `Float` |
| Enable Location Lag | `enableLocationLag` | `Bool` |
| Location Lag Speed | `locationLagSpeed` | `Float` |
| Max Location Lag Distance | `maxLocationLagDistance` | `Float` |
| Enable Rotation Lag | `enableRotationLag` | `Bool` |
| Rotation Lag Speed | `rotationLagSpeed` | `Float` |
| Draw Debug Lag | `drawDebugLag` | `Bool` |
| Camera Probe | `cameraProbe` | `Bool` |
| Probe Size | `probeSize` | `Float` |
| Probe Channel | `probeChannel` | `String` |
| Probe Return Speed | `probeReturnSpeed` | `Float` |

## Sprite

Class: `SpriteComponent`. See [Sprite](../components/sprite.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Set Sprite Tint | `setSpriteTint(tint?: Color)` | `void` |
| Get Sprite Tint | `getSpriteTint()` | `Color` |
| Set Sprite Flip | `setSpriteFlip(flipX?: Bool, flipY?: Bool)` | `void` |
| Get Sprite Flip | `getSpriteFlip()` | `{ flipX: Bool, flipY: Bool }` |
| Tint | `tint` | `Color` |
| Sprite | `sprite` | `Asset<Sprite>` |
| Sorting Layer | `sortingLayer` | `String` |
| Order in Layer | `orderInLayer` | `Int` |
| Shading Mode | `shadingMode` | `String` |
| Flip X | `flipX` | `Bool` |
| Flip Y | `flipY` | `Bool` |

## Tilemap

Class: `TilemapComponent`. See [Tilemap](../components/tilemap.md).

| In graphs | In code | Type |
| --- | --- | --- |
| World to Tile | `worldToTile(location: Vector3)` | `{ x: Int, y: Int, inBounds: Bool }` |
| Tile to World | `tileToWorld(x: Int, y: Int)` | `{ location: Vector3, inBounds: Bool }` |
| Get Tile | `getTile(layer: String, x: Int, y: Int)` | `{ tileset: Asset<Tileset>, tileId: Int, hasTile: Bool }` |
| Set Tile | `setTile(layer: String, x: Int, y: Int, tileset: Asset<Tileset>, tileId?: Int)` | `Bool` |
| Clear Tile | `clearTile(layer: String, x: Int, y: Int)` | `Bool` |
| Sorting Layer | `sortingLayer` | `String` |
| Order in Layer | `orderInLayer` | `Int` |
| Shading Mode | `shadingMode` | `String` |
| Tilemap | `tilemap` | `Asset<Tilemap>` |

## Water Buoyancy

Class: `WaterBuoyancyComponent`. See [Water Buoyancy](../components/water-buoyancy.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Length | `length` | `Float` |
| Volume | `volume` | `Float` |
| Drag | `drag` | `Float` |
| Angular Drag | `angularDrag` | `Float` |
| Offset | `offset` | `Vector3` |

## Water Lake

Class: `WaterLakeComponent`. See [Water Lake](../components/water-lake.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Water | `water` | `Asset<Water>` |
| Length | `length` | `Float` |
| Depth | `depth` | `Float` |
| Wave Scale | `waveScale` | `Float` |
| Flow Speed | `flowSpeed` | `Float` |
| Flow Direction | `flowDirection` | `Float` |

## Water Ocean

Class: `WaterOceanComponent`. See [Water Ocean](../components/water-ocean.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Water | `water` | `Asset<Water>` |
| Length | `length` | `Float` |
| Depth | `depth` | `Float` |
| Wave Scale | `waveScale` | `Float` |
| Flow Speed | `flowSpeed` | `Float` |
| Flow Direction | `flowDirection` | `Float` |

## Water Puddle

Class: `WaterPuddleComponent`. See [Water Puddle](../components/water-puddle.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Water | `water` | `Asset<Water>` |
| Length | `length` | `Float` |
| Depth | `depth` | `Float` |
| Wave Scale | `waveScale` | `Float` |
| Flow Speed | `flowSpeed` | `Float` |
| Flow Direction | `flowDirection` | `Float` |

## Water Removal Volume

Class: `WaterRemovalVolumeComponent`. See [Water Removal Volume](../components/water-removal-volume.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Height | `height` | `Float` |
| Length | `length` | `Float` |

## Water River

Class: `WaterRiverComponent`. See [Water River](../components/water-river.md).

| In graphs | In code | Type |
| --- | --- | --- |
| Enabled | `enabled` | `Bool` |
| Width | `width` | `Float` |
| Water | `water` | `Asset<Water>` |
| Length | `length` | `Float` |
| Depth | `depth` | `Float` |
| Wave Scale | `waveScale` | `Float` |
| Flow Speed | `flowSpeed` | `Float` |
| Flow Direction | `flowDirection` | `Float` |

## Layer Camera

Type: `LayerCamera`.

| In graphs | In code | Type |
| --- | --- | --- |
| Tween Layer Camera Location | `tweenLayerCameraLocation(a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` |
| Tween Layer Camera Rotation | `tweenLayerCameraRotation(a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` |
| Tween Layer Camera Zoom | `tweenLayerCameraZoom(a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` |
| Camera Location | `cameraLocation` | `Vector2` |
| Camera Rotation | `cameraRotation` | `Float` |
| Camera Zoom | `cameraZoom` | `Float` |
| Add Camera Offset | `addCameraOffset(delta: Vector2)` | `void` |

## Rich Text 2D Letter

Type: `RichText2DLetter`.

| In graphs | In code | Type |
| --- | --- | --- |
| Opacity | `opacity` | `Float` |
| Tint | `tint` | `Color` |
| Index | `index` | `Int`, read-only |
| Character | `character` | `String`, read-only |
| Offset | `offset` | `Vector2` |
| Scale | `scale` | `Vector2` |
| Rotation | `rotation` | `Float` |

## Scene

Type: `Scene`.

| In graphs | In code | Type |
| --- | --- | --- |
| Scene Name | `sceneName` | `String`, read-only |
| Asset Guid | `assetGuid` | `String`, read-only |
| Gravity | `gravity` | `Vector3` |

## Scene Camera Manager

Type: `SceneCameraManager`.

| In graphs | In code | Type |
| --- | --- | --- |
| Layer Camera | `layerCamera` | `LayerCamera`, read-only |
| Camera Actor | `cameraActor` | `Actor`, read-only |
| Camera Component | `cameraComponent` | `CameraComponent`, read-only |

## Scene Layer

Type: `SceneLayer`.

| In graphs | In code | Type |
| --- | --- | --- |
| Remove Scene Layer | `removeSceneLayer()` | `void` |
| Get Scene Layer Z-Order | `getSceneLayerZOrder()` | `Int` |
| Set Scene Layer Z-Order | `setSceneLayerZOrder(zOrder: Int)` | `void` |
| Layer Camera | `layerCamera` | `LayerCamera`, read-only |
