---
node: bt.task.rotateToFace
---

# Rotate to Face

Turns the actor to face a world position.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Target | 0, 0, 1 | The world position to face. |

## Notes

- Only the heading changes: rotation around Y in 3D scenes and around Z in 2D scenes. An actor with a [Nav Agent](../../components/nav-agent.md) on a baked [NavMesh](../../components/nav-mesh.md) turns on that NavMesh's **Plane** instead: around Y on Ground, around Z on 2D.
- An actor that stands on **Target**, or right above or below it, keeps its heading, and the task succeeds.
- The turn happens at once and the task succeeds immediately. It fails if **Target** is not a valid position.
