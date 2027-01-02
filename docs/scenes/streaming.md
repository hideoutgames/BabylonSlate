# Scene Streaming

Scene Streaming loads another Scene into the running game at a point you choose, and unloads it again, without leaving the current scene. Use it to split a large level into parts, or to load a room only when the player needs it.

To replace the whole world instead, use [Change Scene](../scripting/class/change-scene.md).

## Place a streaming point

1. Open the parent scene and tap **+** in the **Outliner**.
2. In **Place Actors**, choose **Gameplay > Scene Streaming**.
3. In the **Inspector**, set **Target Scene** to the Scene to stream in.
4. Move, rotate and scale the actor. Its transform is where the streamed scene's origin lands.

The viewport shows only the actor's icon and the target scene's name. The streamed scene's actors appear only in Play.

## Load by itself

Turn on **Auto Load** in the **Inspector** of a Scene Streaming actor to have its scene load when the player comes near, or sees it through a Portal, and unload when they have gone. It is off by default, so you choose for each streaming actor.

1. Turn on **Auto Load**.
2. Check the box in the viewport: it must hold the streamed scene. Choosing a **Target Scene** fits it to what that scene's actors show and collide with, until you change **Bounds Center** or **Bounds Size** yourself. After you have changed the streamed scene, choose **Fit Bounds to Target Scene**.
3. Set **Load Distance** far enough that the scene is ready when the player gets there, and **Unload Distance** farther, so that a player who walks to and fro doesn't load it again and again.

The player is the actor the game looks through: the possessed camera's actor or the one that carries it, whichever is nearer. In a 2D scene without a possessed camera it is the Layer Camera. In a 3D scene without one, nothing loads by itself, and the **Inspector** says so when the scene has no camera actor. While the player is gone, such as before a respawn, every scene stays as it is.

Distances count from the box. If it is too small, a player deep inside a large room can be beyond **Unload Distance**, and the room unloads around them. With a size of 0 they count from its center.

### Through Portals

A [Portal](../components/portal.md) that leads into the scene loads it too: while the game's camera sees that Portal, within its **Max View Distance** and also through other Portals, or while the player is within **Load Distance** of it. There are two ways to lead into the scene:

- Place the Portal it links to inside the box, in the parent scene. Keep it out of the boxes of other Scene Streaming actors: in two boxes it waits for both scenes.
- Link it with a Portal of the streamed scene by script, once that has loaded. Call [Link Portal](../components/portal.md#script-it) once: the link stays when the scene unloads and leads to the same Portal each time the scene is back. So does a link that a script gives the streamed scene's Portal back out. The link ends when a script sets another, when the Scene Streaming actor is destroyed, or while that has another **Target Scene**. A [save](../scripting/save-games.md) doesn't hold a link that a script set: set it again when the game has loaded.

- Until the scene has loaded, the Portal is closed: it shows its last image, softer than before, or black, and nothing goes through. Of very many closed Portals, those seen longest ago turn black.
- Rooms behind rooms load one after another as each new one shows the next Portal, as deep as **Max Recursion** lets the view go.
- The scene stays while such a Portal is in view, and **Unload Delay** counts from when it is neither in view nor near.
- Only the eight views that the camera draws in a frame count, and no [Render Target Capture](../components/render-target-capture.md). A Portal hidden behind [occluders](../graphics/index.md#occlusion-culling) doesn't count.
- A Portal counts as seen once its opening covers about a ten-thousandth of the picture: a patch of 14 by 14 pixels at 1920 × 1080, or a door 2.5 m high from about 145 m away. A smaller one loads its scene only when the player is near it or the box. Set **Max View Distance** to have scenes load from less far.
- Scenes that stream each other from inside stay loaded all the way up, since a scene keeps those around it. Scenes placed side by side in the parent scene unload one by one.

### What to expect

- The game never waits. A player who is faster than the load sees the scene appear, and can fall where its floor is still missing: keep such floors in the parent scene, or raise **Load Distance**.
- Scenes that are near the start camera when the parent scene begins load behind its loading screen, before any **Event Begin Play**.
- Scenes load one after another, the near ones first, then those seen through Portals, the largest in the picture first. There is no limit on how many are loaded at once, but each takes memory and time to draw, above all on phones and tablets.
- A scene unloads once the player has been beyond **Unload Distance**, with no Portal into it in view, for **Unload Delay** seconds. It starts fresh the next time, unless [Persistent State](#keep-a-scene-as-it-was) is on.
- A scene is never unloaded while the player belongs to it, such as a character placed in the streamed scene, even after it left through a door or a Portal. Every other actor of the scene goes with it, wherever it stands.
- A scene also stays while another one that it streams in itself is near the player with **Auto Load** on, or was loaded by a script.
- The free camera of the console is not the player, nor is the editor's view while you simulate: scenes load around the game's own camera.
- A scene that fails to load logs an error, and is tried again the next time the player comes near or a Portal into it comes into view.

Scripts always win: [Load Scene (Async)](../scripting/class/load-scene-async.md) and [Load Scene (Blocking)](../scripting/class/load-scene-blocking.md) keep the scene loaded, however far the player is, until a script unloads it. When **Auto Load** is just unloading it, the load follows at once. After [Unload Scene (Async)](../scripting/class/unload-scene-async.md) or [Unload Scene (Blocking)](../scripting/class/unload-scene-blocking.md), **Auto Load** waits until the player has been farther away than **Load Distance**, with no Portal into it in view. The events and the nodes that check on a load work as for a script's load.

## Load and unload from scripts

Call these nodes with the Scene Streaming actor as **Target**:

| Node | What it does |
| --- | --- |
| [Load Scene (Async)](../scripting/class/load-scene-async.md) | Starts loading while the game keeps running. |
| [Load Scene (Blocking)](../scripting/class/load-scene-blocking.md) | Pauses the game until the scene is ready, then continues. |
| [Unload Scene (Async)](../scripting/class/unload-scene-async.md) | Starts removing the streamed scene while the game keeps running. |
| [Unload Scene (Blocking)](../scripting/class/unload-scene-blocking.md) | Pauses the game until the streamed scene is removed. |

To check on a load, use [Is Scene Loaded](../scripting/class/is-scene-loaded.md), [Get Scene State](../scripting/class/get-scene-state.md) (Unloaded, Loading, Loaded or Unloading), [Get Scene Load Progress](../scripting/class/get-scene-load-progress.md) (0 to 1) and [Get Target Scene Name](../scripting/class/get-target-scene-name.md). A Scene Subsystem receives [Event On Streamed Scene Loaded](../scripting/class/event-on-streamed-scene-loaded.md) and [Event On Streamed Scene Unloaded](../scripting/class/event-on-streamed-scene-unloaded.md).

To get the **Target**, find the Scene Streaming actor with [Get Actor of Class](../scripting/class/get-actor-of-class.md).

## Keep a scene as it was

A streamed scene starts fresh each time it loads: a door that the player opened is closed again. Turn on **Persistent State** in the **Inspector** of the Scene Streaming actor to keep the scene as it was when it unloaded. It works the same with **Auto Load** and with the nodes, and scripts can turn it on and off.

What comes back:

- Where every actor of the scene stands, and what it is attached to.
- The variables of its actors, components and Scene Script, and the component settings that a script can change, such as what is hidden.
- What was destroyed stays gone, and a removed component stays off. Actors that scripts spawned in the scene are there again.

What does not:

- Speed: a body comes back at rest.
- [Delays](../scripting/class/delay.md), timers, tweens, Timeline Clips and movement to a target. An actor that was on its way stands where it was.
- Animation Graphs, Behaviour Trees, particles and sounds start again.
- Components added and objects created while the game ran, with a warning in the **Output Log**, and tiles and Material parameters that a script changed.
- References that the rest of the game holds to actors of the scene. They are empty once it has unloaded.

When the scene loads again, its actors run **Event Begin Play** as always, with what was kept already in place. Once all have run, the kept state is put back, so it wins over what **Event Begin Play** sets, and an actor that one of them spawned is removed: the kept one is there. What cannot be kept, such as an object that **Event Begin Play** creates, stays as it makes it. What **Event Begin Play** spawns later, after a [Delay](../scripting/class/delay.md) or once its class has loaded, is not removed. It is kept as well, so there is one more on every visit. Put [Is Loading](../scripting/class/is-loading.md) in front of such a spawn, and spawn on **False** only. **True** runs in every **Event Begin Play** of a scene that comes back. Then [Event On State Restored](../scripting/class/event-on-state-restored.md) runs on each actor and on the Scene Script. Start there what does not come back by itself.

The first time a scene loads, every actor runs **Event Begin Play**. When the scene comes back, an actor whose class has **Begin Play on Load** off in its [Actor Defaults](../scripting/events.md#actor-defaults) does not run it, nor do its components: it is there as it was kept, and **Event On State Restored** still runs. The same goes for actors that were spawned there.

Each Scene Streaming actor keeps its own copy of each scene it streamed. A scene inside another one is kept when both have **Persistent State** on.

What counts is the moment at which the scene is told to unload. What the rest of the game does to its actors after that is lost with them.

The state lives in memory while the game runs. Only what differs from the scene as you made it is kept, so a room in which nothing happened takes almost nothing. [Stats](../debugging/index.md#memory) shows the amount under **Kept Scenes**.

[Save games](../scripting/save-games.md) do not hold it. [Load Game](../scripting/class/load-game.md) leaves loaded rooms and what is kept of the others as they are, so they do not go back to the time of the save. When the player loads a save after starting the game again, every streamed scene starts fresh. Keep what must survive that in Save Game fields.

The state is forgotten by [Change Scene](../scripting/class/change-scene.md), by [New Game](../scripting/class/new-game.md), when the Scene Streaming actor is destroyed, when you turn **Persistent State** off, and by [Clear Persistent State](../scripting/class/clear-persistent-state.md).

## What a streamed scene brings

- Its actors, placed relative to the streaming actor. Each Scene Streaming actor holds one copy, so several actors can stream the same scene in different places.
- Actors and particle effects that its scripts spawn, placed relative to the streaming actor like its own actors, so [Get Actor Location](../scripting/class/get-actor-location.md) of one of its actors is a place to spawn at. They are removed when it unloads.
- Ground for [Nav Agents](../components/nav-agent.md), when the parent scene's NavMesh is of Type **Dynamic**: agents walk from one scene into the other. A baked NavMesh does not reach into streamed scenes.
- Not its settings. The parent scene keeps its own environment, gravity, camera, post-processing and navigation mesh, and the streamed scene's [Scene Layers](scene-layers.md) are not created.

Unloading removes only that actor's copy, including anything it streamed in itself.

## Things to know

- The streamed scene enters the game all at once. While it loads, its actors are not drawn, their events do not run, and nodes that search the game, such as [Get All Actors of Class](../scripting/class/get-all-actors-of-class.md), do not find them. Once it has loaded, its actors appear and their **Event Begin Play** runs.
- Its actors go through [Portals](../components/portal.md) as those of the parent scene do, one by one. The streaming actor itself never does, whatever moves it, and neither does an actor it is attached to: a streamed scene stays on its side. One that has gone through still belongs to its streamed scene: its transform stays relative to the streaming actor, and it is removed when that scene unloads. Keep the scale of such a streaming actor even on all axes: under an uneven one, an actor that comes out of a Portal a quarter turn round is stretched along another of its sides.
- The streamed scene must use the same **Physics World** (3D or 2D) as the parent. Otherwise the load fails with an error in the **Output Log**.
- A scene cannot stream in itself, the scene that contains it, or any scene above it, up to the scene you play. Such a load fails with an error in the **Output Log**.
- Scene Streaming works in world scenes only, not in Scene Layers.
- If a blocking load fails, the graph stops at the node and **Then** does not run. An async load logs the error and continues.

## Related

- [Scene Streaming](../components/scene-streaming.md)
- [Scenes](index.md)
