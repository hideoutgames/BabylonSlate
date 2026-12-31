---
node: bt.task.moveToBlackboardKey
---

# Move to Blackboard Key

Moves the actor to the position stored in a Blackboard key.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Blackboard Key |  | The key that holds the target. The list shows only **Vector2**, **Vector3** and **Object** keys. |
| Accept Radius | 50 | How close to the target, in world units (centimetres), the actor must get to count as arrived, its height included. The default is 50, and at least 2. It brakes from there, and [comes to rest nearer](move-to.md#notes). |

## Notes

- A **Vector2** or **Vector3** key holds a position. An **Object** key holds an actor or a component, and the actor moves to where it is. To make a key for a target actor, choose **Add Key** in the [Blackboard](../../assets/blackboard.md) and pick the **Object** type; searching **Actor** or **Reference** finds it.
- The key is read on every update, so the route follows a moving target, and the task fails if the key is empty or the target is gone.
- It needs a baked NavMesh and a **Nav Agent** component, and arrives, fails, warns or stops the actor in the same cases as [**Move to**](move-to.md).
