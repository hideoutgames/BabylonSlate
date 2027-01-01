# Models

Models are imported 3D meshes. Importing one can also create its Materials, Textures, a Skeleton and one Animation per clip. Haptic generates simpler levels of detail for distant models automatically.

## Import a model

Import `.glb` or `.gltf` files, or `.fbx`, `.obj` and `.stl` files, which are converted on import. See [Importing](../editor/importing.md) for import settings.

When a file refers to texture files outside it, pick them together with the model. Textures you leave out are skipped and the model imports without them.

| Created asset | When |
| --- | --- |
| [Model](../assets/model.md) | Always. |
| [Material](../assets/material.md) and [Texture](../assets/texture.md) assets | For the file's materials and images. A file with no materials gets one plain grey Material, or one that shows its vertex colors. |
| [Skeleton](../assets/skeleton.md) | When the model is rigged with a skin, or built from parented mesh parts. |
| [Animation](../assets/animation.md) | One per animation clip in the file. A clip that only [moves textures](#moving-textures) gets none. |

Collision meshes in the file become the Model's colliders and are not drawn. See [Collision meshes](../assets/model.md#collision-meshes).

## Place a model

- Drag a Model from **Place Actors > Project**, or add a [Mesh](../components/mesh.md) component and pick the Model in **Asset**.
- Without an **Asset**, a Mesh component draws a primitive chosen in **Mesh Kind**.
- For more basic shapes as Models, such as a cone, capsule, wedge or subdivided plane, turn on the bundled [Editor Primitives](../projects/plugins.md#editor-primitives) plugin.

## Materials

A Model has one material slot per material in the file.

- In the Model's editor, each slot shows its Material. An empty slot shows **None** and draws the grey checker.
- A Model's and an Animation's previews and thumbnails draw each slot with its Material.
- On a Mesh component, **Material** replaces every slot for that one actor. Choose **Model Materials** to go back to the Model's slots, or **None** for the engine's grey checker.
- Meshes with no Material draw a grey checker, so missing materials are easy to spot. Its squares are 25 cm wide and line up with the world, not the mesh: scaling a mesh never stretches them, and neighbouring meshes' squares line up. A moving mesh slides under its squares. Far away and at grazing angles the squares blend into an even grey, so distant surfaces do not shimmer. The checker is lit like any other surface, so a 3D scene needs a [light](lighting.md) for it to show. A new Scene and a **Blank** project's scene have none: add a light, or the meshes draw black.

Haptic never draws the material stored in the file, in scenes, Play, previews or thumbnails: the import turns each one into a Material asset, and the slot draws that. Each imported Material is a graph you can edit: base color, metallic, roughness, normal, emission and occlusion, with the file's opacity and sidedness. Features the file uses that Haptic does not draw, such as clear coat, transmission or sheen, are left out, and the import names them with the materials that use them. Colors painted on a mesh's vertices multiply the base color through a [**Vertex Color**](../scripting/material/vertex-color.md) node. Images the file samples with nearest filtering, as pixel-art models do, import with the **Pixel Art** usage and keep their hard-edged texels.

A file's occlusion texture goes into the **Ambient Occlusion** input of [**Material Output**](../scripting/material/material-output.md). It darkens the light that comes from all around, which is the fill light, the [environment lighting](lighting.md#environment-lighting) and reflections, and no light that has a direction. A bright color keeps more light in a crease than a dark one, because its walls pass light on to each other: where the texture says 0.5, a light grey keeps about 0.7 of that light and black keeps 0.5. Models imported with an earlier version have the texture on **Environment Influence**, which takes the same share from every color and leaves the fill light whole. They keep that look until you import them again, so next to a new import their creases are darker under a sky and lighter under a fill light.

A texture on the file's second UV set reads it through a [**UV**](../scripting/material/uv.md) node on **UV 1**, and a texture the file offsets, scales or rotates goes through a [**Transform UV**](../scripting/material/transform-uv.md) node. How the file wraps a texture and whether it uses mipmaps become [settings of the Texture](../assets/texture.md#settings). An image that the file samples in more than one way becomes a Texture for each, named for what sets it apart, such as `Tree_Bark_Clamp`. A texture on a third or later UV set leaves that slot empty, so it draws the grey checker. So does a mesh that names no material in a file that has some. Points and lines in a file are not drawn. The import says when a file has any of these.

When a file stores no normals for a mesh, Haptic shades that mesh flat, as glTF requires, so its faces look faceted. Include normals in the file for smooth shading.

See [Materials](materials.md) to edit imported Materials or make your own.

### Moving textures

A clip in a glTF file that only moves textures, such as flowing water or a flame made of several pictures, plays in the imported Materials. It repeats with the game's [**Time**](../scripting/material/time.md) wherever the Material is drawn, so you do not start it, and it does not become an Animation. To change its speed, open the Material and put a [**Multiply**](../scripting/material/multiply.md) node between **Time** and **Modulo**: a **B** of 2 plays it twice as fast.

The texture stands still, and the clip becomes an Animation that does not move it, when:

- The clip also poses bones or meshes.
- Another clip moves the same texture.
- The movement has more than 64 steps.

## Skeletons and animation clips

- A **Skeleton** shows the model's bones; select a bone in its **Inspector** to highlight it.
- An **Animation** previews one clip on its model. Turn on **Show Bones** to see the bones instead of the mesh.
- To reuse clips on another character, select Animation assets in the **Content Browser**, choose **Retarget…** and pick the target Skeleton.

To play clips in a game, use an [Animation Graph](../assets/animation-graph.md) with the [Animation Graph](../components/animation-graph.md) component. Bone sockets are covered by [Attach to Bone](../scripting/class/attach-to-bone.md).

## Automatic LOD

Haptic simplifies eligible meshes when a model loads and switches to simpler versions as the model gets smaller on screen.

- Turn it on or off per Model with **Auto LOD** under **Level of Detail** in the Model's editor. It is on by default.
- The shapes of a [Mesh](../components/mesh.md) component get simpler levels the same way.
- A mesh of at least 1024 triangles always gets simpler levels. A lighter one, down to 32 triangles, gets them when many copies draw together: [foliage](../components/foliage.md) of one Model, or placed copies with the same Material, that add up to about 33,000 triangles.
- Levels take over when the sphere around the model's bounding box shrinks below 1/2, 1/4, 1/8, 1/16 and about 1/29, 1/57 and 1/114 of the view height. That sphere is larger than the model: 1.7 times as high for a ball. A mesh skips a level that would save too little, and one that bends (a Skeleton or morph targets) stops at 1/8. **LOD Distance Scale** moves these switch points.
- Up close, a model always draws as it was imported.

Settings for every model are in the **Geometry** group of **Engine Settings > Scalability**, for this device:

| Setting | Low | Medium | High | Ultra |
| --- | --- | --- | --- | --- |
| **Auto LOD** | On | On | On | On |
| **LOD Distance Scale** | 0.75 | 1.25 | 1.5 | 2 |

Higher LOD Distance Scale values keep full detail farther away (range 0.25 to 4). Turning **Auto LOD** off there draws full detail everywhere, whatever each Model sets.

Limits:

- LOD reduces triangles, not draw calls. Copies that share a draw split into one for each level they show.
- Shapes with nothing to spare, such as a Cube, draw at full detail at any distance.
- Levels switch without a cross-fade.
- Model previews and thumbnails always use full detail.
- Meshes that the file stores without normals draw at full detail.
- Levels are generated each time the game loads; they are not saved in the project or export.

[Set Geometry Quality](../scripting/class/set-geometry-quality.md) changes these settings for the session.
