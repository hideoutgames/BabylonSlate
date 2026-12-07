---
node: bt.task.moveToBlackboardKey
---

# Move To Blackboard Key

Moves the actor to the position stored in a Blackboard key.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Blackboard Key |  | The key that holds the target. The list shows only Vector2, Vector3, Object Reference and Actor Reference keys. |
| Accept Radius | 50 | How close to the target, in world units (centimetres), the actor must get to count as arrived. The default is 50. |

## Notes

- The key can hold a Vector2, Vector3, Object Reference or Actor Reference.
- The key is read on every update, so the route follows a moving target, and the task fails if the key is empty or the target is gone.
- It needs a baked NavMesh and a **Nav Agent** component, like [**Move To**](move-to.md).
