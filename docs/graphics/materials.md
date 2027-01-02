# Materials

A [Material](../assets/material.md) is a node graph that decides how a surface, particle, text, 2D interface element or full-screen effect looks. [Material Instances](../assets/material-instance.md) reuse a Material with different parameter values, and [Material Functions](../assets/material-function.md) package node groups for reuse.

## Create a Material

1. In the **Content Browser**, create a **Material** (in the **Rendering** group of the **New Asset** menu). It opens at once.
2. Choose **Add Node** in the graph and wire nodes into the output node, such as [Material Output](../scripting/material/material-output.md).
3. Check the result in **Preview**. Pick a preview shape (**Cube**, **Sphere**, **Cylinder**, **Cone**, **Plane**), **2D** to see the Material flat and front-on, filling the window, or **Custom** to preview on one of your Models.
4. Save, then assign the Material to a [Mesh](../components/mesh.md) component's **Material** field.

Simple graphs refresh the preview as you edit. Expensive graphs, Custom GLSL and post-process Materials wait until you choose **Render** in the toolbar. Problems appear in **Compiler Results**; select one to jump to its node. To check one step of the graph, right-click a node and choose **Preview Node** ([Preview a node](../assets/material.md#preview-a-node)).

## Domains and settings

With no node selected, the **Inspector** shows the Material's settings.

| Domain | Use it for | Output node |
| --- | --- | --- |
| **Surface** | Meshes and models | [Material Output](../scripting/material/material-output.md) |
| **Landscape** | Landscapes, with paint-layer nodes | [Material Output](../scripting/material/material-output.md) |
| **Post-Process** | Full-screen scene passes | [Post-Process Output](../scripting/material/post-process-output.md) |
| **Particle** | The look of particle emitters | [Particle Output](../scripting/material/particle-output.md) |
| **Text** | 2D text in Scene Layers | [Text Output](../scripting/material/text-output.md) |
| **Decal** | [Decals](../components/decal.md) projected onto surfaces | [Decal Output](../scripting/material/decal-output.md) |
| **User Interface** | 2D Materials, 2D Panels, 2D Joysticks and 2D controls in Scene Layers | [User Interface Output](../scripting/material/user-interface-output.md) |
| **Portal** | The shape and glow of a [Portal](../components/portal.md#shape-the-opening) | [Portal Output](../scripting/material/portal-output.md) |

Changing the domain removes nodes the new domain does not support.

| Setting | Description |
| --- | --- |
| **Shading Model** | **PBR** (lit) or **Unlit**. Surface, Landscape and Decal only. |
| **Blend Mode** | **Opaque**, **Masked**, **Translucent**, **Additive** or **Multiply** (darkens what is behind by the color; Surface, Landscape and Decal). User Interface and Text Materials offer **Translucent**, **Additive** and **Multiply** ([Multiply on Scene Layers](../assets/material.md#multiply-on-scene-layers)). Portal Materials offer **Masked** and **Translucent**. Particle emitters set their own blending. |
| **Alpha Cutoff** | Masked only. Pixels with lower opacity are cut out. |
| **Two Sided** | Draws back faces too. Surface and Landscape only. |
| **Default Normals** | **Model Normals** or **Flat Normals** when the Normal input is unconnected. Flat Normals shade each triangle as a flat face. Surface and Landscape only. |
| **Use Material Attributes** | The output node takes one wire with the whole surface, so a Material Function can return it and two can be blended. See [**Make Material Attributes**](../scripting/material/make-material-attributes.md). Surface, Landscape and Decal only. |
| **Bounds Padding (Local)** | Enlarges culling bounds for Materials that move vertices, so displaced meshes do not vanish at screen edges. Surface and Landscape only. |

In CEL projects, lit Surface Materials switch to CEL lighting automatically. Unlit and post-process Materials keep their own shading.

## User Interface Materials

A User Interface Material draws a flat 2D element of a Scene Layer, such as a panel, a button background, a health bar or a cooldown dial.

- **Where to use it**: the **Material** of a [2D Material](../components/2d-material.md), a [2D Panel](../components/2d-panel.md) with **Source** set to Material, the Materials of a [2D Joystick](../components/2d-joystick.md), and the Materials of the 2D controls, such as a [2D Slider](../components/2d-slider.md) or a [2D Progress Bar](../components/2d-progress-bar.md). Their pickers list only User Interface Materials and their Material Instances, and these components draw no other domain. A 3D mesh placed in a Scene Layer still uses a Surface Material.
- **Output**: wire the color into **Color** and the shape into **Opacity** on [User Interface Output](../scripting/material/user-interface-output.md). The Material is always unlit and two-sided, and **Blend Mode** is **Translucent** or **Additive**.
- **Tint and opacity**: the component's **Tint** and **Opacity** multiply the Material's color and opacity, so one Material can be faded or tinted per element.
- **Pixels**: [User Interface Input](../scripting/material/user-interface-input.md) gives the element's size and each pixel's position in pixels, from the element's top left, with Y growing downward. [Rounded Rectangle](../scripting/material/rounded-rectangle.md), [Ellipse](../scripting/material/ellipse.md), [Linear Progress](../scripting/material/linear-progress.md) and [Radial Progress](../scripting/material/radial-progress.md) build antialiased shapes and fills from them, so corners and borders stay sharp at any size. Pixels are pixels of the screen in Play.
- **Preview**: the **Preview** window shows the Material as one element that fills the window, as if the window were the element. There is no shape to pick and no orbit or zoom. Pixel sizes in the preview are pixels of the Preview window.

## Parameters

Parameters are the values you can change per instance or from scripts.

1. Add a [Float Parameter](../scripting/material/float-parameter.md), [Vector2 Parameter](../scripting/material/vector2-parameter.md), [Vector3 Parameter](../scripting/material/vector3-parameter.md), [Vector4 Parameter](../scripting/material/vector4-parameter.md), [Color Parameter](../scripting/material/color-parameter.md), [Texture Parameter](../scripting/material/texture-parameter.md) or [Cube Texture Parameter](../scripting/material/cube-texture-parameter.md).
   They are listed under **Parameter** in **Add Node**. You can also right-click a Float, Vector2, Vector3, Vector4 or Color constant, or long-press it, and choose **Convert to Parameter**; **Convert to Constant** turns a parameter back.
2. Name it: double-click its title in the graph, choose **Rename** in its menu, or set its **Parameter Name** in the **Inspector**. A new parameter is named **Parameter**; names are case-sensitive and unique in the graph, and a name that is already taken gets **_1**, **_2** and so on. A copied or pasted parameter gets a free name the same way.
3. Set its **Type** and default value in the Inspector. Changing the type resizes the default and removes wires the new type cannot carry.

For a value the whole game shares, such as a sky tint every Material follows, add a [Global Parameter](../scripting/material/global-parameter.md) node and pick a parameter of a [Global Parameter Collection](../assets/global-parameter-collection.md) in the **Inspector**. Class graphs change it with **Set Global Color Parameter** and the Float and Vector versions.

For a part of the graph that only some instances need, such as a moss layer, add a [Static Switch Parameter](../scripting/material/static-switch-parameter.md): an instance that leaves the part out does not pay for it.

For a fixed texture, a [Texture Sample](../scripting/material/texture-sample.md) node can also pick its Texture directly. An unconnected UV uses the mesh's UVs, or screen UVs in a post-process Material.

## Named Reroutes

To carry a value across a large graph without long wires, give it a name with a Named Reroute and read it anywhere in the same graph with its usages. See [Named Reroutes](../assets/material.md#named-reroutes).

## Material Instances

1. Create a **Material Instance** and set **Parent** to a Material or another Material Instance.
2. Each parent parameter appears with its inherited value. Edit a row to override it; reset it to inherit again.
3. **Remove Unused** clears overrides the parent no longer has.

Instances never recompile the shader, so they are cheap to create and switch. The one exception is an instance that turns a [Static Switch Parameter](../scripting/material/static-switch-parameter.md): it compiles a shader once, and shares it with every instance that makes the same choices. Every Material picker also lists instances of the matching domain.

## Material Functions

A Material Function is a reusable subgraph. Define its pins with [Function Inputs](../scripting/material/function-inputs.md) and [Function Outputs](../scripting/material/function-outputs.md), then call it from a Material with a [Material Function](../scripting/material/material-function.md) node. Renaming a pin does not break callers. Parameters inside a function are internal; to change a value from outside, expose it as a function input.

## Materials that read the scene's depth

A Surface Material can read how far behind it the scene is, to draw a line or a soft edge where it meets other objects: [Depth Fade](../scripting/material/depth-fade.md) gives a fade over a distance, and [Scene Depth](../scripting/material/scene-depth.md) and [Pixel Depth](../scripting/material/pixel-depth.md) give the depths to build your own. See [Custom water on any mesh](water.md#custom-water-on-any-mesh) for a foam line.

Such a Material works with every **Blend Mode**. An **Opaque** or **Masked** one is drawn after the rest of the solid scene, so that there is something behind it to read. It still looks solid, hides what is behind it, casts and receives shadows and takes fog, with these differences:

- Other surfaces that read the scene's depth, and built-in water, do not see it. Built-in water in front of it hides it where [Water Refraction](water.md#water-quality) is on, and where two such surfaces cross, neither draws a line on the other.
- Decals do not show on it.

While such a Material is in view, the scene's depth is kept for it to read, which costs a little on every quality level. A scene without one pays nothing. Not available in **Landscape** Materials: the ground is what the others read.

## Materials that show the scene behind them

A see-through Surface Material can read the picture behind it and show it changed: bent as through glass, tinted, or blurred by a few reads side by side. [Scene Color](../scripting/material/scene-color.md) gives the picture, and its page says how to set up glass.

The **Blend Mode** must be **Translucent**, **Additive** or **Multiply**. The surface then draws after the solid scene, whose picture it reads. Other see-through surfaces, particles and water are not in that picture.

While such a Material is in view, the view copies its picture once a frame, at full size. That takes one pass over the screen and 8 bytes of memory for each pixel, about 16 MB at 1920 by 1080, on every quality level. The memory is taken as soon as the scene has loaded such a Material, also for an object that is out of view or that only a script spawns. [Water](water.md) in the same view reads the same copy where its quality level refracts. A scene without such a Material pays nothing.

Each [Mirror](../components/mirror.md), planar [water](water.md) reflection, [Reflection Probe](../components/reflection-probe.md) and [Render Target Capture](../components/render-target-capture.md) that shows such a Material copies its own picture when it draws. Those copies are as large as the picture, so a Mirror with a lower **Resolution Scale** pays less.

Phones and tablets pay more for the pass than computers do: their graphics chips draw the picture in small tiles, and must put it away and fetch it again around the copy. Built-in water with refraction and [decals](../components/decal.md) cause the same once for the view, and share it.

## Custom GLSL

The [Custom GLSL](../scripting/material/custom-glsl.md) node runs your own GLSL function body. Define typed inputs and outputs in the Inspector, return the first output and assign any extra outputs by name. Texture inputs arrive as samplers you can read with `texture2D`.

Use **Render** after editing Custom GLSL. If compilation fails, a [checkerboard](#materials-that-do-not-compile) draws instead and Compiler Results lists each shader error on its own row, with its line in the **Function Body** when it is known.

To turn existing fragment GLSL into an editable node graph, enable the Experimental **GLSL to Material** extension. See [Extensions](../projects/extensions.md).

## Materials that do not compile

A Material whose graph has an error, or whose shader the device cannot compile, draws as an unlit pink and black checkerboard until you fix it. Every object that uses it shows the checkerboard: meshes, landscapes, decals, particles, 2D Text and 2D components. The **Preview**, the viewport, Play, Preview Build and exported games all show it, and the game keeps running.

- The error is reported once for each Material, not for each object, and names the Material and the node at fault. The Material's **Compiler Results** list it, Play adds it to the **Output Log** and the **Preview Session Report**, and an exported game adds it to its own log.
- Once the Material compiles again, the viewport and the **Preview** draw it in place of the checkerboard.
- A Post-Process Material that does not compile is skipped instead, so it never covers the game.

A Material Instance shows the checkerboard while its parent Material does not compile. A missing Texture is a different problem and never shows it.

## Change Materials from scripts

Read a Mesh component's **Material Object** variable with **Get Material Object**, then use:

- [Set Material Float Parameter](../scripting/class/set-material-float-parameter.md), [Set Material Vector2 Parameter](../scripting/class/set-material-vector2-parameter.md), [Set Material Vector3 Parameter](../scripting/class/set-material-vector3-parameter.md), [Set Material Vector4 Parameter](../scripting/class/set-material-vector4-parameter.md), [Set Material Color Parameter](../scripting/class/set-material-color-parameter.md) and [Set Material Texture Parameter](../scripting/class/set-material-texture-parameter.md) to change a named parameter.
- The matching Get and Reset nodes, such as [Reset Material Float Parameter](../scripting/class/reset-material-float-parameter.md), to read a value or return to the default.
- [Set Material Instance](../scripting/class/set-material-instance.md) to swap a mesh to another instance. The old Material stays until the new one is ready. One that cannot be loaded ends the graph there with an error.

Parameter changes affect only that mesh component. Other meshes using the same Material, and the asset itself, are unchanged.

## Related pages

- [Post-Processing](post-processing.md#scene-passes) for post-process Materials.
- [Particles](particles.md#look) for particle Materials.
- [Landscape and Foliage](../scenes/landscape.md) for Landscape Materials.
- [Models](models.md#materials) for model material slots.
