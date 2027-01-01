# Material Nodes

Nodes for Material and Material Function graphs, grouped as in **Add Node**.

## Output

| Node | Description |
| --- | --- |
| [Decal Output](decal-output.md) | Receives what a Decal Material draws on the surfaces inside a decal's box. |
| [Material Output](material-output.md) | Receives the final surface settings of a material, such as color, roughness and opacity. |
| [Particle Output](particle-output.md) | Sets the color and alpha of each particle drawn with the material. |
| [Portal Output](portal-output.md) | Receives how a Portal Material shows the view through a portal. |
| [Post-Process Output](post-process-output.md) | Sets the color of each pixel in a post-process pass. |
| [Text Output](text-output.md) | Sets the color of text drawn with a Text material. |
| [User Interface Output](user-interface-output.md) | Sets the color and opacity of a 2D element drawn with a User Interface material. |

## Input

| Node | Description |
| --- | --- |
| [Camera Position](camera-position.md) | Returns the position of the camera in world space. |
| [Depth Fade](depth-fade.md) | Returns 0 where the surface touches what is behind it, rising to 1 once that is Distance behind. |
| [Dynamic Parameter](dynamic-parameter.md) | Returns four numbers the particle emitter gives each particle, for the material to use as you like. |
| [Environment Sample](environment-sample.md) | Returns the color of the scene's environment lighting in a direction, blurred by roughness. |
| [Mirror Reflection](mirror-reflection.md) | Returns the reflection a Mirror component shows at the current point of its surface. |
| [Object Bounds](object-bounds.md) | Returns half the size of the object along the world's X, Y and Z axes, in world units (centimetres). |
| [Object Orientation](object-orientation.md) | Returns the direction the mesh's own up axis (Y) points in the world. |
| [Object Pivot](object-pivot.md) | Returns where the object's component stands in world space, in world units (centimetres): the point it turns and scales around. |
| [Object Position](object-position.md) | Returns the middle of the object in world space, in world units (centimetres): the centre of the box around everything its component draws. |
| [Object Radius](object-radius.md) | Returns the radius of a sphere around the object, in world units (centimetres). |
| [Object Scale](object-scale.md) | Returns the scale of the mesh in the world along its own X, Y and Z axes. |
| [Particle Color](particle-color.md) | Returns the color and alpha the emitter gives to the particle being drawn. |
| [Particle Direction](particle-direction.md) | Returns the direction the particle being drawn is moving in, in world space, scaled to a length of 1. |
| [Particle Position](particle-position.md) | Returns where the middle of the particle being drawn is in world space, in world units (centimetres). |
| [Particle Relative Time](particle-relative-time.md) | Returns how much of its life the particle being drawn has behind it, from 0 at its birth to 1 at its death. |
| [Particle Size](particle-size.md) | Returns the width and height of the particle being drawn, in world units (centimetres). |
| [Particle Speed](particle-speed.md) | Returns how fast the particle being drawn is moving, in world units (centimetres) per second. |
| [Per Instance Random](per-instance-random.md) | Returns a random number from 0 to 1 that is different for each object and stays the same for its life. |
| [Pixel Depth](pixel-depth.md) | Returns how deep into the view this point of the surface is. |
| [Reflection Vector](reflection-vector.md) | Returns the direction the camera sees mirrored in the surface. |
| [Scene Color](scene-color.md) | Returns the color of the rendered scene behind a see-through surface, or at a position on the screen. |
| [Scene Depth](scene-depth.md) | Returns how deep into the view the rendered scene is: behind a surface, or at a position on the screen. |
| [Scene Normal](scene-normal.md) | Returns the world-space normal of the scene geometry at a position on the screen. |
| [Screen Size](screen-size.md) | Returns the width and height of the screen in pixels. |
| [Screen UV](screen-uv.md) | Returns where the current pixel sits on the screen, from 0 to 1 on each axis. |
| [Time](time.md) | Returns the elapsed time in seconds, for animating a material. |
| [Two Sided Sign](two-sided-sign.md) | Returns 1 on the outside of the mesh and -1 on its inside. |
| [UV](uv.md) | Returns the texture coordinates of the surface, particle quad, text glyph or 2D element being drawn. |
| [Vertex Color](vertex-color.md) | Returns the vertex color painted on the mesh, including alpha. |
| [Vertex Normal (Local)](vertex-normal-local.md) | Returns the vertex normal in the component's own space, including morph target changes. |
| [Vertex Position (Local)](vertex-position-local.md) | Returns the vertex position in the component's own space, in centimetres, including morph target changes. |
| [View Direction](view-direction.md) | Returns the direction from the surface point toward the camera, scaled to a length of 1. |
| [Water Surface](water-surface.md) | Returns water data for the current point: wave height, bank distance, depth, time and flow. |
| [Water Colors](water-colors.md) | Returns the Water asset's colors and opacity, so a Custom Material follows the asset's **Inspector**, and how strongly the scene lights them. |
| [Water Depth Fade](water-depth-fade.md) | Returns how deep the water is below this point, a fade that rises from 0 at the waterline to 1 in deep water, and how much of what lies below shows through. |
| [Water Foam](water-foam.md) | Returns the foam built-in water draws, as masks from 0 to 1: whitecaps, shorelines and foam around objects. |
| [Water Reflection](water-reflection.md) | Returns what the water mirrors at this point, and how strongly it reflects. |
| [Water Scene Color](water-scene-color.md) | Returns the scene behind the water at this point, bent by the waves as built-in Refraction bends it. |
| [Water Waves](water-waves.md) | Returns the water asset's simulated ocean at this point: the wave offset, height, normal, breaking-crest foam and the sunlight glowing through the crests. |
| [World Normal](world-normal.md) | Returns the surface normal in world space, scaled to a length of 1. |
| [World Position](world-position.md) | Returns the position of the surface point in world space, in world units (centimetres). |
| [World Tangent](world-tangent.md) | Returns the surface tangent direction in world space, scaled to a length of 1. |

## Constants

| Node | Description |
| --- | --- |
| [Color](color.md) | Returns a fixed color, including alpha, that you set in the **Inspector**. |
| [Float](float.md) | Returns a fixed number that you set in the **Inspector**. |
| [Vector2](vector2.md) | Returns a fixed Vector2 that you set in the **Inspector**. |
| [Vector3](vector3.md) | Returns a fixed Vector3 that you set in the **Inspector**. |
| [Vector4](vector4.md) | Outputs a fixed Vector4 value set in the **Inspector**. |

## Parameter

| Node | Description |
| --- | --- |
| [Color Parameter](color-parameter.md) | Outputs a named color that can be changed at runtime or overridden per Material Instance. |
| [Cube Texture Parameter](cube-texture-parameter.md) | Outputs a named cube Texture that can be changed at runtime or overridden per Material Instance. |
| [Float Parameter](float-parameter.md) | Outputs a named Float that can be changed at runtime or overridden per Material Instance. |
| [Global Parameter](global-parameter.md) | Outputs one parameter of a Global Parameter Collection, a value the whole game shares. |
| [Static Switch Parameter](static-switch-parameter.md) | Chooses between True and False by a named setting that each Material Instance can turn on or off. |
| [Texture Parameter](texture-parameter.md) | Outputs a named texture that can be changed at runtime or overridden per Material Instance. |
| [Vector2 Parameter](vector2-parameter.md) | Outputs a named Vector2 that can be changed at runtime or overridden per Material Instance. |
| [Vector3 Parameter](vector3-parameter.md) | Outputs a named Vector3 that can be changed at runtime or overridden per Material Instance. |
| [Vector4 Parameter](vector4-parameter.md) | Outputs four named numbers, passed to the shader as authored, that can be changed at runtime or overridden per Material Instance. |

## Math

| Node | Description |
| --- | --- |
| [Absolute](absolute.md) | Returns the input with any negative sign removed. |
| [Add](add.md) | Returns the sum of two values, component by component. |
| [Arccosine (Degrees)](arccosine-degrees.md) | Returns the arccosine of the input as an angle in degrees. |
| [Arccosine (Radians)](arccosine.md) | Returns the arccosine of the input as an angle in radians. |
| [Arcsine (Degrees)](arcsine-degrees.md) | Returns the arcsine of the input as an angle in degrees. |
| [Arcsine (Radians)](arcsine.md) | Returns the arcsine of the input as an angle in radians. |
| [Arctangent (Degrees)](arctangent-degrees.md) | Returns the arctangent of the input as an angle in degrees. |
| [Arctangent (Radians)](arctangent.md) | Returns the arctangent of the input as an angle in radians. |
| [Arctangent 2 (Degrees)](arctangent-2-degrees.md) | Returns the angle in degrees of the point (X, Y), measured from the positive X axis. |
| [Arctangent 2 (Radians)](arctangent-2.md) | Returns the angle in radians of the point (X, Y), measured from the positive X axis. |
| [Ceiling](ceiling.md) | Rounds the input up to the nearest whole number. |
| [Clamp](clamp.md) | Limits a value so that it stays between a minimum and a maximum. |
| [Constant Bias Scale](constant-bias-scale.md) | Adds Bias to Value, then multiplies by Scale. |
| [Cosine (Degrees)](cosine-degrees.md) | Returns the cosine of an angle in degrees. |
| [Cosine (Radians)](cosine.md) | Returns the cosine of an angle in radians. |
| [Degrees to Radians](degrees-to-radians.md) | Converts the input from degrees to radians. |
| [Divide](divide.md) | Divides one value by another, component by component. |
| [Exponential](exponential.md) | Returns e raised to the power of the input. |
| [Exponential (Base 2)](exponential-base-2.md) | Returns 2 raised to the power of the input. |
| [Floor](floor.md) | Rounds the input down to the nearest whole number. |
| [Fraction](fraction.md) | Returns the part of the input after the decimal point. |
| [Inverse Square Root](inverse-square-root.md) | Returns 1 divided by the square root of Value. |
| [Logarithm](logarithm.md) | Returns the natural logarithm of the input. |
| [Logarithm (Base 10)](logarithm-base-10.md) | Returns the base-10 logarithm of Value. |
| [Logarithm (Base 2)](logarithm-base-2.md) | Returns the base-2 logarithm of Value. |
| [Maximum](maximum.md) | Returns the larger of two values, component by component. |
| [Minimum](minimum.md) | Returns the smaller of two values, component by component. |
| [Mix](mix.md) | Blends from A to B by the amount in Alpha. |
| [Modulo](modulo.md) | Returns the remainder after dividing one Float by another. |
| [Multiply](multiply.md) | Multiplies two values together, component by component. |
| [Negate](negate.md) | Flips the sign of the input. |
| [Power](power.md) | Raises a base to the power of an exponent. |
| [Radians to Degrees](radians-to-degrees.md) | Converts the input from radians to degrees. |
| [Reciprocal](reciprocal.md) | Returns the result of dividing 1 by the input. |
| [Remap](remap.md) | Rescales Value from the range From Min to From Max into the range To Min to To Max. |
| [Round](round.md) | Rounds the input to the nearest whole number. |
| [Saturate](saturate.md) | Limits Value to the range 0 to 1. |
| [One Minus](one-minus.md) | Returns 1 minus Value, inverting a mask. |
| [Sign](sign.md) | Returns -1, 0 or 1 depending on the sign of the input. |
| [Sine (Degrees)](sine-degrees.md) | Returns the sine of an angle in degrees. |
| [Sine (Radians)](sine.md) | Returns the sine of an angle in radians. |
| [Smooth Step](smooth-step.md) | Returns 0 below the first edge, 1 above the second, and a smooth curve in between. |
| [Sphere Mask](sphere-mask.md) | Returns a mask that is 1 at a centre point and fades to 0 at a distance from it. |
| [Square Root](square-root.md) | Returns the square root of the input. |
| [Step](step.md) | Returns 0 when a value is below an edge, and 1 otherwise. |
| [Subtract](subtract.md) | Subtracts one value from another, component by component. |
| [Tangent (Degrees)](tangent-degrees.md) | Returns the tangent of an angle in degrees. |
| [Tangent (Radians)](tangent.md) | Returns the tangent of an angle in radians. |
| [Truncate](truncate.md) | Removes the part of the input after the decimal point, rounding toward zero. |

## Vector

| Node | Description |
| --- | --- |
| [Append Vector](append-vector.md) | Joins two values into one longer vector: the channels of A, then those of B. |
| [Combine](combine.md) | Builds a Vector2, Vector3 or Color from separate Float values. |
| [Cross Product](cross-product.md) | Returns the vector perpendicular to both A and B. |
| [Derive Normal Z](derive-normal-z.md) | Works out the Z of a tangent-space normal from its X and Y. |
| [Distance](distance.md) | Returns the straight-line distance between two Vector3 positions. |
| [Dot Product](dot-product.md) | Returns the dot product of two Vector3 values. |
| [Length](length.md) | Returns the length of a Vector3. |
| [Normalize](normalize.md) | Scales a vector to a length of 1 without changing its direction. |
| [Position Transform (Local to World)](position-transform.md) | Turns a position from one space into another, such as from the component's own space into the world. |
| [Reflect](reflect.md) | Reflects Incident around Normal and returns the bounced direction. |
| [Refract](refract.md) | Bends the Incident direction as it passes through a surface with the given Normal and Eta. |
| [Rotate About Axis](rotate-about-axis.md) | Returns how far a position moves when it turns about an axis. |
| [Split](split.md) | Splits a Vector2, Vector3 or Color into separate Float components. |
| [Component Mask (X)](component-mask.md) | Extracts chosen components from a Vector4 and outputs them as a Float or a smaller vector. |
| [Swizzle (XYZ)](swizzle.md) | Reorders or repeats the components of a vector. |
| [Vector Transform (Tangent to World)](vector-transform.md) | Turns a direction from one space into another, such as from the surface's tangent space into the world. |

## Logic

| Node | Description |
| --- | --- |
| [And](and.md) | Returns 1 where both A and B are true and 0 otherwise. |
| [Equal](equal.md) | Returns 1 where A equals B and 0 where it does not. |
| [Greater or Equal](greater-or-equal.md) | Returns 1 where A is greater than or equal to B and 0 otherwise. |
| [Greater Than](greater-than.md) | Returns 1 where A is greater than B and 0 otherwise. |
| [If](if.md) | Compares A and B, and returns the value given for greater, equal or less. |
| [Less or Equal](less-or-equal.md) | Returns 1 where A is less than or equal to B and 0 otherwise. |
| [Less Than](less-than.md) | Returns 1 where A is less than B and 0 otherwise. |
| [Not](not.md) | Returns 0 where Value is true and 1 where it is not. |
| [Not Equal](not-equal.md) | Returns 1 where A differs from B and 0 where it is equal. |
| [Or](or.md) | Returns 1 where A or B is true and 0 where neither is. |
| [Quality Switch](quality-switch.md) | Gives another input at each quality level, so that one material can be cheap on a phone and detailed on a desktop. |
| [Select](select.md) | Chooses between When True and When False using Condition. |
| [Static Switch](static-switch.md) | Chooses between True and False while the material compiles, so the input it does not take costs nothing. |

## Derivative

| Node | Description |
| --- | --- |
| [DDX](ddx.md) | Returns how much Value changes between neighbouring pixels in the horizontal screen direction. |
| [DDY](ddy.md) | Returns how much Value changes between neighbouring pixels in the vertical screen direction. |
| [Fwidth](fwidth.md) | Returns the total change of Value across neighbouring pixels: the absolute DDX plus the absolute DDY. |

## Noise

| Node | Description |
| --- | --- |
| [Noise](noise.md) | Returns 3D noise for a position, built from several levels of detail, with a choice of patterns. |
| [Perlin Noise](perlin-noise.md) | Returns smooth 3D noise for a position, with values from about -1 to 1. |
| [Vector Noise](vector-noise.md) | Returns 3D noise with three channels: random colors, slopes, flow directions or the nearest cell point. |
| [Voronoi Noise](voronoi-noise.md) | Returns a cell pattern: the distance to the nearest cell point and a random value for each cell. |
| [Worley Noise](worley-noise.md) | Returns 3D cell noise as distances to the nearest and second-nearest feature points. |

## Texture

| Node | Description |
| --- | --- |
| [Bump Offset](bump-offset.md) | Shifts UV coordinates by a height and the angle you look from, so a flat surface seems to have depth. |
| [Cube Texture Sample](cube-texture-sample.md) | Samples a cube Texture, a picture of all directions around a point, in a direction. |
| [Flipbook](flipbook.md) | Returns the UV of one cell of a sprite sheet, for playing a sequence of frames from one texture. |
| [Panner](panner.md) | Scrolls UV coordinates at a steady speed. |
| [Rotator](rotator.md) | Rotates UV coordinates around a centre point. |
| [Texture Sample](texture-sample.md) | Samples a texture at UV and returns its color, its separate channels and the texture itself. |
| [Texture Sample Bias](texture-sample-bias.md) | Samples a texture at a sharper or blurrier mip level than the GPU would pick. |
| [Texture Sample Derivatives](texture-sample-derivatives.md) | Samples a texture at the mip level that fits the steps you give, which removes lines where UV jumps. |
| [Texture Sample LOD](texture-sample-lod.md) | Samples a texture at a chosen mip level instead of the level the GPU would pick. |
| [Texture Size](texture-size.md) | Returns the width and height of a texture in pixels, and the step in UV from one pixel to the next. |
| [Transform UV](transform-uv.md) | Scales, rotates and offsets UV coordinates, for tiling, turning and scrolling textures. |
| [Triplanar](triplanar.md) | Samples a texture along the three world axes and blends the results by the surface normal. |

## Material Attributes

| Node | Description |
| --- | --- |
| [Blend Material Attributes](blend-material-attributes.md) | Mixes two surfaces by a number: every value of A with the same value of B. |
| [Break Material Attributes](break-material-attributes.md) | Takes a surface on one wire apart into its color, roughness, normal and other values. |
| [Make Material Attributes](make-material-attributes.md) | Builds a whole surface, such as its color, roughness and normal, and gives it on one wire. |
| [Set Material Attributes](set-material-attributes.md) | Changes single values of a surface that comes on one wire, and passes the others on as they are. |

## Shading

| Node | Description |
| --- | --- |
| [Fresnel](fresnel.md) | Returns how much a surface reflects at this angle: low where it faces the camera, rising to 1 at its edges. Matches Unreal's Fresnel node. |
| [Normal Blend](normal-blend.md) | Combines two normal map colors into one, for adding a detail normal map to a base one. |
| [Normal Map](normal-map.md) | Turns a normal map color into a world-space normal that follows the surface's shape. |

## Color

| Node | Description |
| --- | --- |
| [Black Body](black-body.md) | Returns the color something glows with at a temperature, such as embers, lava or a lamp. |
| [Blend Color Burn](blend-color-burn.md) | Darkens Base by Blend and strengthens its contrast, as Color Burn does in an image editor. |
| [Blend Color Dodge](blend-color-dodge.md) | Brightens Base by Blend, most where Base is bright, as Color Dodge does in an image editor. |
| [Blend Difference](blend-difference.md) | Returns how far Base and Blend are apart. |
| [Blend Exclusion](blend-exclusion.md) | Inverts Base by Blend, with less contrast than Blend Difference. |
| [Blend Hard Light](blend-hard-light.md) | Darkens Base where Blend is dark and lightens it where Blend is light, like a harsh light. |
| [Blend Linear Burn](blend-linear-burn.md) | Darkens Base by as much as Blend is below white. |
| [Blend Linear Light](blend-linear-light.md) | Darkens or brightens Base by twice as much as Blend is below or above mid grey. |
| [Blend Overlay](blend-overlay.md) | Darkens the dark parts of Base and lightens the light parts by Blend. |
| [Blend Pin Light](blend-pin-light.md) | Replaces only the parts of Base that are lighter than a dark Blend, or darker than a light one. |
| [Blend Screen](blend-screen.md) | Lightens Base by Blend, as the Screen blend mode of an image editor does. |
| [Blend Soft Light](blend-soft-light.md) | Darkens Base a little where Blend is dark and lightens it where Blend is light, like a soft light. |
| [Contrast](contrast.md) | Pushes a color away from or toward mid grey. |
| [Desaturate](desaturate.md) | Blends a color toward grey by the amount set in Level. |
| [Gradient](gradient.md) | Maps a Value from 0 to 1 onto a color gradient that you edit in the **Inspector**. |
| [HSL to RGB](hsl-to-rgb.md) | Converts hue, saturation and lightness to a color. |
| [Hue Shift](hue-shift.md) | Turns the hue of a color round the color wheel. |
| [Luminance](luminance.md) | Returns how bright a color is, as one Float. |
| [Posterize](posterize.md) | Rounds Value down to a fixed number of even steps, for banded shading. |
| [RGB to HSL](rgb-to-hsl.md) | Converts a color to hue, saturation and lightness. |

## Landscape

| Node | Description |
| --- | --- |
| [Landscape Coordinates](landscape-coordinates.md) | Returns texture coordinates from the world X and Z position, for tiling textures across a landscape. |
| [Landscape Height](landscape-height.md) | Returns the height of the ground at each point, as its world Y position in world units (centimetres). |
| [Landscape Paint Layers](landscape-paint-layers.md) | Returns the paint weight of each of the four landscape paint layers at each point. |
| [Landscape Slope](landscape-slope.md) | Returns how steep the ground is, from 0 on flat ground to 1 on a vertical face. |

## User Interface

| Node | Description |
| --- | --- |
| [Ellipse](ellipse.md) | Returns masks for the ellipse that fits inside a rectangle, and the distance to its edge in pixels. |
| [Line](line.md) | Returns masks for a straight line with round ends, and the distance to its edge in pixels. |
| [Linear Progress](linear-progress.md) | Returns a mask that fills the element in a straight line, for progress bars and health bars. |
| [Polygon](polygon.md) | Returns masks for a regular polygon, such as a triangle, hexagon or octagon, and the distance to its edge in pixels. |
| [Radial Progress](radial-progress.md) | Returns a mask that fills the element like a clock hand sweeping around its centre, for cooldowns and round timers. |
| [Rounded Rectangle](rounded-rectangle.md) | Returns masks for a rectangle with rounded corners, and the distance to its edge in pixels. |
| [Star](star.md) | Returns masks for a star with any number of points, and the distance to its edge in pixels. |
| [User Interface Input](user-interface-input.md) | Returns where the current pixel sits on the element being drawn and on the screen, in 0 to 1 coordinates and in pixels. |

## Functions

| Node | Description |
| --- | --- |
| [Function Inputs](function-inputs.md) | Provides the values passed into a Material Function, with one output pin per declared input. |
| [Function Outputs](function-outputs.md) | Collects the results of a Material Function, with one input pin per declared output. |
| [Material Function](material-function.md) | Runs a Material Function, with pins that match the function's inputs and outputs. |

## Custom

| Node | Description |
| --- | --- |
| [Custom GLSL](custom-glsl.md) | Runs your own GLSL function body, with the inputs and outputs you define in the **Inspector**. |

## Reroute

| Node | Description |
| --- | --- |
| [Named Reroute](named-reroute.md) | Names the value wired into it so usages elsewhere in the graph can read it. |
| [Named Reroute Usage](named-reroute-usage.md) | Outputs the value wired into its Named Reroute. |
