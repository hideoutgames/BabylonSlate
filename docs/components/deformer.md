---
component: DeformerComponent
---

# Deformer

Bends and squashes a Mesh with a lattice of control points, after animation.

## Add it

Select an actor that has a Mesh, then choose **Add Component > Rendering > Deformer**. A new Deformer targets the actor's first Mesh and starts enabled. Its controls start at rest, so the mesh keeps its shape until you move one. Without a Mesh, it starts disabled with no target.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Applies the deformation. Default off. |
| Target Mesh | The Mesh component on this actor to deform. Default None. |
| Strength | Blends the offsets in, from 0 to 1. Default 1. |
| Resolution | Control points along X, Y and Z. Each is 2 to 4, with up to 64 in total. Default 2, 2, 2. Changing it resets the offsets. |
| Fit to Mesh | Fits the cage to the target's undeformed bounds. Default on. |
| Bounds Min, Bounds Max | The cage bounds in the target's local space. Shown when Fit to Mesh is off. Max must be greater than Min on every axis: one where it is not uses the default bounds until it is, and the **Inspector** says so. Defaults -50, -50, -50 and 50, 50, 50. |
| Control 0, 0, 0 and so on | One offset for each control point, named by its grid position, in the target's local units. Default 0, 0, 0. |

## Edit in the viewport

Select the actor to show the cage around the Target Mesh: lines between the control points and a handle on each point. If the actor has several shapes, choose **Edit in Viewport** on the Deformer to pick it.

- Drag a point to move it. With a point selected, the translate gizmo moves it.
- Double-click a point to reset its offset.
- The mesh deforms as you drag. Each drag is one undo step.

Tap anywhere else in the viewport to give the gizmo back to the actor. Handles show the full offsets; **Strength** scales how far the mesh follows them. A disabled Deformer still shows its cage, but the mesh keeps its shape.

## Notes

- World scenes only.
- The deformation is applied after skeletal animation and any Material vertex offsets.
- It is visual only. Collision and picking keep the original shape.
- If several Deformers target the same Mesh, only the first enabled one applies.
- Vertices outside the cage keep their positions. A vertex on the cage's surface, as Fit to Mesh places the mesh's outermost ones, always deforms with the cage. Turn off Fit to Mesh and widen the bounds if the mesh animates beyond its rest size.
- Scripts can choose the mesh with the component's **Set Target Mesh** function, and read it with **Get Target Mesh**. It takes a Mesh component of the Deformer's own actor; nothing connected deforms none. A Mesh of another actor or a destroyed one changes nothing and gives a warning. A save does not hold the mesh you set: set it again after a load, from [Event On Game Loaded](../scripting/class/event-on-game-loaded.md) ([what a save leaves out](../scripting/save-games.md#save-actors)).
- Scripts can change the cage with the component's **Set Control Point Offset** and **Reset Control Points** functions. A control's **Index** is its X plus the Resolution's X times its Y, plus the Resolution's X times its Y times the control's Z: in a cage of 2, 2, 2, control 1, 0, 1 is 5. The function returns false for an index the cage does not have.

## Related

- [Geometry](../graphics/geometry.md)
- [Mesh](mesh.md)
