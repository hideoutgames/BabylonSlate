---
asset: Model
---

# Model

An imported 3D mesh, with a Material for each slot, simple collision shapes and automatic levels of detail.

## Import

Models are not created from **New Asset**. In the **Content Browser**, choose **Import** and pick a GLB, glTF, FBX, OBJ or STL file. Importing also creates the file's Materials and Textures, a [Skeleton](skeleton.md) for a rigged model, and one [Animation](animation.md) for each clip, except clips that only [move textures](../graphics/models.md#moving-textures). See [Importing Assets](../editor/importing.md).

To go on working on a model in another app, save it as a GLB file into the project's `assets` folder instead. The Model then [follows its file](../editor/importing.md#models-that-follow-their-file), and every version you save updates it.

A file with Draco-compressed meshes draws normally, but Haptic cannot read its triangles for collision: its **Generated Collision** is a placeholder box that matches the Model's size, and **Use Complex Collision** gives it no collision. For collision from the mesh, export the model from your 3D tool without Draco compression and import it again. Meshopt-compressed and quantized meshes are read in full.

### Collision meshes

A file can carry its own collision. Haptic turns it into the Model's colliders and does not draw it: it is no part of the Model's mesh, size, materials or levels of detail. It takes the place of the automatic **Generated Collision**, also for a Model with a skeleton, where the shapes stay in the rest pose.

Haptic reads these names, on the object or on its mesh, in upper or lower case. This works in GLB, glTF, FBX and OBJ files.

| Name in the file | Becomes | Still drawn |
| --- | --- | --- |
| `UBX_Rock` | Box | No |
| `USP_Rock` | Sphere | No |
| `UCP_Rock` | Capsule | No |
| `UCX_Rock` | Generated Collision: the convex hull of the mesh | No |
| `Rock-convcolonly`, `Rock_collision` | Generated Collision | No |
| `Rock-colonly` | Triangle Mesh: every triangle, so it can be hollow | No |
| `Rock-convcol` | Generated Collision | Yes |
| `Rock-col` | Triangle Mesh | Yes |

- Each collision mesh is one collider, so several make a compound shape. Number them to keep their names apart: `UCX_Rock_01`, `Rock-colonly.001`.
- Model the shape its name says: a box for `UBX_`, a sphere for `USP_`, a capsule for `UCP_`. Any other mesh gets the smallest box, or a sphere or capsule, that holds it.
- Move, turn and scale collision meshes as you like. They are placed as the drawn meshes are, with **Model Import Default Scale**.
- When every mesh in a file has a collision name, there is nothing else to draw, so Haptic draws them all and ignores the names.
- A Draco-compressed collision mesh becomes a box of its size.

In GLB and glTF files, a custom property named `collision` marks an object as collision too, whatever its name is. Haptic never draws such an object.

| `collision` | Becomes |
| --- | --- |
| `convex` | A Generated Collision for each separate part of the mesh, such as the posts and rails of a fence. Parts that touch stay separate, so the gaps between them stay open. |
| `mesh` | Triangle Mesh: every triangle, so it can have dents and openings |

[Tile3D](https://github.com/hideoutgames/tile3d) writes this property when you export a model with its collisions. In Blender, add it under the object's **Custom Properties** with the text `convex` or `mesh`, and turn on **Include > Custom Properties** when you export glTF.

Haptic also reads the colliders of the glTF extension `KHR_physics_rigid_bodies`, with the shapes of `KHR_implicit_shapes`: box, sphere, capsule, cylinder, a plane with a size, and a mesh, as its triangles or its convex hull. Triggers, joints, masses and physics materials in the file are not read.

To see the shapes, open the Model and turn on **Show Collision**. To change them, edit them under **Colliders**, or change the file. A Model that [follows its file](../editor/importing.md#models-that-follow-their-file) takes over the new shapes, unless you edited its colliders; importing the file again makes a new Model.

::: tip
A Model with collision from its file collides as soon as you place it: its [Mesh](../components/mesh.md) starts at **Use Simple Collision**. To switch that off for one actor, set the Mesh's **Collision** to **No Collision**. Other Models start at No Collision, and so does every Model in a scene with 2D physics.
:::

::: warning
A turned box, capsule or cylinder cannot be stretched along one axis. Give an actor that uses such a Model one scale for every axis.
:::

## Editor

Double-tap the asset to open it. The window has **Preview**, **Colliders** and an **Inspector**.

- **Preview** shows the mesh. A menu at the top right sets the shading to **PBR**, **Unlit** or **Wireframe**.
- **Show Collision** draws the model's colliders; adding one turns it on. Tap anywhere on a drawn collider to select it. With a collider selected, **Move**, **Rotate** and **Scale** set the gizmo.
- **Colliders** lists the simple collision shapes. **Add** offers **Box**, **Sphere**, **Capsule**, **Cylinder**, **Cone** and **Generated Collision**, a convex shape built from the mesh. **Delete** removes the selected one. Select a shape to edit its **Name**, **Position**, **Rotation**, **Scale** and its size (**Half Extents**, **Radius**, **Half Height** or **Height**). A **Triangle Mesh** comes only from a [collision mesh](#collision-meshes) in the file. The link button beside **Scale** keeps the shape's proportions, in the fields and with the Scale gizmo.
- The **Inspector** has the material slots and **Level of Detail**. The file's animation clips are its [Animation](animation.md) assets, next to the Model in the **Content Browser**.

## Settings

| Setting | Description |
| --- | --- |
| Material slots | One row per material in the file. Pick a Material or Material Instance; an empty slot (**None**) draws the grey checker. |
| Auto LOD | Under **Level of Detail**. Generates simpler meshes for distant views when the model loads. On by default. |

## Use it

Drag a Model from **Place Actors > Project**, or set **Asset** on a [Mesh](../components/mesh.md) component. A Mesh set to **Use Simple Collision** uses the Model's colliders; a Mesh you give a Model through **Asset** keeps the **Collision** it had. A Model starts with the [collision meshes](#collision-meshes) of its file. Without any, it starts with one **Generated Collision** shape, or with none when it has a skeleton, so add a shape under **Colliders** or set the Mesh to **Use Complex Collision**.

## Related

- [Models](../graphics/models.md)
- [Mesh](../components/mesh.md)
- [Collision](../physics/collision.md)
