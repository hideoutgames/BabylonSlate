---
asset: Material
---

# Material

A node graph that decides how a surface, landscape, particle, piece of text, 2D interface element or full-screen pass looks.

## Create

In the **Content Browser**, choose **New Asset > Rendering > Material**.

Or select Textures, right-click one and choose **Create Material**. Textures named like `Rock_albedo`, `Rock_normal` and `Rock_rough` make one Material with each wired to its input. See [Create from assets](../editor/content-browser.md#create-from-assets).

## Editor

Double-tap a Material to open it.

- **Graph**: place nodes with **Add Node** and wire them into the output node for the Material's domain. **Format** in the graph toolbar lays out what feeds the output, flowing in from the left ([Format](../scripting/index.md#format)).
- **Preview**: the Material on a shape. Pick **Cube**, **Sphere**, **Cylinder**, **Cone**, **Plane** or **Custom** to preview on one of your Models, which shows in the size it has in a game, with the camera as far away as it needs. **2D** shows the Material flat and facing you, stretched to fill the whole window as a User Interface Material is, lit by the same lights, with no orbit or zoom; Text, Decal, Particle and Post-Process Materials keep their own previews. A key light from the upper right and a soft fill light the shape, as they light thumbnails. The default sky behind the shape also lights it, so metallic and glossy Materials reflect it. A User Interface Material instead fills the whole Preview window as one flat element over a plain dark background, with no shape to pick and no orbit or zoom ([User Interface Materials](../graphics/materials.md#user-interface-materials)).
- **Inspector**: the Material's settings, or the selected node's properties. With several nodes selected, it shows the properties and input defaults they all have, such as **A** and **B** for an **Add** and a **Multiply**, with **Mixed Values** where they differ. An edit changes every selected node, and typing a sum such as `Mixed Values+4` changes each from its own value ([multi-selection](../start/editor-tour.md#scene-panels)).
- **Compiler Results**: problems with the graph, once you [compile](../scripting/index.md#compile-and-play) it. Tap one to jump to its node, or double-tap it to also bring **Graph** forward. Right-click or hold one to copy it.

While the Material does not compile, everything that uses it draws a pink and black checkerboard, in the Preview, the viewport and the game ([Materials that do not compile](../graphics/materials.md#materials-that-do-not-compile)).

Simple graphs refresh the Preview as you edit. For expensive graphs, Custom GLSL and post-process Materials, choose **Render** in the toolbar. **Compile** also draws a Preview that is out of date, to find the errors only the finished shader shows, such as a mistake in Custom GLSL. The Preview names such an error itself; the node shows it after **Compile**, and keeps it until the Material is drawn again. When the shader is not ready after 10 seconds, **Compiler Results** says that it took too long. A save never draws the Preview: with **Compile on Save** on, it shows the graph's own problems, and those of the finished shader only when the Preview has already drawn your latest edits. Otherwise **Compile** stays available after the save, to draw the Preview and look for them. With no node selected, the Inspector also shows the graph's cost: operations and texture samples.

When the Preview cannot draw, a red line at its bottom says why, for example when the device lacks a graphics feature the Preview needs. The line stays until the Preview draws again: the Material compiling successfully does not clear it, since the graph may be fine while the Preview still cannot show it.

## Preview a node

To see what one node outputs, right-click or hold it in the graph and choose **Preview Node**. For a node with several outputs, such as a **Texture Sample**, pick the output from the **Preview Node** submenu. With a keyboard, select one node and press <kbd>P</kbd>: it previews the node's first output, and pressing it again stops. The key does nothing while several nodes are selected ([Keyboard Shortcuts](../start/shortcuts.md#material)).

While a node is previewed:

- The Preview shows that output alone, unlit, instead of the Material. A Float is grey, a Vector2 shows X as red and Y as green, and a Vector4 or RGBA output shows its first three channels.
- An amber bar above the Preview reads **Previewing Node:** and the node's name, and an amber frame surrounds the shape. The node has an amber outline and a **Previewing** tag in the graph.
- Starting or stopping a node preview draws it at once, even for a graph that otherwise waits for **Render**. After that, the Preview follows your edits as it does for the Material. The Inspector's cost is still the whole Material's.

To return to the Material, choose **Stop Previewing** in the bar, or **Stop Previewing Node** from the menu of the previewed node or the output node. Deleting the previewed node also stops it. Previewing a node does not change the Material: it is not saved and is not an undo step. Texture outputs cannot be previewed, and Material Functions, which have no Preview, do not offer **Preview Node**.

## Pin types

Each pin is colored and labelled by the type of value it carries: **Float**, **Vector2**, **Vector3**, **Vector4**, **Texture**, **Cube Texture** or **Material Attributes** (a whole surface on one wire). Right-click a pin (hold it on touch) to see its type in full at the top of its menu.

- Math nodes such as **Add**, **Multiply**, **Mix** and **Degrees to Radians** work at the widest type among their inputs: the types wired in and the types of their unconnected inputs. Their output and connected inputs show that type.
- Any number connects to any numeric pin, and the value is widened or narrowed to fit. One rule applies everywhere a value changes width: on wires, to unconnected inputs' values, to Parameters whose type changes and in previews.
  - A **Float** fills every channel: 2 becomes (2, 2, 2), or (2, 2, 2, 2) as a Vector4 or RGBA.
  - A shorter vector keeps its channels and fills a missing X, Y or Z with 0 and a missing fourth channel (W or alpha) with 1: a Vector2 (0.3, 0.6) becomes (0.3, 0.6, 0) as a Vector3 or RGB, and (0.3, 0.6, 0, 1) as a Vector4 or RGBA.
  - A longer vector drops its last channels: (1, 2, 3) becomes (1, 2) as a Vector2.
- An unconnected math input is a **Float** until you convert it. To give it a vector value, right-click the pin and choose **Convert Pin**, then **Float**, **Vector2**, **Vector3** or **Vector4**. The pin's color and its fields in the **Inspector** follow the new type, and its value keeps what it can: a Float 2 becomes (2, 2, 2) as a Vector3, and a Vector3 (1, 2, 3) becomes 1 as a Float. Converting is one undo step.
- An unconnected input with blank fields uses a value of the node's own instead of 0. For example, a blank **Size** on **Rounded Rectangle** is the element's size, and a blank **Normal** on **Material Output** uses the Material's **Default Normals**. Type a value to replace it, 0 included. **Reset** in the **Inspector** blanks the input again.
- Converting never changes wires: any number still connects to any numeric pin. A connected input takes the node's type, and the type you chose applies again when you disconnect it. Connected inputs, outputs and the declared inputs of **Custom GLSL** and Material Function nodes do not offer **Convert Pin**.

## Named Reroutes

A Named Reroute carries a value across the graph by name instead of by a long wire.

1. In **Add Node**, choose **Create Named Reroute…** (under **Reroute**). The new node is named **Reroute**, **Reroute_1** and so on, and its title opens for renaming. Type a name and press <kbd>Enter</kbd>.
2. Wire any value into its **In** pin, Textures included.
3. To read the value elsewhere, search **Add Node** for the reroute's name and add it. The usage node outputs whatever is wired into the Named Reroute, as if wired straight from it.

- Each name has exactly one [Named Reroute](../scripting/material/named-reroute.md) and any number of [usages](../scripting/material/named-reroute-usage.md). Names are unique: a taken name gets **_1**, **_2** and so on, including on copied and pasted reroutes.
- Rename a reroute by double-clicking its title, with **Rename** in its menu, or in the **Inspector**'s **Name**. Every usage takes the new name.
- Its **Color** in the **Inspector** colors the headers of the reroute and all its usages.
- Double-click a usage, or choose **Select Declaration** in its menu, to go to its Named Reroute.
- A usage that feeds back into its own Named Reroute, directly or through other nodes and reroutes, is an error in **Compiler Results**. So is a usage whose Named Reroute was deleted, which shows **Missing Reroute**.
- Named Reroutes belong to one graph: a Material's are not visible in a Material Function, and each Material Function has its own.
- Reroutes cost nothing: the Material compiles as if the wires were direct.

## Settings

With no node selected, the **Inspector** shows these settings. Some apply to only some domains.

| Setting | Description |
| --- | --- |
| Domain | **Surface** (meshes and models), **Landscape**, **Post-Process** (full-screen passes), **Particle**, **Text** (2D text in Scene Layers), **Decal** (projected by a [Decal](../components/decal.md) or [Spawn Decal](../scripting/class/spawn-decal.md)) or **User Interface** (2D Materials, 2D Panels, 2D Buttons, 2D Joysticks and 2D controls in Scene Layers). Changing it removes nodes the new domain does not support; between Surface and Decal the output node keeps the wires both outputs have, and User Interface Output keeps what fed the old output's color and Opacity. |
| Shading Model | **PBR** (lit) or **Unlit**. Surface, Landscape and Decal. |
| Blend Mode | **Opaque**, **Masked**, **Translucent**, **Additive** or **Multiply** (Surface, Landscape and Decal); User Interface and Text offer **Translucent**, **Additive** and **Multiply**. Opaque ignores Opacity; Masked cuts out by it (or by Alpha Clip) and is solid elsewhere; Translucent and Additive blend by it. Multiply darkens what is behind by the color, scaled by Opacity; on Scene Layers see [Multiply on Scene Layers](#multiply-on-scene-layers). Not shown for Particle or Post-Process: particle emitters set their own blending, and a post-process pass replaces the picture. |
| Alpha Cutoff | Masked only. Pixels with lower opacity are cut out. Under [MSAA](../graphics/post-processing.md#anti-aliasing) the cut-out edges are smoothed (not on decals). |
| Two Sided | Draws back faces too. Surface and Landscape. |
| Default Normals | **Model Normals** or **Flat Normals**, used when the Normal input is unconnected. Surface and Landscape. |
| Use Material Attributes | The output node takes one wire with the whole surface in place of an input for each value. See [**Make Material Attributes**](../scripting/material/make-material-attributes.md). What was connected moves to one, and comes back when you turn it off: behind any other node, such as a blend, through a [**Break Material Attributes**](../scripting/material/break-material-attributes.md). Surface, Landscape and Decal. |
| Bounds Padding (Local) | Enlarges culling bounds for Materials that move vertices, so displaced meshes do not vanish at screen edges. Surface and Landscape. |
| Emit Light | Objects with this Material light what is near them. Off by default. Surface only. See [Light from glowing Materials](../graphics/lighting.md#light-from-glowing-materials). |
| Light Color | With Emit Light on. **From Emissive** takes the color the Material shows, as long as colors and parameters alone decide it. **Custom** takes the one you pick. |
| Custom Light Color | With Light Color on Custom. |
| Light Intensity | With Emit Light on. Multiplies the light that the object's size and color give. Default 1. |
| Light Range | With Emit Light on. How far past the object its light reaches, in centimetres. Default 500 (5 m). |

Each domain has its own output node: [Material Output](../scripting/material/material-output.md) for Surface and Landscape, [Post-Process Output](../scripting/material/post-process-output.md), [Particle Output](../scripting/material/particle-output.md), [Text Output](../scripting/material/text-output.md), [Decal Output](../scripting/material/decal-output.md) and [User Interface Output](../scripting/material/user-interface-output.md).

Text and User Interface Materials are always unlit and two-sided, so a User Interface Material shows only **Domain** and **Blend Mode**.

A Decal Material previews projected onto a floor and a ball. In its graph, [UV](../scripting/material/uv.md) gives the decal's projected coordinates and World Position and World Normal the surface under it. A Per Instance parameter is an ordinary parameter in a Decal Material: each decal's own Tint and Opacity are its per-decal values.

## Multiply on Scene Layers

A User Interface Material (on a **2D Material**, a material **2D Panel** and the other 2D components that take one), a Text Material, or a Surface Material on a mesh in a layer, set to **Multiply**, works on a [Scene Layer](../scenes/scene-layers.md) too.

- **Without Scene Layer post-processing**: everything already drawn beneath the visual, the world, lower layers and the layer's own earlier visuals, is multiplied by its color times the component's **Tint**, scaled by Opacity and the Tint's alpha. White, or Opacity 0, leaves it unchanged. For text the color is the Text Output's color where the glyphs are.
- **With [Scene Layer post-processing](../scenes/scene-layers.md#scene-layer-post-processing) on**: Multiply only darkens. The color is replaced by its brightness, a grey, and everything drawn beneath it, the layers below and what shows through them, is darkened by that grey before the passes run. A grey Material looks the same either way; a colored one loses its hue here.

The editor's Scene Layer view draws the layer over a neutral mid grey, so a Multiply visual shows what it does there; in the game the world is beneath it.

## Where each domain goes

Every Material field takes Materials of one domain, and its picker lists only those, with the Material Instances whose root Material has that domain.

| Domain | Fields |
| --- | --- |
| Surface | **Material** on a Mesh, Dynamic Runtime Mesh, Cable or Mirror, including a 3D mesh in a Scene Layer; a Model's material slots; a Foliage Model's **Material**; a Water's **Custom Material**; the **Set Material Instance** node |
| Landscape | **Landscape Material** |
| Decal | **Material** on a Decal; the **Spawn Decal** node |
| Portal | **Material** on a Portal |
| Text | **Text Material** on 2D Text and 2D Rich Text |
| User Interface | Scene Layer **Material** fields: 2D Material, 2D Panel (Source set to Material), 2D Button state Materials, 2D Joystick and the 2D controls' part Materials |
| Particle | an emitter's **Material** |
| Post-Process | **Post-Process Passes** (Scene and Scene Layers); the **Material** of a Scene Layer post-processing panel; the Register and Unregister Post-Processing nodes |

- Paste refuses a Material of another domain, as the picker does.
- While you Simulate, the **Inspector** filters a running component's **Material** the same way.
- A field that already holds a Material of another domain, for example after its Material's **Domain** changed, shows an error under it until you pick another. A node pin that does shows an error in **Compiler Results**.

## Notes

- Add a [Float Parameter](../scripting/material/float-parameter.md), [Vector2 Parameter](../scripting/material/vector2-parameter.md), [Vector3 Parameter](../scripting/material/vector3-parameter.md), [Vector4 Parameter](../scripting/material/vector4-parameter.md), [Color Parameter](../scripting/material/color-parameter.md), [Texture Parameter](../scripting/material/texture-parameter.md) or [Cube Texture Parameter](../scripting/material/cube-texture-parameter.md) to expose a value to Material Instances and scripts.
- Assign a Material to a [Mesh component's](../components/mesh.md) **Material** field. 2D components in Scene Layers take a User Interface Material instead ([User Interface Materials](../graphics/materials.md#user-interface-materials)).
- In CEL projects, lit Surface Materials switch to CEL lighting automatically.

## Related

- [Materials](../graphics/materials.md)
- [Material Instance](material-instance.md)
- [Material Function](material-function.md)
- [Material nodes](../scripting/material/index.md)
