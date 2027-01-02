---
component: SaveGameComponent
---

# Save Game

Chooses which parts of an actor a Save Game checkpoint stores and restores.

## Add it

Select an actor, then choose **Add Component > General > Save Game**.

## Settings

| Setting | Description |
| --- | --- |
| Save Transform | Saves and restores the actor's position, rotation and scale. A restored actor starts at rest. Default on. |
| Persist Destruction | Keeps the actor destroyed when a later checkpoint loads. Default on. |
| Save (variable) | One checkbox for each variable of the actor's Class, including inherited variables. Default off. |
| Save (component) (variable) | One checkbox for each variable of the Class of each of the actor's other components. Default off. |

## Notes

- World scenes only.
- One Save Game per actor: only the first is used.
- Nothing is saved until a script saves the game. Each save records the selection as it is at that moment. If you turn a checkbox off later, or remove the component, older saves still load; what they hold for it is ignored and reported once as a warning. See [what a load does after the level changed](../scripting/save-games.md#save-actors).
- The engine's own components have no checkboxes: a save does not hold what a script changed on them, such as a Light's Intensity ([what a save leaves out](../scripting/save-games.md#save-actors)).
- An actor you spawn in a script is saved too, and a load creates it again. A load removes spawned actors with this component that the save does not hold. [Register Save Actor](../scripting/class/register-save-actor.md) gives a spawned actor an ID that a load finds it by.
- Actors in Scene Layers are not saved. A streamed scene is saved as a whole when its [Persistent State](../scripting/save-games.md#save-streamed-scenes) is on, and its actors do not need this component. Store progress that spans scenes in the [Save Game](../assets/save-game.md) asset's fields.
- Saved actors are restored only in the scene the save was made in. Loading it in another scene restores the Save Game's fields and leaves the actors as they are ([Games with several levels](../scripting/save-games.md#games-with-several-levels)).
- Each checkbox follows its variable: renaming the variable keeps it selected, and saved games keep its value. If you delete a selected variable, its row shows **Unknown Variable** with an error; choose **Remove** to clear it. Until then it saves nothing. A selection for a component you deleted shows **Save Unknown Component** in the same way.
- A component that [Remove Component](../scripting/class/remove-component.md) takes off during play is no longer saved. Loading an older save does not bring it back: its saved values are ignored and reported once as a warning.

## Related

- [Save games](../scripting/save-games.md)
- [Save Game](../scripting/class/save-game.md)
- [Load Game](../scripting/class/load-game.md)
