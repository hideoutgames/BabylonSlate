---
component: MeshComponent
---

# Mesh

Draws a built-in shape or a Model, with a Material, shadows and optional collision.

## Add it

Select an actor, then choose **Add Component > Rendering > Mesh**. You can also place a ready-made actor from **Place Actors > Shapes** (Box, Sphere, Cylinder, Plane or Ground), or place a Model from **Place Actors > Project**.

## Settings

| Setting | Description |
| --- | --- |
| Mesh Kind | Box, Sphere, Cylinder, Plane or Ground. Shown only while no Asset is set. Default Box. |
| Asset | A [Model](../assets/model.md). It replaces the built-in shape. |
| Material | A Material or Material Instance. With a Model, the default is the Model's own materials. |
| Collision | **Use Simple Collision**, **Use Complex Collision** or **No Collision**. Default No Collision, or Use Simple Collision when you place a shape, or a Model whose file has [collision meshes](../assets/model.md#collision-meshes), from **Place Actors** in a Scene with 3D physics. 3D physics only. |
| Layer | The collision layer this mesh is on. Shown when Collision is on. |
| Collision Preset | A project Collision Preset (default **Default**) or **Custom**; Layer and Collision Responses are read only unless Custom. Shown when Collision is on. |
| Collision Responses | Ignore, Overlap or Block for every layer. Shown when Collision is on. |
| Cast Shadows | Casts shadows. Default on. |
| Receive Shadows | Receives shadows. Default on. |
| Occluder | With [Occlusion Culling](../graphics/index.md#occlusion-culling) on, whether this mesh hides what is behind it. **Auto** (default): when it is solid and large enough on screen. **Always**: also when small on screen. **Never**: it hides nothing. |
| Affects Navigation | Whether the mesh carves the bake of a [NavMesh](nav-mesh.md) whose **Plane** is **Ground (X/Z)**; a 2D one ignores meshes. **Auto** (default): only while its actor stays in place, so not on a dynamic or kinematic Rigid Body, a Movement actor, a Nav Agent, or an actor a moving parent carries. **Always**: even on a moving actor. **Never**: not at all. |

## Notes

- Works in world scenes and in Scene Layers.
- At scale 1 a Box, a Sphere, a Cylinder and a Plane are 150 units (1.5 m) high, and a Cylinder is 100 units across. A Ground is 1,000 by 1,000 units (10 m).
- A Plane stands upright and is drawn only from its front, which faces -Z. A Ground lies flat and is drawn only from above. A Material with **Two Sided** on draws both sides.
- Simple collision uses the Model's simple colliders, or the built-in shape for a primitive. Complex collision uses the visible triangles in the rest pose and does not follow skeletal animation. A negative (mirrored) scale collides like the mirrored mesh.
- Complex collision cannot read a Model whose meshes are Draco-compressed. Such a Mesh has no collision, and Play and Preview Build show a warning. Export the model without Draco compression and import it again. Meshopt-compressed meshes collide normally.
- A Model whose file has [collision meshes](../assets/model.md#collision-meshes) uses them as its simple colliders. Another Model with a skeleton starts with none, so **Use Simple Collision** produces no collision for it. Add shapes under the Model's **Colliders**, or use **Use Complex Collision**. Compiler Results warns about this.
- A Mesh with collision on is solid without a Rigid Body. Add a [Rigid Body](rigid-body.md) to make it move. A [Collider](collider.md) on the same actor adds its shape to the Mesh's body, for example as a trigger volume.
- **No Collision** makes no body. A Collider on that actor then needs a Rigid Body.
- Mesh collision works only in a 3D physics world. In a 2D scene the **Collision** setting is hidden, the Mesh does not collide, and Compiler Results warns when it was left on.
- Name collision layers in **Project Settings > Physics > Collision Layers** and define presets in **Collision Presets**.
- Add a [Deformer](deformer.md) or [Outline](outline.md) to the same actor to bend or outline the mesh.
- Read its **Material Object** variable with **Get Material Object** to change the Material's parameters from a script, such as with [Set Material Vector3 Parameter](../scripting/class/set-material-vector3-parameter.md). It is empty while the Mesh has no Material of its own. **Get Material** and **Set Material** read and change which Material asset the Mesh uses.

## Inside Frustum

**Inside Frustum** is a read-only Bool variable: true while the mesh's bounds meet the view of the camera the game draws the world through. Read it with **Get Inside Frustum** on a Mesh component.

- It tests bounds, not pixels. It can be true when the mesh is near an edge of the view without showing there, or when something in front hides it. It never says whether the mesh is hidden behind other objects.
- The bounds are the ones the renderer culls the mesh with, so a skeletal pose, a Material's World Position Offset and a Deformer count as far as the renderer allows for them.
- It reads false while the actor or the component is hidden, for a Mesh in a Scene Layer, for a Mesh with nothing to draw (such as a Model that is still loading), and when nothing renders the game.
- The renderer measures it after each frame and the game reads it on a later tick, so it lags what you see by a frame or two. The first read starts the measurement and reads false; after that it follows the view. Meshes that no script reads are never measured.
- It works with perspective and orthographic cameras, in Play and in built games.

## Related

- [Models](../graphics/models.md)
- [Materials](../graphics/materials.md)
- [Collision](../physics/collision.md)
