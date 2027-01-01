# Particle Graph Nodes

Nodes for Particle Graph emitters, grouped as in **Add Node**.

## Emitter

| Node | Description |
| --- | --- |
| [Create Particle](create-particle.md) | Starts the Particle chain and sets each new particle's speed, lifetime, color, size and angle. |
| [Emitter Output](emitter-output.md) | Ends the Particle chain and sets how many particles the emitter spawns each second. |

## Shape

| Node | Description |
| --- | --- |
| [Box Shape](box-shape.md) | Spawns particles at random points inside a box and launches them between two directions. |
| [Cone Shape](cone-shape.md) | Spawns particles inside a cone that opens along the emitter's Y axis and launches them outwards. |
| [Cylinder Shape](cylinder-shape.md) | Spawns particles inside a cylinder along the emitter's Y axis and launches them outwards. |
| [Mesh Shape](mesh-shape.md) | Spawns particles on the surface of a mesh and launches them along the surface or between two directions. |
| [Point Shape](point-shape.md) | Spawns particles at the emitter and launches them in a direction picked between two vectors. |
| [Sphere Shape](sphere-shape.md) | Spawns particles inside a sphere around the emitter and launches them outwards. |

## Update

| Node | Description |
| --- | --- |
| [Align Angle](align-angle.md) | Rotates each particle so its up direction follows its direction of travel on screen. |
| [Animate Sprite Sheet](animate-sprite-sheet.md) | Steps each particle through the cells of the Sprite Sheet as it ages. |
| [Apply Velocity](apply-velocity.md) | Moves every particle along its direction each frame. |
| [Fade to Dead Color](fade-to-dead-color.md) | Blends each particle from its color to its dead color over its lifetime. |
| [Spawn Emitter](spawn-emitter.md) | Plays another emitter at a particle's position when Condition is not 0, for example a spark burst where each particle dies. |
| [Sprite Sheet](sprite-sheet.md) | Draws each particle as one cell of a sprite sheet: a texture divided into a grid of equal frames. |
| [Update Angle (Degrees)](update-angle-degrees.md) | Sets the rotation of every particle each frame, in degrees. |
| [Update Angle (Radians)](update-angle.md) | Sets the rotation of every particle each frame, in radians. |
| [Update Color](update-color.md) | Sets the color of every particle each frame. |
| [Update Direction](update-direction.md) | Sets the velocity of every particle each frame. |
| [Update Dynamic Parameters](update-dynamic-parameters.md) | Sets, for every particle each frame, the four numbers the Dynamic Parameter node of the emitter's Material reads. |
| [Update Position](update-position.md) | Sets the position of every particle each frame. |
| [Update Scale](update-scale.md) | Sets the width and height scale of every particle each frame. |
| [Update Size](update-size.md) | Sets the size of every particle each frame. |
| [Update Sprite Cell](update-sprite-cell.md) | Sets the Sprite Sheet cell of every particle each frame. |

## Forces

| Node | Description |
| --- | --- |
| [Attractor](attractor.md) | Pulls every particle towards a point, more strongly the closer it gets. |
| [Gravity](gravity.md) | Accelerates every particle by changing its direction each frame. |
| [Noise](noise.md) | Pushes each particle with a random force read from a noise texture, so particles drift apart unevenly. |

## Particle Attributes

| Node | Description |
| --- | --- |
| [Age](age.md) | Returns the seconds since the particle was born. |
| [Angle (Degrees)](angle-degrees.md) | Returns the current rotation of the particle in degrees. |
| [Angle (Radians)](angle.md) | Returns the current rotation of the particle in radians. |
| [Dead Color](dead-color.md) | Returns the dead color that the particle was created with. |
| [Direction](direction.md) | Returns the current velocity of the particle in centimetres per second. |
| [Initial Color](initial-color.md) | Returns the color the particle was created with. |
| [Lifetime](lifetime.md) | Returns the total lifetime of the particle in seconds. |
| [Normalized Age](normalized-age.md) | Returns how far through its life the particle is, from 0 at birth to 1 at death. |
| [Particle Color](particle-color.md) | Returns the current color of the particle. |
| [Position](position.md) | Returns the current position of the particle in world space. |
| [Scale](scale.md) | Returns the current width and height scale of the particle. |
| [Scaled Direction](scaled-direction.md) | Returns the particle's direction multiplied by the seconds simulated this frame. |
| [Size](size.md) | Returns the current size of the particle. |

## System Values

| Node | Description |
| --- | --- |
| [Camera Position](camera-position.md) | Returns the world-space position of the active camera. |
| [Delta Time](delta-time.md) | Returns the seconds simulated in the current frame. |
| [Emitter Position](emitter-position.md) | Returns the world-space position of the emitter. |
| [Time](time.md) | Returns the seconds since the emitter started. |

## Constants

| Node | Description |
| --- | --- |
| [Color](color.md) | Returns a fixed color, including alpha, that you set in the **Inspector**. |
| [Float](float.md) | Returns a fixed number that you set in the **Inspector**. |
| [Vector2](vector2.md) | Returns a fixed Vector2 that you set in the **Inspector**. |
| [Vector3](vector3.md) | Returns a fixed Vector3 that you set in the **Inspector**. |

## Parameter

| Node | Description |
| --- | --- |
| [Global Parameter](global-parameter.md) | Returns one parameter of a Global Parameter Collection, a value the whole game shares. |
| [Parameter](parameter.md) | Returns a graph parameter: a value that gameplay can change while the emitter runs. |

## Utility

| Node | Description |
| --- | --- |
| [Gradient](gradient.md) | Returns a value sampled from a gradient of 2 to 8 stops at a position from 0 to 1. |
| [Local Variable](local-variable.md) | Keeps the first value it reads and returns it again, so a random or computed value is read once and reused. |
| [Random](random.md) | Returns a random value between a minimum and a maximum. |
| [Reroute](reroute.md) | A knot that tidies a wire. It takes the type of what is wired to it and costs nothing. |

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
| [Ceiling](ceiling.md) | Rounds the input up to the nearest whole number. |
| [Clamp](clamp.md) | Limits a value so that it stays between a minimum and a maximum. |
| [Cosine (Degrees)](cosine-degrees.md) | Returns the cosine of an angle in degrees. |
| [Cosine (Radians)](cosine.md) | Returns the cosine of an angle in radians. |
| [Degrees to Radians](degrees-to-radians.md) | Converts the input from degrees to radians. |
| [Divide](divide.md) | Divides one value by another, component by component. |
| [Exponential](exponential.md) | Returns e raised to the power of the input. |
| [Exponential 2](exponential-2.md) | Returns 2 raised to the power of the input. |
| [Floor](floor.md) | Rounds the input down to the nearest whole number. |
| [Fraction](fraction.md) | Returns the part of the input after the decimal point. |
| [Lerp](lerp.md) | Blends from one value to another by an amount between 0 and 1. |
| [Logarithm](logarithm.md) | Returns the natural logarithm of the input. |
| [Maximum](maximum.md) | Returns the larger of two values, component by component. |
| [Minimum](minimum.md) | Returns the smaller of two values, component by component. |
| [Modulo](modulo.md) | Returns the remainder after dividing one Float by another. |
| [Multiply](multiply.md) | Multiplies two values together, component by component. |
| [Negate](negate.md) | Flips the sign of the input. |
| [Normalized Lerp](normalized-lerp.md) | Blends from one direction to another by an amount between 0 and 1 and returns the result at length 1. |
| [One Minus](one-minus.md) | Returns the result of subtracting the input from 1. |
| [Power](power.md) | Raises a base to the power of an exponent. |
| [Radians to Degrees](radians-to-degrees.md) | Converts the input from radians to degrees. |
| [Reciprocal](reciprocal.md) | Returns the result of dividing 1 by the input. |
| [Round](round.md) | Rounds the input to the nearest whole number. |
| [Sign](sign.md) | Returns -1, 0 or 1 depending on the sign of the input. |
| [Sine (Degrees)](sine-degrees.md) | Returns the sine of an angle in degrees. |
| [Sine (Radians)](sine.md) | Returns the sine of an angle in radians. |
| [Smooth Step](smooth-step.md) | Returns 0 below the first edge, 1 above the second, and a smooth curve in between. |
| [Square Root](square-root.md) | Returns the square root of the input. |
| [Step](step.md) | Returns 0 when a value is below an edge, and 1 otherwise. |
| [Subtract](subtract.md) | Subtracts one value from another, component by component. |
| [Tangent (Degrees)](tangent-degrees.md) | Returns the tangent of an angle in degrees. |
| [Tangent (Radians)](tangent.md) | Returns the tangent of an angle in radians. |

## Vector

| Node | Description |
| --- | --- |
| [Combine](combine.md) | Builds a Vector2, Vector3 or Color from separate Float values. |
| [Distance](distance.md) | Returns the straight-line distance between two Vector3 positions. |
| [Dot Product](dot-product.md) | Returns the dot product of two Vector3 values. |
| [Length](length.md) | Returns the length of a Vector3. |
| [Split](split.md) | Splits a Vector2, Vector3 or Color into separate Float components. |

## Logic

| Node | Description |
| --- | --- |
| [Condition](condition.md) | Returns one of two values depending on how two numbers compare. |
