---
component: ColliderComponent
---

# Collider

Gives an actor a collision shape. It can block other colliders or act as a trigger.

## Add it

Select an actor, then choose **Add Component > Physics > Collider**. If the actor has a built-in shape Mesh, the Collider is sized to fit it and placed on it. Pair it with a [Rigid Body](rigid-body.md).

A Collider is simulated only on an actor that has a body: a Rigid Body, or a [Mesh](mesh.md) with collision on, a [Blocking Volume](blocking-volume.md), a Tilemap or enabled Landscape collisions, which are static bodies of their own and take the Collider's shape too. On any other actor the Collider is ignored and **Compiler Results** warns that it is not simulated. For a trigger volume or a fixed collider, add a Rigid Body and set its **Motion Type** to **Static**.

## Settings

| Setting | Description |
| --- | --- |
| Shape Kind | 3D: **Box**, **Sphere**, **Capsule** or **Cylinder**. 2D: **Box 2D**, **Circle**, **Capsule 2D** or **Sprite Collision**. Changing it refits the shape to the Mesh when there is one. |
| Half Extents | Box and Box 2D. Half the size along each axis, in world units. Default 50. |
| Radius | Sphere, circle, capsule and cylinder. |
| Half Height | Capsule. Half the length of the straight section between the rounded ends. |
| Height | Cylinder. Full height. |
| Affects Navigation | Whether the Collider carves the [NavMesh](nav-mesh.md) bake. **Auto** (default): on a NavMesh whose **Plane** is **2D (X/Y)**, and for editor Drop in 2D, the Collider counts only while it stays in place, so not on a dynamic or kinematic Rigid Body, a Movement actor, a Nav Agent, or a static actor a moving parent carries (a Collider with none of these stays in place); on a **Ground (X/Z)** NavMesh it adds nothing, as that bake uses Mesh geometry (see the [Mesh](mesh.md)'s **Affects Navigation**). **Always**: whenever it blocks physics, even on a moving actor; on Ground a 3D Collider adds its shape as a solid whose top is ground too (a sphere or capsule as its upright bounding cylinder, a convex hull as its bounding box). **Never**: not at all. Triggers and Light Only Colliders never do. |
| Blocks | 2D only, not on Sprite Collision. **Physics and Light** (default), **Physics Only** (casts no 2D light shadow) or **Light Only** (casts 2D light shadows but never collides, and no trace or overlap finds it). |
| Friction | Grip on contact, 0 to 1. Default 0.5. Two touching colliders use the smaller Friction of the two. |
| Restitution | Bounciness, 0 to 1. Default 0. Two touching colliders use the larger Restitution of the two. |
| Layer | The collision layer the collider is on. |
| Collision Preset | A project Collision Preset (default **Default**) or **Custom**. |
| Collision Responses | Ignore, Overlap or Block for every layer. Default Block. |
| Is Trigger | Detects overlaps without blocking, and adds no weight to a Rigid Body. Default off. |
| Render in Game | Draws the shape in Play and exports. Default off. |
| Transform | Position, rotation and scale of the shape relative to the component it is under, or to the actor when it is under none. |

## Notes

- Works in world scenes and in Scene Layers.
- The shape kinds depend on the scene's **Physics World**, 3D or 2D. Scene Layers use 2D shapes. In a Class, they follow the open Scene, or the Startup Scene while no Scene is open. A Collider that has a shape of the other kind keeps it until you pick a new one under **Shape Kind**: until then it does nothing and is not drawn, as if it were not there, and the rest of the actor and the scene run as usual. **Compiler Results** warns of it before Play, and the **Preview Session Report** names the actor after it. An actor with no other collision falls through the floor.
- In the editor, a Collider draws a dashed outline while it is selected, or while anything it is under is: a component, its actor or a parent actor. Turn on **Show Collisions** in the viewport's **View** menu to see every Collider.
- A blocking Collider runs [Event On Hit](../scripting/class/event-on-hit.md). A trigger runs [Event On Begin Overlap](../scripting/class/event-on-begin-overlap.md) and [Event On End Overlap](../scripting/class/event-on-end-overlap.md).
- Name layers in **Project Settings > Physics > Collision Layers** and define presets in **Collision Presets**. Layer and Collision Responses are read only unless the Collision Preset is Custom. Two colliders block each other only when both Block the other's Layer; Overlap on either side makes them overlap instead. See [Collision](../physics/collision.md#collision-presets).
- An actor can have several Colliders.
- A Model can bring its own shapes: see [Collision meshes](../assets/model.md#collision-meshes). They belong to the [Mesh](mesh.md), so they need no Collider.
- A Collider under another component, such as a [Mesh](mesh.md), moves, turns and scales with it, in Play as in the editor.
- Turned parent components skew a Collider when the actor's scale is not the same on every axis. Play then uses the nearest shape without the skew and reports a warning. Give the actor one scale for every axis to avoid it.
- **Sprite Collision** collides with every shape of the actor's [Sprite](../assets/sprite.md) that blocks physics, one collider per shape with this Collider's settings, and follows each frame of a playing Sprite Animation. Each shape's own **Blocks** applies: its Physics and Light shapes cast 2D light shadows only through this Collider (not while it is a trigger), and its Light Only shapes cast with or without it. The actor needs a Sprite component with a Sprite. See [Sprites](../2d/sprites.md#collision).
- A Collider's 2D light shadow needs no body: a Light Only Collider casts on any actor. Physics and Light shapes stop casting while [Set Actor Enable Collision](../scripting/class/set-actor-enable-collision.md) has the actor's collision off; Light Only shapes keep casting. A [Movement](movement.md) capsule and a [Blocking Volume](blocking-volume.md) also cast, as solid 2D colliders.

## Related

- [Collision](../physics/collision.md)
- [Physics](../physics/index.md)
