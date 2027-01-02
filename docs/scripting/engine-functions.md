# Engine Functions

Every engine function a [Code](code.md) class can call, by namespace: `Engine.<Namespace>.<function>`. Each one does what its node does in a graph; [Calling engine functions](code.md#calling-engine-functions) explains the names, the parameters and what each returns. Arguments go by position, so only the last parameters can be left out: those marked `?`. One left out has the value its pin has when nothing is connected to it, its default, or for a Target the object running the code. A parameter typed `| undefined` has a default too, but a required parameter follows it, so you write it: pass `undefined` for the default, as in `Engine.Transform.setActorLocation(undefined, location)`. Where a function is also a member of your class, `this.setActorLocation(location)` takes no object: it acts on the object running the code.

The functions of **Math**, **Vector**, **Rotator** and **Quaternion** are also members of `Math` in Code, except where JavaScript's `Math` already has a member of that name.

A few functions are written for code rather than made from one node: `Engine.Assets.loadAsset`, the Save Game field functions, `Engine.GlobalEvents`, `Engine.Input`, `Engine.Interfaces` and `Engine.Subsystems.get`. Each names the nodes whose work it does in graphs, or says **Code only: no node.**

This page is generated from the engine's nodes, so it always matches the engine. Nodes with no function, and what to write instead, are in [What is not a function](code.md#what-is-not-a-function).

## Actor

| Function | Returns | Description |
| --- | --- | --- |
| [`getSelf`](class/get-self.md)`()` | `Actor` | Returns a reference to the object that is running this graph. |
| [`destroyActor`](class/destroy-actor.md)`(target?: Actor)` | `void` | Removes an actor, and all of its components, from the game. Also `this.destroyActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorName`](class/get-actor-name.md)`(target?: Actor)` | `String` | Returns the name of an actor as text. Also `this.getActorName()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`isValid`](class/is-valid.md)`(object: Object)` | `Bool` | Returns true when an object reference points to an object that still exists. It returns false when the reference is empty or the object has been destroyed. |
| [`spawnActor`](class/spawn-actor.md)`(classValue: Class<Actor>, transform?: Transform)` | `Promise<Actor>` | Creates a new actor from a Class, runs its **Event Begin Play** and returns a reference to it. Waits: use `await`. |
| [`spawnActorDeferred`](class/spawn-actor-deferred.md)`(classValue: Class<Actor>, transform?: Transform)` | `Promise<Actor>` | Creates a new actor from a Class without starting it, so you can set it up before its **Event Begin Play** runs. Waits: use `await`. |
| [`finishDeferredSpawnActor`](class/finish-deferred-spawn-actor.md)`(target: Actor)` | `Actor` | Puts an actor created by **Spawn Actor Deferred** into the game, running its **Event Begin Play**. Also `this.finishDeferredSpawnActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getAllActorsOfClass`](class/get-all-actors-of-class.md)`(classValue: Class<Actor>)` | `Actor[]` | Returns every actor in the game that is an instance of a Class. |
| [`getActorOfClass`](class/get-actor-of-class.md)`(classValue: Class<Actor>)` | `Actor` | Returns one actor of a Class, or an empty reference when none exists. |
| [`attachActor`](class/attach-actor.md)`(target: Actor \| undefined, parent: Actor)` | `void` | Makes an actor a child of another actor so it follows its parent. Also `this.attachActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`attachToBone`](class/attach-to-bone.md)`(actor: Actor \| undefined, target: Actor, boneName: String)` | `void` | Attaches an actor to a named bone or socket of another actor's model so it follows it. Also `this.attachToBone()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`detachActor`](class/detach-actor.md)`(target?: Actor)` | `void` | Removes an actor's parent so it no longer follows another actor. Also `this.detachActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getParent`](class/get-parent.md)`(target?: Actor)` | `Actor` | Returns the actor that another actor is attached to. Also `this.getParent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setOwner`](class/set-owner.md)`(target: Actor \| undefined, owner: Actor)` | `void` | Records an actor as the owner of another actor, without attaching or moving it. Also `this.setOwner()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getOwner`](class/get-owner.md)`(target?: Actor)` | `Actor` | Returns the actor that owns another actor. Also `this.getOwner()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorHiddenInGame`](class/set-actor-hidden-in-game.md)`(target?: Actor, newHidden?: Bool)` | `void` | Hides or shows the actor and all its components. Actors attached to it keep their own visibility; collision is unchanged. Also `this.setActorHiddenInGame()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`isActorHiddenInGame`](class/is-actor-hidden-in-game.md)`(target?: Actor)` | `Bool` | True while the actor is hidden. Also `this.isActorHiddenInGame()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getDistanceTo`](class/get-distance-to.md)`(target: Actor \| undefined, otherActor: Actor)` | `Float` | Returns the distance between the two actors' world locations, or 0 when either is missing. Also `this.getDistanceTo()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getDirectionToActor`](class/get-direction-to-actor.md)`(target: Actor \| undefined, otherActor: Actor)` | `Vector3` | Returns the one-unit direction from one actor's world location toward another's. Also `this.getDirectionToActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`findNearestActor`](class/find-nearest-actor.md)`(origin: Vector3, actors: Actor[])` | `{ actor: Actor, distance: Float }` | Returns the actor of a list that is nearest a location, and its distance. |

## Animation

| Function | Returns | Description |
| --- | --- | --- |
| [`getAnimGraphVariable`](class/get-anim-graph-variable.md)`(target: AnimationGraphComponent, name: String)` | `any` | Returns the value of a variable on an Animation Graph component. |
| [`setAnimGraphVariable`](class/set-anim-graph-variable.md)`(target: AnimationGraphComponent, name: String, value: any)` | `void` | Sets a variable on an Animation Graph component. |
| [`getCurrentState`](class/get-current-state.md)`(target: AnimationGraphComponent)` | `{ name: String, id: String }` | Returns the name and ID of the state an Animation Graph is in. |
| [`jumpToState`](class/jump-to-state.md)`(target: AnimationGraphComponent, state: String)` | `void` | Switches an Animation Graph to a named state, skipping its transitions. |
| [`stopSlotAnimation`](class/stop-slot-animation.md)`(target: AnimationGraphComponent, slotName?: String, blendOutTime?: Float)` | `void` | Blends a slot's Animation out over Blend Out Time; its Play Slot Animation runs On Blend Out and On Interrupted, not On Completed. |
| [`isSlotActive`](class/is-slot-active.md)`(target: AnimationGraphComponent, slotName?: String)` | `Bool` | Whether a slot is playing an Animation, blending out included. |
| [`getAnimationTickMode`](class/get-animation-tick-mode.md)`(target: AnimationGraphComponent)` | `AnimationTickMode` | Returns when an Animation Graph runs: Always, When Visible or Never. |
| [`setAnimationTickMode`](class/set-animation-tick-mode.md)`(target: AnimationGraphComponent, tickMode?: AnimationTickMode)` | `void` | Changes when an Animation Graph runs, for example to stop animating characters nobody can see. |

## Array

| Function | Returns | Description |
| --- | --- | --- |
| [`maxOfFloatArray`](class/max-of-float-array.md)`(array: Float[])` | `{ index: Int, value: Float }` | Returns the largest number in an array and its index. |
| [`minOfFloatArray`](class/min-of-float-array.md)`(array: Float[])` | `{ index: Int, value: Float }` | Returns the smallest number in an array and its index. |
| [`maxOfIntArray`](class/max-of-int-array.md)`(array: Int[])` | `{ index: Int, value: Int }` | Returns the largest integer in an array and its index. |
| [`minOfIntArray`](class/min-of-int-array.md)`(array: Int[])` | `{ index: Int, value: Int }` | Returns the smallest integer in an array and its index. |
| [`getArrayItem`](class/get-array-item.md)`(array: any[], index: Int)` | `{ out: any, success: Bool }` | Returns the item at an index, and whether that index exists. |
| [`getArrayLength`](class/get-array-length.md)`(array: any[])` | `Int` | Returns how many items an array holds. |
| [`isArrayEmpty`](class/is-array-empty.md)`(array: any[])` | `Bool` | Returns true when an array has no items. |
| [`getLastArrayIndex`](class/get-last-array-index.md)`(array: any[])` | `Int` | Returns the index of the last item in an array. |
| [`isValidArrayIndex`](class/is-valid-array-index.md)`(array: any[], index: Int)` | `Bool` | Returns true when an index points at an item in an array. |
| [`hasArrayItem`](class/has-array-item.md)`(array: any[], item: any)` | `Bool` | Returns true when an array holds an item equal to the given item. |
| [`findArrayItem`](class/find-array-item.md)`(array: any[], item: any)` | `Int` | Returns the index of the first item equal to the given item. |
| [`sliceArray`](class/slice-array.md)`(array: any[], start: Int, end: Int)` | `any[]` | Returns a new array holding the items from a start index up to an end index. |
| [`getFirstArrayItem`](class/get-first-array-item.md)`(array: any[])` | `any` | Returns the first item of an array. |
| [`getLastArrayItem`](class/get-last-array-item.md)`(array: any[])` | `any` | Returns the last item of an array. |
| `findArrayItemByField(array: any[], field: String, value: any)` | `{ item: any, index: Int, found: Bool }` | The first item whose field with this name equals the value, with its index, as Find Array Item by Field finds it. In graphs: [Find Array Item by Field](class/find-array-item-by-field.md). |

## AssetRegistry

| Function | Returns | Description |
| --- | --- | --- |
| [`getAssetData`](class/get-asset-data.md)`(asset: Asset<Asset>)` | `{ assetData: AssetData, found: Bool }` | Looks up an asset in the packaged asset catalog and returns its details. |
| [`getAssetByPath`](class/get-asset-by-path.md)`(path: String)` | `{ assetData: AssetData, found: Bool }` | Looks up an asset by its full storage path and returns its details. |
| [`getAssetsByPath`](class/get-assets-by-path.md)`(folder?: String, recursive?: Bool)` | `AssetData[]` | Lists the assets in a folder, sorted by path. |
| [`getAssetsByType`](class/get-assets-by-type.md)`(type: AssetType, folder?: String, recursive?: Bool)` | `AssetData[]` | Lists the assets of one type, sorted by path. |
| [`getAssetsByClass`](class/get-assets-by-class.md)`(classValue: Class<Object>, includeSubclasses?: Bool, folder?: String, recursive?: Bool)` | `{ assets: AssetData[], classes: Class<Object>[] }` | Lists the Class assets of a chosen Class, and optionally of Classes that inherit from it. |
| [`findAssets`](class/find-assets.md)`(filter: AssetFilter)` | `AssetData[]` | Lists the assets that match every part of a filter, sorted by path. |
| [`getSubFolders`](class/get-sub-folders.md)`(folder?: String, recursive?: Bool)` | `String[]` | Lists the full paths of the folders below a folder. |
| [`folderHasAssets`](class/folder-has-assets.md)`(folder?: String, recursive?: Bool)` | `Bool` | Returns true when a folder holds at least one packaged asset. |
| [`getAssetDependencies`](class/get-asset-dependencies.md)`(asset: Asset<Asset>, hardOnly?: Bool)` | `Asset<Asset>[]` | Lists the catalog assets that an asset references, sorted by path. |
| [`getAssetReferencers`](class/get-asset-referencers.md)`(asset: Asset<Asset>, hardOnly?: Bool)` | `Asset<Asset>[]` | Lists the catalog assets that reference an asset, sorted by path. |

## Assets

| Function | Returns | Description |
| --- | --- | --- |
| [`loadAssetAsync`](class/load-asset-async.md)`(asset: Asset<Asset>, priority?: AssetLoadPriority, sessionWide?: Bool)` | `Promise<{ asset: Asset<Asset>, handle: String, error: String }>` | Loads an asset and its required dependencies in the background while gameplay continues. Waits: use `await`. |
| [`loadAssetsAsync`](class/load-assets-async.md)`(assets: Asset<Asset>[], priority?: AssetLoadPriority, sessionWide?: Bool)` | `Promise<{ assets: Asset<Asset>[], handle: String, error: String }>` | Loads several assets and their required dependencies as one request while gameplay continues. Waits: use `await`. |
| [`loadClassAsync`](class/load-class-async.md)`(classValue: Class<Object>, priority?: AssetLoadPriority, sessionWide?: Bool)` | `Promise<{ handle: String, error: String }>` | Loads a Class, with its scripts and required resources, in the background while gameplay continues. Waits: use `await`. |
| [`loadAssetBlocking`](class/load-asset-blocking.md)`(asset: Asset<Asset>, sessionWide?: Bool)` | `Promise<{ asset: Asset<Asset>, handle: String, error: String }>` | Loads an asset at High priority and pauses the game until loading finishes. Waits: use `await`. |
| [`loadAssetsBlocking`](class/load-assets-blocking.md)`(assets: Asset<Asset>[], sessionWide?: Bool)` | `Promise<{ assets: Asset<Asset>[], handle: String, error: String }>` | Loads several assets together at High priority and pauses the game until loading finishes. Waits: use `await`. |
| [`loadClassBlocking`](class/load-class-blocking.md)`(classValue: Class<Object>, sessionWide?: Bool)` | `Promise<{ handle: String, error: String }>` | Loads a Class at High priority and pauses the game until loading finishes. Waits: use `await`. |
| [`requestLoadAsync`](class/request-load-async.md)`(assets: Asset<Asset>[], priority?: AssetLoadPriority, sessionWide?: Bool)` | `String` | Starts loading assets in the background and returns a handle at once, without waiting. |
| [`waitForLoadHandle`](class/wait-for-load-handle.md)`(handle: String)` | `Promise<String>` | Waits for a load handle to finish loading while gameplay continues. Waits: use `await`. |
| [`getLoadHandleState`](class/get-load-handle-state.md)`(handle: String)` | `AssetLoadHandleState` | Returns whether a load handle is Loading, Loaded, Failed or Released. |
| [`getLoadHandleProgress`](class/get-load-handle-progress.md)`(handle: String)` | `Float` | Returns how much of a load has finished, from 0 to 1. |
| [`releaseLoadHandle`](class/release-load-handle.md)`(handle: String)` | `void` | Cancels a load that is still pending and releases the handle's hold on its assets. |
| [`unloadAsset`](class/unload-asset.md)`(asset: Asset<Asset>, sessionWide?: Bool)` | `void` | Releases the load handles that include an asset and belong to the calling object. |
| [`getAssetLoadState`](class/get-asset-load-state.md)`(asset: Asset<Asset>)` | `AssetLoadState` | Returns whether an asset is Unloaded, Loading, Loaded or Failed. |
| [`isAssetLoaded`](class/is-asset-loaded.md)`(asset: Asset<Asset>)` | `Bool` | Returns true when an asset is loaded and ready to use right now. |
| `loadAsset(reference: String, type?: String)` | `T` | The asset an Asset Reference names, as asset and class pins take it; with a type, checks the asset is of it. Code only: no node. |

## Audio

| Function | Returns | Description |
| --- | --- | --- |
| [`playSoundAttached`](class/play-sound-attached.md)`(sound: Asset<Audio>, attachToComponent?: ActorComponent \| Actor, bone?: String, location?: Vector3, rotation?: Rotator, locationType?: AttachLocationType, stopWhenAttachedToDestroyed?: Bool, volume?: Float, pitchMultiplier?: Float)` | `SoundHandle` | Plays an Audio asset on a component, or one of its actor's bones, and keeps the sound there as it moves. |
| [`playSound2d`](class/play-sound-2d.md)`(sound: Asset<Audio>, volume?: Float, pitchMultiplier?: Float)` | `SoundHandle` | Plays an Audio asset with no place in the world, at the same level wherever the listener is. |
| [`playSoundAtLocation`](class/play-sound-at-location.md)`(sound: Asset<Audio>, location: Vector3, volume?: Float, pitchMultiplier?: Float)` | `SoundHandle` | Plays an Audio asset at a fixed point in the world. |
| [`stopSound`](class/stop-sound.md)`(handle: SoundHandle)` | `void` | Stops a playing sound at once. |
| [`setSoundVolume`](class/set-sound-volume.md)`(handle: SoundHandle, volume?: Float)` | `void` | Changes the volume of a playing sound. |
| [`setSoundPitch`](class/set-sound-pitch.md)`(handle: SoundHandle, pitchMultiplier?: Float)` | `void` | Changes the pitch of a playing sound. |
| [`pauseSound`](class/pause-sound.md)`(handle: SoundHandle)` | `void` | Holds a playing sound where it is, until Resume Sound plays it on. |
| [`resumeSound`](class/resume-sound.md)`(handle: SoundHandle)` | `void` | Plays on a sound that Pause Sound holds, from where it stopped. |
| [`fadeInSound`](class/fade-in-sound.md)`(handle: SoundHandle, fadeInDuration?: Float, volume?: Float)` | `void` | Raises a sound from silent to a volume over time. |
| [`fadeOutSound`](class/fade-out-sound.md)`(handle: SoundHandle, fadeOutDuration?: Float)` | `void` | Lowers a sound to silent over time, then stops it. |
| [`getSoundVolume`](class/get-sound-volume.md)`(handle: SoundHandle)` | `Float` | Returns the volume of a playing sound. |
| [`getSoundPitch`](class/get-sound-pitch.md)`(handle: SoundHandle)` | `Float` | Returns the pitch multiplier of a playing sound. |
| [`isSoundPaused`](class/is-sound-paused.md)`(handle: SoundHandle)` | `Bool` | Returns true while Pause Sound holds a playing sound. |
| [`isSoundPlaying`](class/is-sound-playing.md)`(handle: SoundHandle)` | `Bool` | Returns whether a sound is still playing. |
| [`setChannelVolume`](class/set-channel-volume.md)`(channel: Asset<AudioChannel>, volume?: Float)` | `void` | Sets the volume of an Audio Channel until the game ends. |
| [`getChannelVolume`](class/get-channel-volume.md)`(channel: Asset<AudioChannel>)` | `Float` | Returns the volume an Audio Channel plays at in the current session. |
| [`getGlobalVolume`](class/get-global-volume.md)`()` | `Float` | Returns the master volume sounds play at in the current session. |
| [`setGlobalVolume`](class/set-global-volume.md)`(volume?: Float)` | `void` | Sets the master volume of the selected Audio Mixer until the game ends. |

## BehaviourTree

| Function | Returns | Description |
| --- | --- | --- |
| [`finishExecute`](class/finish-execute.md)`(success?: Bool)` | `void` | Ends the running task and reports success or failure to the Behaviour Tree. |
| [`returnCondition`](class/return-condition.md)`(condition?: Bool)` | `void` | Sets whether a decorator allows its branch to run. |
| [`getBlackboard`](class/get-blackboard.md)`(key: String)` | `any` | Returns the value stored under a key in the tree's Blackboard. |
| [`setBlackboard`](class/set-blackboard.md)`(key: String, value: any)` | `void` | Stores a value under a key in the tree's Blackboard. |
| [`getBlackboardValue`](class/get-blackboard-value.md)`(target: BehaviourTreeComponent, key: String)` | `{ value: any, found: Bool }` | Returns a key's value from a Behaviour Tree component's Blackboard, and whether the key exists. |
| [`setBlackboardValue`](class/set-blackboard-value.md)`(target: BehaviourTreeComponent, key: String, value: any)` | `void` | Stores a value under a key in a Behaviour Tree component's Blackboard. |

## Camera

| Function | Returns | Description |
| --- | --- | --- |
| [`playCameraShake`](class/play-camera-shake.md)`(shake: Asset<CameraShake>, scale?: Float)` | `CameraShakeHandle` | Shakes the player's view with a Camera Shake asset. |
| [`playCameraShakeOnSceneLayer`](class/play-camera-shake-on-scene-layer.md)`(sceneLayer: SceneLayer, shake: Asset<CameraShake>, scale?: Float)` | `CameraShakeHandle` | Shakes a Scene Layer's own view with a Camera Shake asset. |
| [`playWorldCameraShake`](class/play-world-camera-shake.md)`(shake: Asset<CameraShake>, epicenter: Vector3, innerRadius?: Float, outerRadius?: Float, falloff?: Float)` | `CameraShakeHandle` | Shakes the view more the closer it is to a point, as an explosion would. |
| [`stopCameraShake`](class/stop-camera-shake.md)`(handle: CameraShakeHandle, immediately?: Bool)` | `void` | Stops a playing camera shake. |
| [`stopAllCameraShakes`](class/stop-all-camera-shakes.md)`(immediately?: Bool)` | `void` | Stops every playing camera shake. |
| [`pauseCameraShake`](class/pause-camera-shake.md)`(handle: CameraShakeHandle)` | `void` | Holds a camera shake where it is. |
| [`resumeCameraShake`](class/resume-camera-shake.md)`(handle: CameraShakeHandle)` | `void` | Lets a paused camera shake play on. |
| [`setCameraShakeScale`](class/set-camera-shake-scale.md)`(handle: CameraShakeHandle, scale?: Float)` | `void` | Changes how strongly a playing camera shake moves the view. |
| [`isCameraShakePlaying`](class/is-camera-shake-playing.md)`(handle: CameraShakeHandle)` | `Bool` | Returns whether a camera shake is still playing. |
| [`isCameraShakePaused`](class/is-camera-shake-paused.md)`(handle: CameraShakeHandle)` | `Bool` | Returns whether a camera shake is paused. |
| [`possessCamera`](class/possess-camera.md)`(target?: Actor)` | `void` | Makes the camera on an actor the view the player sees. Also `this.possessCamera()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`possessCameraWithBlend`](class/possess-camera-with-blend.md)`(target?: Actor, blendTime?: Float, blendFunction?: EasingCurve)` | `void` | Makes the camera on an actor the view the player sees, moving the view there smoothly. Also `this.possessCameraWithBlend()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getSceneCameraManager`](class/get-scene-camera-manager.md)`()` | `SceneCameraManager` | Returns the Scene Camera Manager, which reports what the Scene's view looks through. |
| [`projectWorldToScreen`](class/project-world-to-screen.md)`(worldLocation: Vector3)` | `{ screenPosition: Vector2, behindCamera: Bool }` | Returns where a point in the world shows on the game view. |
| [`deprojectScreenToWorld`](class/deproject-screen-to-world.md)`(screenPosition: Vector2)` | `{ worldOrigin: Vector3, worldDirection: Vector3, worldLocation: Vector3 }` | Returns the ray from the camera through a point on the game view. |
| [`getFieldOfView`](class/get-field-of-view.md)`(target: CameraComponent)` | `Float` | Returns a camera's field of view in degrees. |
| [`setFieldOfView`](class/set-field-of-view.md)`(target: CameraComponent, fov: Float)` | `void` | Sets a camera's field of view in degrees. |
| [`getOrthographicSize`](class/get-orthographic-size.md)`(target: CameraComponent)` | `Float` | Returns half the height of an orthographic camera's view, in world units. |
| [`setOrthographicSize`](class/set-orthographic-size.md)`(target: CameraComponent, size: Float)` | `void` | Sets half the height of an orthographic camera's view, in world units. |

## Casting

| Function | Returns | Description |
| --- | --- | --- |
| [`floatToInt`](class/float-to-int.md)`(value: Float)` | `Int` | Converts a Float to an Int by dropping the fractional part. |
| [`castToObject`](class/cast-to.md)`(object: Object, classValue: Class<Object>)` | `Object` | Tests whether an object belongs to a class and returns it as that class if so. |
| [`wildcardToBool`](class/wildcard-to-bool.md)`(value: any, fallback?: Bool)` | `{ success: Bool, value: Bool }` | Converts an Any value to a Bool and reports whether it worked. |
| [`wildcardToInt`](class/wildcard-to-int.md)`(value: any, fallback?: Int)` | `{ success: Bool, value: Int }` | Converts an Any value to an Int and reports whether it worked. |
| [`wildcardToFloat`](class/wildcard-to-float.md)`(value: any, fallback?: Float)` | `{ success: Bool, value: Float }` | Converts an Any value to a Float and reports whether it worked. |
| [`wildcardToVector2`](class/wildcard-to-vector2.md)`(value: any, fallback?: Vector2)` | `{ success: Bool, value: Vector2 }` | Converts an Any value to a Vector2 and reports whether it worked. |
| [`wildcardToVector3`](class/wildcard-to-vector3.md)`(value: any, fallback?: Vector3)` | `{ success: Bool, value: Vector3 }` | Converts an Any value to a Vector3 and reports whether it worked. |
| [`wildcardToVector4`](class/wildcard-to-vector4.md)`(value: any, fallback?: Vector4)` | `{ success: Bool, value: Vector4 }` | Converts an Any value to a Vector4 and reports whether it worked. |
| [`wildcardToRotator`](class/wildcard-to-rotator.md)`(value: any, fallback?: Rotator)` | `{ success: Bool, value: Rotator }` | Converts an Any value to a Rotator and reports whether it worked. |
| [`wildcardToQuaternion`](class/wildcard-to-quaternion.md)`(value: any, fallback?: Quaternion)` | `{ success: Bool, value: Quaternion }` | Converts an Any value to a Quaternion and reports whether it worked. |
| [`wildcardToTransform`](class/wildcard-to-transform.md)`(value: any, fallback?: Transform)` | `{ success: Bool, value: Transform }` | Converts an Any value to a Transform and reports whether it worked. |
| [`wildcardToColor`](class/wildcard-to-color.md)`(value: any, fallback?: Color)` | `{ success: Bool, value: Color }` | Converts an Any value to a Color and reports whether it worked. |
| [`wildcardToObject`](class/wildcard-to-object.md)`(value: any, fallback?: Object)` | `{ success: Bool, value: Object }` | Converts an Any value to an Object Reference and reports whether it worked. |
| [`wildcardToString`](class/wildcard-to-string.md)`(value: any)` | `String` | Converts any value to text and never fails. |
| [`wildcardTypeOf`](class/wildcard-type-of.md)`(value: any)` | `String` | Returns the name of the type a value holds, such as int or vec3. |
| [`wildcardIs`](class/wildcard-is.md)`(value: any, tag: String)` | `Bool` | Returns true when a value's type name matches the given tag. |

## Color

| Function | Returns | Description |
| --- | --- | --- |
| [`colorToHsv`](class/color-to-hsv.md)`(color: Color)` | `{ hue: Float, saturation: Float, value: Float, alpha: Float }` | Splits a color into hue, saturation and value. |
| [`hsvToColor`](class/hsv-to-color.md)`(hue: Float, saturation?: Float, value?: Float, alpha?: Float)` | `Color` | Builds a color from hue, saturation and value. |
| [`lerpColor`](class/lerp-color.md)`(a: Color, b: Color, alpha: Float)` | `Color` | Returns a color blended between two colors, using Alpha as the mix amount. |
| [`multiplyColor`](class/multiply-color.md)`(a: Color, b: Color)` | `Color` | Multiplies two colors channel by channel. |
| [`nearlyEqualColor`](class/nearly-equal-color.md)`(a: Color, b: Color, tolerance?: Float)` | `Bool` | Returns true when two colors are equal within a small tolerance. |

## ColorPalettes

| Function | Returns | Description |
| --- | --- | --- |
| [`getPaletteColor`](class/get-palette-color.md)`(paletteColor?: PaletteColor)` | `{ color: Color, isValid: Bool }` | Returns the color a Palette Color picks from a project palette, and whether that color still exists. |
| [`getPaletteColorByName`](class/get-palette-color-by-name.md)`(paletteName?: String, colorName?: String)` | `{ color: Color, isValid: Bool }` | Returns a project palette color by its palette's name and its own name. |
| [`makePaletteColor`](class/make-palette-color.md)`(paletteName?: String, colorName?: String)` | `PaletteColor` | Returns the Palette Color that names a palette and one of its colors. |
| [`getPaletteColorNames`](class/get-palette-color-names.md)`(paletteName?: String)` | `String[]` | Returns the names of the colors in a project palette, in palette order. |
| [`getPaletteNames`](class/get-palette-names.md)`()` | `String[]` | Returns the names of the project's color palettes, in Project Settings order. |
| [`equalPaletteColor`](class/equal-palette-color.md)`(a?: PaletteColor, b?: PaletteColor)` | `Bool` | Returns true when two Palette Colors pick the same color of the same palette. |
| [`notEqualPaletteColor`](class/not-equal-palette-color.md)`(a?: PaletteColor, b?: PaletteColor)` | `Bool` | Returns true when two Palette Colors pick different colors. |

## Component

| Function | Returns | Description |
| --- | --- | --- |
| [`getFirstComponentOfType`](class/get-first-component-of-type.md)`(classValue: Class<ActorComponent>)` | `ActorComponent` | Returns the first component of a type found on any actor in the game. |
| [`getAllComponentsOfType`](class/get-all-components-of-type.md)`(classValue: Class<ActorComponent>)` | `ActorComponent[]` | Returns every component of a type across all actors in the game. |
| [`getComponent`](class/get-component.md)`(target: Actor \| undefined, classValue: Class<ActorComponent>)` | `ActorComponent` | Returns the component of a given type on one actor. Also `this.getComponent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`hasComponent`](class/has-component.md)`(target: Actor \| undefined, classValue: Class<ActorComponent>)` | `Bool` | Returns true when an actor has a component of a given type. Also `this.hasComponent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addComponent`](class/add-component.md)`(target: Actor \| undefined, classValue: Class<ActorComponent>, transform?: Transform)` | `ActorComponent` | Adds a new component of a chosen type to an actor and returns it. Also `this.addComponent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`removeComponent`](class/remove-component.md)`(target: ActorComponent)` | `void` | Destroys a component and takes it off its actor. Also `this.removeComponent()` in Code classes of ActorComponent. |
| [`setVisibility`](class/set-visibility.md)`(target: ActorComponent, newVisibility?: Bool, propagateToChildren?: Bool)` | `void` | Shows or hides what the component draws. It keeps its place, so attached components follow it; Propagate to Children applies the same to them. Also `this.setVisibility()` in Code classes of ActorComponent. |
| [`isVisible`](class/is-visible.md)`(target: ActorComponent)` | `Bool` | True while the component draws, unless Set Visibility turned it off. Also `this.isVisible()` in Code classes of ActorComponent. |

## Curve

| Function | Returns | Description |
| --- | --- | --- |
| [`evaluateFloatCurve`](class/evaluate-float-curve.md)`(curve: FloatCurve \| undefined, time: Float)` | `Float` | Returns the Float Curve's value at **Time**. |
| [`evaluateVectorCurve`](class/evaluate-vector-curve.md)`(curve: VectorCurve \| undefined, time: Float)` | `Vector3` | Returns the Vector Curve's value at **Time**. |
| [`evaluateColorCurve`](class/evaluate-color-curve.md)`(curve: ColorCurve \| undefined, time: Float)` | `Color` | Returns the Color Curve's value at **Time**. |
| [`getFloatCurveTimeRange`](class/get-float-curve-time-range.md)`(curve?: FloatCurve)` | `FloatRange` | Returns the times of the Float Curve's first and last keys. |
| [`getVectorCurveTimeRange`](class/get-vector-curve-time-range.md)`(curve?: VectorCurve)` | `FloatRange` | Returns the times of the Vector Curve's first and last keys. |
| [`getColorCurveTimeRange`](class/get-color-curve-time-range.md)`(curve?: ColorCurve)` | `FloatRange` | Returns the times of the Color Curve's first and last keys. |
| [`getFloatCurveValueRange`](class/get-float-curve-value-range.md)`(curve?: FloatCurve)` | `FloatRange` | Returns the lowest and highest key values of a Float Curve. |
| [`getFloatCurveObject`](class/get-float-curve-object.md)`(curveAsset: Asset<FloatCurve>)` | `FloatCurveObject` | Returns the read-only object for a Float Curve asset. |
| [`getValueAtTimeFloatCurve`](class/get-value-at-time-float-curve.md)`(target: FloatCurveObject, time: Float)` | `Float` | Returns the Float Curve's value at **Time**. |
| [`getTimeRangeFloatCurve`](class/get-time-range-float-curve.md)`(target: FloatCurveObject)` | `FloatRange` | Returns the times of the Float Curve's first and last keys. |
| [`getKeyCountFloatCurve`](class/get-key-count-float-curve.md)`(target: FloatCurveObject)` | `Int` | Returns how many keys the Float Curve has. |
| [`getFloatCurve`](class/get-float-curve.md)`(target: FloatCurveObject)` | `FloatCurve` | Returns a copy of the asset's curve as a **Float Curve** value. |
| [`getValueRangeFloatCurve`](class/get-value-range-float-curve.md)`(target: FloatCurveObject)` | `FloatRange` | Returns the lowest and highest key values of the Float Curve. |
| [`getVectorCurveObject`](class/get-vector-curve-object.md)`(curveAsset: Asset<VectorCurve>)` | `VectorCurveObject` | Returns the read-only object for a Vector Curve asset. |
| [`getValueAtTimeVectorCurve`](class/get-value-at-time-vector-curve.md)`(target: VectorCurveObject, time: Float)` | `Vector3` | Returns the Vector Curve's value at **Time**. |
| [`getTimeRangeVectorCurve`](class/get-time-range-vector-curve.md)`(target: VectorCurveObject)` | `FloatRange` | Returns the times of the Vector Curve's first and last keys. |
| [`getKeyCountVectorCurve`](class/get-key-count-vector-curve.md)`(target: VectorCurveObject)` | `Int` | Returns how many keys the Vector Curve has. |
| [`getVectorCurve`](class/get-vector-curve.md)`(target: VectorCurveObject)` | `VectorCurve` | Returns a copy of the asset's curve as a **Vector Curve** value. |
| [`getColorCurveObject`](class/get-color-curve-object.md)`(curveAsset: Asset<ColorCurve>)` | `ColorCurveObject` | Returns the read-only object for a Color Curve asset. |
| [`getValueAtTimeColorCurve`](class/get-value-at-time-color-curve.md)`(target: ColorCurveObject, time: Float)` | `Color` | Returns the Color Curve's value at **Time**. |
| [`getTimeRangeColorCurve`](class/get-time-range-color-curve.md)`(target: ColorCurveObject)` | `FloatRange` | Returns the times of the Color Curve's first and last keys. |
| [`getKeyCountColorCurve`](class/get-key-count-color-curve.md)`(target: ColorCurveObject)` | `Int` | Returns how many keys the Color Curve has. |
| [`getColorCurve`](class/get-color-curve.md)`(target: ColorCurveObject)` | `ColorCurve` | Returns a copy of the asset's curve as a **Color Curve** value. |

## Data

| Function | Returns | Description |
| --- | --- | --- |
| [`readUnknownDataEntryAsync`](class/read-unknown-data-entry-async.md)`(tree: Asset<DataTree>, entryPath: String, dataDefinition: Asset<DataDefinition>)` | `Promise<{ value: Structure, found: Bool, error: String }>` | Loads a Data Tree and the Data Definition picked on the node in the background, then reads one entry from it. Waits: use `await`. |
| [`readUnknownDataEntry`](class/read-unknown-data-entry.md)`(tree: Asset<DataTree>, entryPath: String, dataDefinition: Asset<DataDefinition>)` | `{ value: Structure, found: Bool }` | Reads an entry's values from a Data Tree that is already loaded, as the Data Definition picked on the node, and returns a copy. |
| [`getDataChildren`](class/get-data-children.md)`(tree: Asset<DataTree>, entryPath: String)` | `{ entryPaths: String[], found: Bool }` | Returns the paths of an entry's immediate children, in sibling order. |
| [`getDataDescendants`](class/get-data-descendants.md)`(tree: Asset<DataTree>, entryPath: String)` | `{ entryPaths: String[], found: Bool }` | Returns the paths of every entry below an entry, with parents listed before their children. |
| [`getDataParent`](class/get-data-parent.md)`(tree: Asset<DataTree>, entryPath: String)` | `{ parentPath: String, found: Bool }` | Returns the path of an entry's parent. |

## Debug

| Function | Returns | Description |
| --- | --- | --- |
| [`assert`](class/assert.md)`(condition: Bool, message?: String)` | `void` | Reports an error for this node when a condition is false. |
| [`assertEqual`](class/assert-equal.md)`(actual: any, expected: any, message?: String)` | `void` | Reports an error for this node when two values differ, naming both values. Use it to check that a result is what you expect. |
| [`assertIsValid`](class/assert-is-valid.md)`(object: Object, message?: String)` | `void` | Reports an error for this node when an object reference is empty or its object has been destroyed. |
| [`print`](class/print.md)`(value?: any, key?: String, duration?: Float, color?: Color)` | `void` | Shows any value as on-screen text while the game runs. Lines appear at the top left of the game view, under Stats, newest first. |
| [`printString`](class/print-string.md)`(inString?: String, key?: String, duration?: Float, color?: Color)` | `void` | Shows a string as on-screen text while the game runs. Lines appear at the top left of the game view, under Stats, newest first. |
| [`executeConsoleCommand`](class/execute-console-command.md)`(command: String)` | `Promise<{ output: String, error: String }>` | Runs a console command and waits for it to finish. Waits: use `await`. |
| [`reportCommand`](class/report-command.md)`(success: Bool, output: String)` | `void` | Sets the success flag and output text returned by the running console command. |
| [`drawDebugLine`](class/draw-debug-line.md)`(start?: Vector3, end?: Vector3, thickness?: Float, color?: Color, duration?: Float)` | `void` | Draws a line between two world positions. |
| [`drawDebugPoint`](class/draw-debug-point.md)`(position?: Vector3, size?: Float, color?: Color, duration?: Float)` | `void` | Draws a small three-axis cross at a world position. |
| [`drawDebugBox`](class/draw-debug-box.md)`(center?: Vector3, extent?: Vector3, rotation?: Rotator, color?: Color, duration?: Float)` | `void` | Draws a wireframe box at a world position. |
| [`drawDebugSphere`](class/draw-debug-sphere.md)`(center?: Vector3, radius?: Float, segments?: Float, color?: Color, duration?: Float)` | `void` | Draws a wireframe sphere at a world position. |
| [`drawDebugCircle`](class/draw-debug-circle.md)`(center?: Vector3, radius?: Float, rotation?: Rotator, color?: Color, duration?: Float)` | `void` | Draws a circle outline at a world position. |
| [`drawDebugRectangle`](class/draw-debug-rectangle.md)`(center?: Vector3, width?: Float, height?: Float, rotation?: Rotator, color?: Color, duration?: Float)` | `void` | Draws a rectangle outline at a world position. |
| [`drawDebugSquare`](class/draw-debug-square.md)`(center?: Vector3, size?: Float, rotation?: Rotator, color?: Color, duration?: Float)` | `void` | Draws a square outline at a world position. |
| [`drawDebugCone`](class/draw-debug-cone.md)`(origin?: Vector3, direction?: Vector3, length?: Float, angle?: Float, color?: Color, duration?: Float)` | `void` | Draws a wireframe cone from a tip point along a direction. |
| [`drawDebugCylinder`](class/draw-debug-cylinder.md)`(start?: Vector3, end?: Vector3, radius?: Float, color?: Color, duration?: Float)` | `void` | Draws a wireframe cylinder between two world positions. |
| [`drawDebugArrow`](class/draw-debug-arrow.md)`(start?: Vector3, end?: Vector3, size?: Float, color?: Color, duration?: Float)` | `void` | Draws an arrow from a start position to an end position. |
| [`drawDebugFrustum`](class/draw-debug-frustum.md)`(origin?: Vector3, rotation?: Rotator, fov?: Float, aspect?: Float, near?: Float, far?: Float, color?: Color, duration?: Float)` | `void` | Draws a camera view frustum from a position and rotation. |
| [`drawDebugCoordinateSystem`](class/draw-debug-coordinate-system.md)`(origin?: Vector3, rotation?: Rotator, scale?: Float, color?: Color, duration?: Float)` | `void` | Draws red, green and blue axis lines for a position and rotation. |

## GameInstance

| Function | Returns | Description |
| --- | --- | --- |
| [`getGameInstance`](class/get-game-instance.md)`()` | `GameInstance` | Returns the Game Instance that lives for the whole play session. |
| [`getSceneLoadingProgress`](class/get-scene-loading-progress.md)`()` | `Float` | Returns how far the main Scene has loaded, from 0 to 1. |
| [`getSceneReference`](class/get-scene-reference.md)`()` | `Scene` | Returns the main Scene, or null while no Scene is loaded. |

## GlobalEvents

| Function | Returns | Description |
| --- | --- | --- |
| `call(reference: String, fields?: any)` | `void` | Calls a Global Event, as Call Global does, with its fields keyed by name. In graphs: [Call Global Event](class/call-global-event.md). |
| `bind(reference: String, handler: any)` | `() => void` | Receives a Global Event on this object, its fields keyed by name; returns the function that unbinds it. In graphs: [Global Event](class/global-event.md). |

## GlobalParameters

| Function | Returns | Description |
| --- | --- | --- |
| [`setGlobalFloatParameter`](class/set-global-float-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Float)` | `void` | Sets a parameter of a Global Parameter Collection for the rest of Play. |
| [`setGlobalVector2Parameter`](class/set-global-vector2-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Vector2)` | `void` | Sets a Vector2 parameter of a Global Parameter Collection for the rest of Play. |
| [`setGlobalVector3Parameter`](class/set-global-vector3-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Vector3)` | `void` | Sets a Vector3 parameter of a Global Parameter Collection for the rest of Play. |
| [`setGlobalVector4Parameter`](class/set-global-vector4-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Vector4)` | `void` | Sets a Vector4 parameter of a Global Parameter Collection for the rest of Play. |
| [`setGlobalColorParameter`](class/set-global-color-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Color)` | `void` | Sets a parameter of a Global Parameter Collection for the rest of Play. |
| [`getGlobalFloatParameter`](class/get-global-float-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Float, found: Bool }` | Returns a parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalVector2Parameter`](class/get-global-vector2-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Vector2, found: Bool }` | Returns a Vector2 parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalVector3Parameter`](class/get-global-vector3-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Vector3, found: Bool }` | Returns a Vector3 parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalVector4Parameter`](class/get-global-vector4-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Vector4, found: Bool }` | Returns a Vector4 parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalColorParameter`](class/get-global-color-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Color, found: Bool }` | Returns a parameter of a Global Parameter Collection: the value set this Play session, else its default. |

## Input

| Function | Returns | Description |
| --- | --- | --- |
| [`addInputActionBinding`](class/add-input-action-binding.md)`(inputAction: String \| InputType, key: Key, bindingOptions?: InputBinding)` | `Bool` | Adds a key binding to an Input Action while the game runs. |
| [`setInputActionBinding`](class/set-input-action-binding.md)`(inputBinding: InputBinding, key: Key)` | `Bool` | Changes the key of an existing Input Action binding. |
| [`removeInputActionBinding`](class/remove-input-action-binding.md)`(inputAction: String \| InputType, key: Key)` | `Bool` | Removes every binding of a key from an Input Action. |
| [`addInputAxisBinding`](class/add-input-axis-binding.md)`(inputAxis: String \| InputType, key: Key, bindingOptions?: InputBinding)` | `Bool` | Adds a key binding to an Input Axis while the game runs. |
| [`setInputAxisBinding`](class/set-input-axis-binding.md)`(inputBinding: InputBinding, key: Key)` | `Bool` | Changes the key of an existing Input Axis binding. |
| [`removeInputAxisBinding`](class/remove-input-axis-binding.md)`(inputAxis: String \| InputType, key: Key)` | `Bool` | Removes every binding of a key from an Input Axis. |
| [`getInputBindings`](class/get-input-bindings.md)`(input: String \| InputType)` | `InputBinding[]` | Returns the current bindings of an Input Action or Input Axis. |
| [`resetInputBindings`](class/reset-input-bindings.md)`(input: String \| InputType)` | `Bool` | Restores one Input Action or Input Axis to its authored bindings. |
| [`resetAllInputBindings`](class/reset-all-input-bindings.md)`()` | `void` | Removes all player binding changes and restores every authored binding. |
| [`exportInputBindings`](class/export-input-bindings.md)`()` | `String` | Returns the player's binding changes as text that can be saved. |
| [`importInputBindings`](class/import-input-bindings.md)`(data: String)` | `Bool` | Applies binding changes exported earlier, replacing the current changes. |
| [`isInputActionHeld`](class/is-input-action-held.md)`(inputAction: String \| InputType)` | `Bool` | Returns whether an Input Action is held this tick. |
| [`get2dJoystickMovementVector`](class/get-2d-joystick-movement-vector.md)`(target: Actor)` | `Vector2` | Returns where a placed 2D Joystick's stick is pushed, read straight from its actor. |
| [`setGamepadRumble`](class/set-gamepad-rumble.md)`(index: Int, intensity: Float, duration: Float)` | `void` | Vibrates a gamepad for a set time. |
| [`vibrateDevice`](class/vibrate-device.md)`(duration?: Float)` | `void` | Vibrates the phone or tablet for a set time. |
| [`getCursorPosition`](class/get-cursor-position.md)`()` | `{ position: Vector2, pressed: Bool }` | Returns the pointer position over the game view. |
| [`getTouchCount`](class/get-touch-count.md)`()` | `Int` | Returns how many touches the game view has this tick. |
| [`getTouch`](class/get-touch.md)`(index?: Int)` | `{ valid: Bool, touch: Touch, finger: Int, position: Vector2, delta: Vector2, pressure: Float, phase: TouchPhase }` | Returns one of this tick's touches by its place in the list. |
| [`findTouch`](class/find-touch.md)`(finger?: Int)` | `{ found: Bool, touch: Touch, position: Vector2, delta: Vector2, pressure: Float, phase: TouchPhase }` | Returns the touch with a given finger number this tick. |
| [`projectTouchToScene`](class/project-touch-to-scene.md)`(finger?: Int, channel?: CollisionChannel, drawDebug?: Bool, duration?: Float)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor, worldOrigin: Vector3, worldDirection: Vector3 }` | Casts a ray from the active camera through a touch and returns what it hits. |
| [`getDeviceMotion`](class/get-device-motion.md)`()` | `{ available: Bool, tilt: Vector2, acceleration: Vector3, rotationRate: Vector3 }` | Returns how the phone or tablet is tilted, moving and turning. |
| [`calibrateTilt`](class/calibrate-tilt.md)`()` | `void` | Makes the device's current pose the zero point for tilt. |
| [`projectCursorToScene`](class/project-cursor-to-scene.md)`(channel?: CollisionChannel, drawDebug?: Bool, duration?: Float)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor, worldOrigin: Vector3, worldDirection: Vector3 }` | Casts a ray from the active camera through the cursor and returns what it hits. |
| [`setInputMode`](class/set-input-mode.md)`(mode?: InputMode)` | `void` | Chooses whether the game, its Scene Layers or both receive pointer, key, touch and gamepad input. |
| [`getInputMode`](class/get-input-mode.md)`()` | `InputMode` | Returns whether the game, its Scene Layers or both receive input. |
| [`setMouseLock`](class/set-mouse-lock.md)`(enabled?: Bool)` | `void` | Locks the mouse to the game view while the cursor is hidden, or keeps it free. |
| [`isMouseLocked`](class/is-mouse-locked.md)`()` | `Bool` | Returns whether the mouse is locked to the game view now. |
| [`showCursor`](class/show-cursor.md)`()` | `void` | Shows the mouse pointer over the game view. On touch, it draws a ring at the last touch point instead. |
| [`hideCursor`](class/hide-cursor.md)`()` | `void` | Hides the mouse pointer over the game view, and on touch the ring at the last touch point. |
| `bindAction(action: String \| InputType, handlers: any)` | `() => void` | Runs started, held and released on this object as Event Input Action does; returns the function that unbinds them. In graphs: [Event Input Action](class/event-input-action.md). |
| `bindAxis(axis: String \| InputType, handlers: any)` | `() => void` | Runs started, held and released on this object as Event Input Axis does; returns the function that unbinds them. In graphs: [Event Input Axis](class/event-input-axis.md). |
| `bindAnyKey(handler: any)` | `() => void` | Runs on this object for every key newly pressed, as Event On Any Key Pressed does; returns the function that unbinds it. In graphs: [Event On Any Key Pressed](class/event-on-any-key-pressed.md). |
| `bindGamepadConnected(handler: any)` | `() => void` | Runs on this object when a gamepad connects, as Event On Gamepad Connected does; returns the function that unbinds it. In graphs: [Event On Gamepad Connected](class/event-on-gamepad-connected.md). |
| `bindGamepadDisconnected(handler: any)` | `() => void` | Runs on this object when a gamepad disconnects, as Event On Gamepad Disconnected does; returns the function that unbinds it. In graphs: [Event On Gamepad Disconnected](class/event-on-gamepad-disconnected.md). |
| `bindTouch(handlers: any)` | `() => void` | Runs began, moved and ended on this object as Event On Touch Began, Moved and Ended do; returns the function that unbinds them. In graphs: [Event On Touch Began](class/event-on-touch-began.md), [Event On Touch Moved](class/event-on-touch-moved.md) and [Event On Touch Ended](class/event-on-touch-ended.md). |
| `getActionValue(action: String \| InputType)` | `{ value: Bool, started: Bool, held: Bool, released: Bool, heldSeconds: Float, lastHeldSeconds: Float }` | An Input Action's state this tick: its value, whether it started, is held or was released, and its held seconds. Code only: no node. |
| `getAxisValue(axis: String \| InputType)` | `{ value: Float \| Vector2, started: Bool, held: Bool, released: Bool, heldSeconds: Float, lastHeldSeconds: Float }` | An Input Axis's state this tick: its value (a number, or X and Y), whether it started, is held or was released, and its held seconds. Code only: no node. |
| `isKeyDown(key: Key)` | `Bool` | Whether a key, mouse button, gamepad button, trigger or stick direction is held this tick. Code only: no node. |
| `getPressedKeys()` | `Key[]` | The keys, buttons and stick directions newly pressed this tick, in the order they were pressed. Code only: no node. |

## Interfaces

| Function | Returns | Description |
| --- | --- | --- |
| `call(target: Object, iface: any, method: String, ...args: any)` | `any` | Calls a Script Interface's function on an object, as Call Interface does; an object that does not implement it returns the outputs' defaults. Gives a Promise when the function waits: use `await`. In graphs: [Call Interface Function](class/call-interface-function.md). |
| `implements(target: Object, iface: any)` | `Bool` | Whether an object's class implements a Script Interface. Code only: no node. |

## Light

| Function | Returns | Description |
| --- | --- | --- |
| [`isLightEnabled`](class/is-light-enabled.md)`(target: LightComponent)` | `Bool` | Returns whether a light is on. |
| [`getLightColor`](class/get-light-color.md)`(target: LightComponent)` | `Color` | Returns the color of a light. |
| [`getLightIntensity`](class/get-light-intensity.md)`(target: LightComponent)` | `Float` | Returns how bright a light is. |
| [`setLightEnabled`](class/set-light-enabled.md)`(target: LightComponent, enabled: Bool)` | `void` | Turns a light on or off. |
| [`setLightColor`](class/set-light-color.md)`(target: LightComponent, color?: Color)` | `void` | Sets the color of a light. |
| [`setLightIntensity`](class/set-light-intensity.md)`(target: LightComponent, intensity: Float)` | `void` | Sets how bright a light is. |

## Literal

| Function | Returns | Description |
| --- | --- | --- |
| [`toStringBool`](class/to-string-bool.md)`(value: Bool)` | `String` | Converts a Bool to the text true or false. |
| [`toStringInt`](class/to-string-int.md)`(value: Int)` | `String` | Converts an Int to its text form, such as 42. |
| [`toStringFloat`](class/to-string-float.md)`(value: Float)` | `String` | Converts a Float to its text form, such as 1.5. |
| [`toStringVector2`](class/to-string-vector2.md)`(value: Vector2)` | `String` | Converts a Vector2 to text that lists its x and y values. |
| [`toStringVector3`](class/to-string-vector3.md)`(value: Vector3)` | `String` | Converts a Vector3 to text that lists its x, y and z values. |
| [`toStringVector4`](class/to-string-vector4.md)`(value: Vector4)` | `String` | Converts a Vector4 to text that lists its four values. |
| [`toStringRotator`](class/to-string-rotator.md)`(value: Rotator)` | `String` | Converts a Rotator to text that lists its pitch, roll and yaw. |
| [`toStringColor`](class/to-string-color.md)`(value: Color)` | `String` | Converts a Color to text that lists its four components. |

## Map

| Function | Returns | Description |
| --- | --- | --- |
| [`getMapValue`](class/get-map-value.md)`(map: Map<any, any>, key: any)` | `{ value: any, found: Bool }` | Returns the value stored for a key, and whether the key exists. |
| [`hasMapKey`](class/has-map-key.md)`(map: Map<any, any>, key: any)` | `Bool` | Returns true when a map contains a key. |
| [`getMapSize`](class/get-map-size.md)`(map: Map<any, any>)` | `Int` | Returns how many key and value pairs a map holds. |
| [`isMapEmpty`](class/is-map-empty.md)`(map: Map<any, any>)` | `Bool` | Returns true when a map has no entries. |
| [`getMapKeys`](class/get-map-keys.md)`(map: Map<any, any>)` | `any[]` | Returns all keys of a map as an array. |
| [`getMapValues`](class/get-map-values.md)`(map: Map<any, any>)` | `any[]` | Returns all values of a map as an array. |
| [`breakMap`](class/break-map.md)`(map: Map<any, any>)` | `{ keys: any[], values: any[] }` | Splits a map into an array of keys and an array of values. |

## Material

| Function | Returns | Description |
| --- | --- | --- |
| [`setMaterialInstance`](class/set-material-instance.md)`(target: ActorComponent, instance: Asset<MaterialInstance>)` | `Promise<MaterialObject>` | Assigns a Material Instance to a mesh component and returns its Material Object. Waits: use `await`. Also `this.setMaterialInstance()` in Code classes of ActorComponent. |
| [`getMaterialAsset`](class/get-material-asset.md)`(target: MaterialObject)` | `Asset<Material>` | Returns the Material or Material Instance asset that a Material Object renders. |
| [`getPostProcessEntry`](class/get-post-process-entry.md)`(owner: Object, entryId?: String)` | `MaterialObject` | Returns the Material Object of one post-process pass of a Scene, or of the passes every Scene Layer shares. |
| [`getMaterialFloatParameter`](class/get-material-float-parameter.md)`(target: MaterialObject, name?: String)` | `{ value: Float, found: Bool }` | Returns the current value of a named Float parameter on a Material Object. |
| [`getMaterialVector2Parameter`](class/get-material-vector2-parameter.md)`(target: MaterialObject, name?: String)` | `{ value: Vector2, found: Bool }` | Returns the current value of a named Vector2 parameter on a Material Object. |
| [`getMaterialVector3Parameter`](class/get-material-vector3-parameter.md)`(target: MaterialObject, name?: String)` | `{ value: Vector3, found: Bool }` | Returns the current value of a named Vector3 parameter on a Material Object. |
| [`getMaterialVector4Parameter`](class/get-material-vector4-parameter.md)`(target: MaterialObject, name?: String)` | `{ value: Vector4, found: Bool }` | Returns the current value of a named Vector4 parameter on a Material Object. |
| [`getMaterialColorParameter`](class/get-material-color-parameter.md)`(target: MaterialObject, name?: String)` | `{ value: Color, found: Bool }` | Returns the current value of a named Color parameter on a Material Object. |
| [`getMaterialTextureParameter`](class/get-material-texture-parameter.md)`(target: MaterialObject, name?: String)` | `{ value: Asset<Texture>, found: Bool }` | Returns the Texture assigned to a named Texture parameter on a Material Object. |
| [`resetMaterialFloatParameter`](class/reset-material-float-parameter.md)`(target: MaterialObject, name?: String)` | `Bool` | Restores a Float parameter on a Material Object to its original value. |
| [`resetMaterialVector2Parameter`](class/reset-material-vector2-parameter.md)`(target: MaterialObject, name?: String)` | `Bool` | Restores a Vector2 parameter on a Material Object to its original value. |
| [`resetMaterialVector3Parameter`](class/reset-material-vector3-parameter.md)`(target: MaterialObject, name?: String)` | `Bool` | Restores a Vector3 parameter on a Material Object to its original value. |
| [`resetMaterialVector4Parameter`](class/reset-material-vector4-parameter.md)`(target: MaterialObject, name?: String)` | `Bool` | Restores a Vector4 parameter on a Material Object to its original value. |
| [`resetMaterialColorParameter`](class/reset-material-color-parameter.md)`(target: MaterialObject, name?: String)` | `Bool` | Restores a Color parameter on a Material Object to its original value. |
| [`resetMaterialTextureParameter`](class/reset-material-texture-parameter.md)`(target: MaterialObject, name?: String)` | `Bool` | Restores a Texture parameter on a Material Object to its original Texture. |
| [`setMaterialFloatParameter`](class/set-material-float-parameter.md)`(target: MaterialObject, name: String \| undefined, value: Float)` | `void` | Sets a named Float parameter on a Material Object. |
| [`setMaterialVector2Parameter`](class/set-material-vector2-parameter.md)`(target: MaterialObject, name: String \| undefined, value: Vector2)` | `void` | Sets a named Vector2 parameter on a Material Object. |
| [`setMaterialVector3Parameter`](class/set-material-vector3-parameter.md)`(target: MaterialObject, name: String \| undefined, value: Vector3)` | `void` | Sets a named Vector3 parameter on a Material Object. |
| [`setMaterialVector4Parameter`](class/set-material-vector4-parameter.md)`(target: MaterialObject, name: String \| undefined, value: Vector4)` | `void` | Sets a named Vector4 parameter on a Material Object. |
| [`setMaterialColorParameter`](class/set-material-color-parameter.md)`(target: MaterialObject, name?: String, value?: Color)` | `void` | Sets a named Color parameter on a Material Object. |
| [`setMaterialTextureParameter`](class/set-material-texture-parameter.md)`(target: MaterialObject, name: String \| undefined, value: Asset<Texture>)` | `Promise<void>` | Sets a named Texture parameter on a Material Object, loading the Texture first. Waits: use `await`. |

## Math

| Function | Returns | Description |
| --- | --- | --- |
| [`add`](class/add.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | Returns the sum of two numbers or vectors. |
| [`subtract`](class/subtract.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | Returns the first number or vector minus the second. |
| [`multiply`](class/multiply.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | Returns the product of two numbers or vectors. |
| [`divide`](class/divide.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | Returns the first number or vector divided by the second. |
| [`modulo`](class/modulo.md)`(a: Float, b: Float)` | `Float` | Returns the remainder after dividing one number by another. |
| [`negate`](class/negate.md)`(value: Float \| Vector)` | `Float \| Vector` | Flips the sign of a number, or points a vector the opposite way. |
| [`abs`](class/abs.md)`(value: Float)` | `Float` | Returns the input with any negative sign removed. |
| [`getPi`](class/get-pi.md)`()` | `Float` | Returns the number PI, about 3.14159. |
| [`nearlyEqual`](class/nearly-equal.md)`(a: Float, b: Float, tolerance?: Float)` | `Bool` | Returns true when two numbers are almost the same. |
| [`equal`](class/equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when two numbers are exactly equal. |
| [`notEqual`](class/not-equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when two numbers are not exactly equal. |
| [`greaterThan`](class/greater-than.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is greater than **B**. |
| [`greaterOrEqual`](class/greater-or-equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is greater than or equal to **B**. |
| [`lessThan`](class/less-than.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is less than **B**. |
| [`lessOrEqual`](class/less-or-equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is less than or equal to **B**. |
| [`andBool`](class/and-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true only when both inputs are true. |
| [`orBool`](class/or-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true when at least one input is true. |
| [`notBool`](class/not-bool.md)`(value: Bool)` | `Bool` | Returns the opposite of the input: true becomes false and false becomes true. |
| [`lerp`](class/lerp.md)`(a: Float, b: Float, alpha: Float)` | `Float` | Blends from one value to another by an amount between 0 and 1. |
| [`clamp`](class/clamp.md)`(value: Float, min?: Float, max?: Float)` | `Float` | Limits a value so that it stays between a minimum and a maximum. |
| [`min`](class/min.md)`(a: Float, b: Float)` | `Float` | Returns the smaller of two numbers. |
| [`max`](class/max.md)`(a: Float, b: Float)` | `Float` | Returns the larger of two numbers. |
| [`sinRadians`](class/sin.md)`(value: Float)` | `Float` | Returns the sine of an angle in radians. |
| [`sinDegrees`](class/sin-degrees.md)`(value: Float)` | `Float` | Returns the sine of an angle in degrees. |
| [`cosRadians`](class/cos.md)`(value: Float)` | `Float` | Returns the cosine of an angle in radians. |
| [`cosDegrees`](class/cos-degrees.md)`(value: Float)` | `Float` | Returns the cosine of an angle in degrees. |
| [`tanRadians`](class/tan.md)`(value: Float)` | `Float` | Returns the tangent of an angle in radians. |
| [`tanDegrees`](class/tan-degrees.md)`(value: Float)` | `Float` | Returns the tangent of an angle in degrees. |
| [`asinRadians`](class/asin.md)`(value: Float)` | `Float` | Returns the arcsine of the input as an angle in radians. |
| [`asinDegrees`](class/asin-degrees.md)`(value: Float)` | `Float` | Returns the arcsine of the input as an angle in degrees. |
| [`acosRadians`](class/acos.md)`(value: Float)` | `Float` | Returns the arccosine of the input as an angle in radians. |
| [`acosDegrees`](class/acos-degrees.md)`(value: Float)` | `Float` | Returns the arccosine of the input as an angle in degrees. |
| [`atanRadians`](class/atan.md)`(value: Float)` | `Float` | Returns the arctangent of the input as an angle in radians. |
| [`atanDegrees`](class/atan-degrees.md)`(value: Float)` | `Float` | Returns the arctangent of the input as an angle in degrees. |
| [`atan2Radians`](class/atan2.md)`(y: Float, x: Float)` | `Float` | Returns the angle in radians of the point (X, Y), measured from the positive X axis. |
| [`atan2Degrees`](class/atan2-degrees.md)`(y: Float, x: Float)` | `Float` | Returns the angle in degrees of the point (X, Y), measured from the positive X axis. |
| [`radiansToDegrees`](class/radians-to-degrees.md)`(value: Float)` | `Float` | Converts the input from radians to degrees. |
| [`degreesToRadians`](class/degrees-to-radians.md)`(value: Float)` | `Float` | Converts the input from degrees to radians. |
| [`floor`](class/floor.md)`(value: Float)` | `Float` | Rounds the input down to the nearest whole number. |
| [`ceil`](class/ceil.md)`(value: Float)` | `Float` | Rounds the input up to the nearest whole number. |
| [`round`](class/round.md)`(value: Float)` | `Float` | Rounds the input to the nearest whole number. |
| [`sign`](class/sign.md)`(value: Float)` | `Float` | Returns -1, 0 or 1 depending on the sign of the input. |
| [`power`](class/power.md)`(base: Float, exp: Float)` | `Float` | Raises a base number to the power of an exponent. |
| [`sqrt`](class/sqrt.md)`(value: Float)` | `Float` | Returns the square root of the input. |
| [`equalBool`](class/equal-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true when two Bool values are the same. |
| [`notEqualBool`](class/not-equal-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true when two Bool values differ. |
| [`exp`](class/exp.md)`(value: Float)` | `Float` | Returns e raised to a power. |
| [`naturalLog`](class/natural-log.md)`(value: Float)` | `Float` | Returns the natural logarithm of a number. |
| [`logarithm`](class/logarithm.md)`(value: Float, base?: Float)` | `Float` | Returns the logarithm of a number to a chosen base. |
| [`truncate`](class/truncate.md)`(value: Float)` | `Int` | Drops the fraction of a number, rounding toward zero. |
| [`fraction`](class/fraction.md)`(value: Float)` | `Float` | Returns the part of a number after its whole number. |
| [`square`](class/square.md)`(value: Float)` | `Float` | Multiplies a number by itself. |
| [`wrap`](class/wrap.md)`(value: Float, min?: Float, max?: Float)` | `Float` | Keeps a number within a range by wrapping it round. |
| [`snapToGrid`](class/snap-to-grid.md)`(value: Float, gridSize?: Float)` | `Float` | Rounds a number to the nearest multiple of a grid size. |
| [`ease`](class/ease.md)`(a: Float, b: Float \| undefined, alpha: Float, curve?: EasingCurve)` | `Float` | Blends between two numbers along an easing curve. |
| [`normalizeAxis`](class/normalize-axis.md)`(angle: Float)` | `Float` | Wraps an angle in degrees to between -180 and 180. |
| [`clampAngle`](class/clamp-angle.md)`(angle: Float, minAngleDegrees?: Float, maxAngleDegrees?: Float)` | `Float` | Limits an angle in degrees to an arc. |
| [`xorBool`](class/xor-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true when exactly one of two booleans is true. |
| [`bitwiseAnd`](class/bitwise-and.md)`(a: Int, b: Int)` | `Int` | Returns the bits set in both of two integers. |
| [`bitwiseOr`](class/bitwise-or.md)`(a: Int, b: Int)` | `Int` | Returns the bits set in either of two integers. |
| [`bitwiseXor`](class/bitwise-xor.md)`(a: Int, b: Int)` | `Int` | Returns the bits set in exactly one of two integers. |
| [`bitwiseNot`](class/bitwise-not.md)`(value: Int)` | `Int` | Flips every bit of an integer. |
| [`shiftLeft`](class/shift-left.md)`(value: Int, shift?: Int)` | `Int` | Moves an integer's bits toward the high end. |
| [`shiftRight`](class/shift-right.md)`(value: Int, shift?: Int)` | `Int` | Moves an integer's bits toward the low end. |
| [`absInt`](class/abs-int.md)`(value: Int)` | `Int` | Returns a whole number with any negative sign removed. |
| [`minInt`](class/min-int.md)`(a: Int, b: Int)` | `Int` | Returns the smaller of two whole numbers. |
| [`maxInt`](class/max-int.md)`(a: Int, b: Int)` | `Int` | Returns the larger of two whole numbers. |
| [`clampInt`](class/clamp-int.md)`(value: Int, min?: Int, max?: Int)` | `Int` | Limits a whole number so that it stays between a minimum and a maximum. |
| [`signInt`](class/sign-int.md)`(value: Int)` | `Int` | Returns -1, 0 or 1 depending on the sign of a whole number. |
| [`interpToFloat`](class/interp-to-float.md)`(current: Float, target: Float, deltaTime: Float, interpSpeed?: Float)` | `Float` | Moves a number smoothly toward a target, slowing as it arrives. |
| [`interpToConstantFloat`](class/interp-to-constant-float.md)`(current: Float, target: Float, deltaTime: Float, interpSpeed?: Float)` | `Float` | Moves a number toward a target at a steady speed. |

## Navigation

| Function | Returns | Description |
| --- | --- | --- |
| [`findPathTo`](class/find-path-to.md)`(from: Vector3, to: Vector3)` | `Vector3[]` | Finds a walkable route between two points on the navigation mesh. |
| [`moveTo`](class/move-to.md)`(target: Actor \| undefined, destination: Vector3)` | `void` | Sends an actor toward a destination along the navigation mesh. Also `this.moveTo()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`stopMovement`](class/stop-movement.md)`(target?: Actor)` | `void` | Stops an actor that is walking along a navigation path. Also `this.stopMovement()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`isPathValid`](class/is-path-valid.md)`(from: Vector3, to: Vector3)` | `Bool` | Checks whether a walkable route exists between two points. |
| [`isNavigationBeingBuilt`](class/is-navigation-being-built.md)`()` | `Bool` | Returns whether the navigation mesh is being built while the game runs. |
| [`getClosestNavigablePoint`](class/get-closest-navigable-point.md)`(point: Vector3)` | `{ closest: Vector3, found: Bool }` | Finds the point on the navigation mesh nearest to a position. |
| [`getRandomPointInRadius`](class/get-random-point-in-radius.md)`(center: Vector3, radius: Float)` | `{ point: Vector3, found: Bool }` | Picks a random walkable point within a radius of a position. |
| [`addObstacle`](class/add-obstacle.md)`(kind: NavObstacleKind \| undefined, pose: Vector3, size: Vector3)` | `String` | Blocks part of the navigation mesh with an unwalkable box or cylinder. |
| [`removeObstacle`](class/remove-obstacle.md)`(id: String)` | `void` | Removes an obstacle that Add Obstacle placed, making the area walkable again. |

## Object

| Function | Returns | Description |
| --- | --- | --- |
| [`equalObject`](class/equal-object.md)`(a?: Object, b?: Object)` | `Bool` | Returns true when two references point to the same object. |
| [`notEqualObject`](class/not-equal-object.md)`(a?: Object, b?: Object)` | `Bool` | Returns true when two references point to different objects. |
| [`createObject`](class/create-object.md)`(classValue: Class<Object>)` | `Object` | Creates an object of a Class whose parent is Object, runs its **Event On Init**, and returns it. |
| [`collectGarbage`](class/collect-garbage.md)`()` | `void` | Collects the objects made by **Create Object** that nothing refers to any more, at the end of the current tick. |
| [`getClass`](class/get-class.md)`(object: Object)` | `Class<Object>` | Returns the object's Class, or None for a missing object. |
| [`classIsChildOf`](class/class-is-child-of.md)`(testClass: Class<Object>, parentClass: Class<Object>)` | `Bool` | True when Test Class is Parent Class or one of its child Classes. |
| [`getDisplayName`](class/get-display-name.md)`(target: Object)` | `String` | Returns an actor's or component's name, or the Class of any other object. Also `this.getDisplayName()` in Code classes of Object, Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor, ActorComponent, GameInstance, GameSubsystem, SceneSubsystem, EditorUtilityObject, BTTask, BTDecorator, BTService, RichText2DAppearMode, RichText2DLetterEffect, RichText2DDecorator, CustomEasingCurve and the [default actors](../scenes/actors.md#default-actors). |

## Particles

| Function | Returns | Description |
| --- | --- | --- |
| [`spawnParticlesAtLocation`](class/spawn-particles-at-location.md)`(system: Asset<ParticleSystem>, location: Vector3, rotation: Rotator, scale?: Vector3, autoDestroy?: Bool)` | `Actor` | Plays a Particle System once at a place in the world, without an actor class of its own. |
| [`spawnParticlesAttached`](class/spawn-particles-attached.md)`(system: Asset<ParticleSystem>, attachTo: Actor, bone: String \| undefined, locationOffset: Vector3, rotationOffset: Rotator, autoDestroy?: Bool)` | `Actor` | Plays a Particle System attached to an actor, or one of its bones, without an actor class of its own. |

## Physics

| Function | Returns | Description |
| --- | --- | --- |
| [`lineTrace`](class/line-trace.md)`(start: Vector3, end: Vector3, channel?: CollisionChannel, drawDebug?: Bool, actorsToIgnore?: Actor[], ignoreSelf?: Bool)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | Casts a ray from a start point to an end point and reports the first thing it hits. |
| [`sphereOverlapActors`](class/sphere-overlap-actors.md)`(center: Vector3, radius?: Float, channel?: CollisionChannel)` | `{ actors: Actor[], count: Int }` | Returns the actors whose colliders overlap a sphere at a given point. |
| [`sphereShapeSweep`](class/sphere-shape-sweep.md)`(start: Vector3, end: Vector3, radius?: Float, channel?: CollisionChannel, actorsToIgnore?: Actor[], ignoreSelf?: Bool)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | Sweeps a sphere from a start point to an end point and reports the first hit. |
| [`addImpulse`](class/add-impulse.md)`(target: Actor \| undefined, impulse: Vector3, strength?: Float)` | `void` | Applies an instant push to an actor's dynamic Rigid Body. Also `this.addImpulse()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getPhysicsLinearVelocity`](class/get-physics-linear-velocity.md)`(target?: Actor)` | `Vector3` | Returns how fast an actor's Rigid Body is moving. Also `this.getPhysicsLinearVelocity()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setPhysicsLinearVelocity`](class/set-physics-linear-velocity.md)`(target: Actor \| undefined, velocity: Vector3, addToCurrent?: Bool)` | `void` | Sets how fast an actor's Rigid Body moves. Also `this.setPhysicsLinearVelocity()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getPhysicsAngularVelocityInDegrees`](class/get-physics-angular-velocity-in-degrees.md)`(target?: Actor)` | `Vector3` | Returns how fast an actor's Rigid Body is spinning. Also `this.getPhysicsAngularVelocityInDegrees()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setPhysicsAngularVelocityInDegrees`](class/set-physics-angular-velocity-in-degrees.md)`(target: Actor \| undefined, angularVelocity: Vector3, addToCurrent?: Bool)` | `void` | Sets how fast an actor's Rigid Body spins. Also `this.setPhysicsAngularVelocityInDegrees()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addForce`](class/add-force.md)`(target: Actor \| undefined, force: Vector3)` | `void` | Pushes an actor's Rigid Body for one frame. Also `this.addForce()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addTorque`](class/add-torque.md)`(target: Actor \| undefined, torque: Vector3)` | `void` | Twists an actor's Rigid Body for one frame. Also `this.addTorque()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getMotionType`](class/get-motion-type.md)`(target?: Actor)` | `MotionType` | Returns how an actor's Rigid Body moves: Dynamic, Kinematic or Static. Also `this.getMotionType()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getMovementBase`](class/get-movement-base.md)`(target?: Actor)` | `{ actor: Actor, component: ActorComponent }` | Returns the actor and the component that an actor with Movement stands on. Also `this.getMovementBase()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setMotionType`](class/set-motion-type.md)`(target?: Actor, motionType?: MotionType)` | `void` | Changes how an actor's Rigid Body moves, such as turning physics simulation on or off. Also `this.setMotionType()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setLockPosition`](class/set-lock-position.md)`(target?: Actor, x?: Bool, y?: Bool, z?: Bool)` | `void` | Locks or frees an actor's Rigid Body along the world X, Y and Z axes, so it cannot move along a locked axis. Also `this.setLockPosition()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getLockPosition`](class/get-lock-position.md)`(target?: Actor)` | `{ x: Bool, y: Bool, z: Bool }` | Returns which world axes an actor's Rigid Body cannot move along. Also `this.getLockPosition()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setLockRotation`](class/set-lock-rotation.md)`(target?: Actor, x?: Bool, y?: Bool, z?: Bool)` | `void` | Locks or frees an actor's Rigid Body's rotation about the world X, Y and Z axes, so it cannot turn about a locked axis. Also `this.setLockRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getLockRotation`](class/get-lock-rotation.md)`(target?: Actor)` | `{ x: Bool, y: Bool, z: Bool }` | Returns which world axes an actor's Rigid Body cannot turn about. Also `this.getLockRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorEnableCollision`](class/set-actor-enable-collision.md)`(target?: Actor, enabled?: Bool)` | `void` | Turns all of an actor's collision off, or back on. Also `this.setActorEnableCollision()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorEnableCollision`](class/get-actor-enable-collision.md)`(target?: Actor)` | `Bool` | Returns whether an actor's collision is on. Also `this.getActorEnableCollision()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setColliderBoxShape`](class/set-collider-box-shape.md)`(target: ColliderComponent, halfExtents?: Vector3)` | `void` | Makes a Collider component a box of the size you give. |
| [`setColliderSphereShape`](class/set-collider-sphere-shape.md)`(target: ColliderComponent, radius?: Float)` | `void` | Makes a Collider component a sphere of the radius you give. |
| [`setColliderCapsuleShape`](class/set-collider-capsule-shape.md)`(target: ColliderComponent, radius?: Float, halfHeight?: Float)` | `void` | Makes a Collider component an upright capsule of the radius and height you give. |
| [`boxTrace`](class/box-trace.md)`(start: Vector3, end: Vector3, halfSize?: Vector3, orientation?: Rotator, channel?: CollisionChannel, actorsToIgnore?: Actor[], ignoreSelf?: Bool)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | Sweeps a box from a start point to an end point and reports the first hit. |
| [`capsuleTrace`](class/capsule-trace.md)`(start: Vector3, end: Vector3, radius?: Float, halfHeight?: Float, orientation?: Rotator, channel?: CollisionChannel, actorsToIgnore?: Actor[], ignoreSelf?: Bool)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | Sweeps a capsule from a start point to an end point and reports the first hit. |
| [`multiLineTrace`](class/multi-line-trace.md)`(start: Vector3, end: Vector3, channel?: CollisionChannel, actorsToIgnore?: Actor[], ignoreSelf?: Bool)` | `{ hits: HitResult[], hit: Bool }` | Casts a ray from a start point to an end point and reports every actor it passes through. |
| [`multiSphereTrace`](class/multi-sphere-trace.md)`(start: Vector3, end: Vector3, radius?: Float, channel?: CollisionChannel, actorsToIgnore?: Actor[], ignoreSelf?: Bool)` | `{ hits: HitResult[], hit: Bool }` | Sweeps a sphere from a start point to an end point and reports every actor it touches. |
| [`boxOverlapActors`](class/box-overlap-actors.md)`(center: Vector3, halfSize?: Vector3, orientation?: Rotator, channel?: CollisionChannel)` | `{ actors: Actor[], count: Int }` | Returns the actors whose colliders overlap a box at a given point. |
| [`capsuleOverlapActors`](class/capsule-overlap-actors.md)`(center: Vector3, radius?: Float, halfHeight?: Float, orientation?: Rotator, channel?: CollisionChannel)` | `{ actors: Actor[], count: Int }` | Returns the actors whose colliders overlap a capsule at a given point. |
| [`moveCharacter`](class/move-character.md)`(target: Actor \| undefined, translation: Vector3, offset?: Float, collider?: ColliderComponent)` | `void` | Moves an actor by a distance, sliding along solid colliders instead of passing through them. Also `this.moveCharacter()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`sampleWaterSurface`](class/sample-water-surface.md)`(worldPosition: Vector3, waterActor?: Actor)` | `{ found: Bool, surfaceHeight: Float, immersionDepth: Float, waterDepth: Float, surfaceNormal: Vector3, waterVelocity: Vector3, bankDistance: Float, waterActor: Actor }` | Samples the rendered water surface at a world position, including wave motion. |

## Project

| Function | Returns | Description |
| --- | --- | --- |
| [`getProjectName`](class/get-project-name.md)`()` | `String` | Returns the name of the project. |
| [`getProjectVersion`](class/get-project-version.md)`()` | `String` | Returns the version of the project as text. |
| [`getBuildNumber`](class/get-build-number.md)`()` | `Int` | Returns the build number of the project as a whole number. |
| [`getThirdPartyNotices`](class/get-third-party-notices.md)`()` | `Promise<{ notices: String, error: String }>` | Reads the licence notices of the open-source software your game runs on, so you can show them on a credits or legal screen. Waits: use `await`. |

## Quaternion

| Function | Returns | Description |
| --- | --- | --- |
| [`rotatorToQuaternion`](class/rotator-to-quaternion.md)`(value: Rotator)` | `Quaternion` | Converts a rotator in degrees into a quaternion. |
| [`quaternionToRotator`](class/quaternion-to-rotator.md)`(value: Quaternion)` | `Rotator` | Converts a quaternion into a rotator in degrees. |
| [`multiplyQuaternion`](class/multiply-quaternion.md)`(a: Quaternion, b: Quaternion)` | `Quaternion` | Combines two quaternion rotations into one. |
| [`inverseQuaternion`](class/inverse-quaternion.md)`(value: Quaternion)` | `Quaternion` | Returns the quaternion that undoes a rotation. |
| [`slerpQuaternion`](class/slerp-quaternion.md)`(a: Quaternion, b: Quaternion, alpha: Float)` | `Quaternion` | Blends between two quaternions along the shortest path, using Alpha as the amount. |
| [`rotateVector`](class/rotate-vector.md)`(quaternion: Quaternion, vector: Vector3)` | `Vector3` | Rotates a vector by a quaternion and returns the result. |
| [`normalizeQuaternion`](class/normalize-quaternion.md)`(value: Quaternion)` | `Quaternion` | Scales a quaternion to a length of 1 so it is a valid rotation. |

## Random

| Function | Returns | Description |
| --- | --- | --- |
| [`randomFloat`](class/random-float.md)`()` | `Float` | Returns a random number from 0 up to, but not including, 1. |
| [`randomBool`](class/random-bool.md)`()` | `Bool` | Returns true or false with equal chance. |
| [`randomBoolWithWeight`](class/random-bool-with-weight.md)`(weight?: Float)` | `Bool` | Returns true with the chance **Weight**. |
| [`randomUnitVector`](class/random-unit-vector.md)`()` | `Vector3` | Returns a random direction of length 1. |
| [`randomArrayItem`](class/random-array-item.md)`(array: any[])` | `{ item: any, index: Int }` | Returns a random item of the Array and its index. |
| [`setGlobalRandomizationSeed`](class/set-global-randomization-seed.md)`(seed: Seed)` | `void` | Makes the normal Random nodes continue from **Seed**. |
| [`getGlobalRandomizationSeed`](class/get-global-randomization-seed.md)`()` | `Seed` | Returns the global seed. |
| [`getStepCount`](class/get-step-count.md)`(seed: Seed)` | `Int` | Returns how many values have been drawn from **Seed**. |
| [`randomIntInRange`](class/random-int-in-range.md)`(min?: Int, max?: Int)` | `Int` | Returns a random whole number from **Min** to **Max**. |
| [`randomFloatInRange`](class/random-float-in-range.md)`(min?: Float, max?: Float)` | `Float` | Returns a random number from **Min** up to, but not including, **Max**. |
| [`randomVector2InRange`](class/random-vector2-in-range.md)`(min?: Vector2, max?: Vector2)` | `Vector2` | Returns a random Vector2 between **Min** and **Max**, with each axis drawn on its own. |
| [`randomVector3InRange`](class/random-vector3-in-range.md)`(min?: Vector3, max?: Vector3)` | `Vector3` | Returns a random vector between **Min** and **Max**, with each axis drawn on its own. |
| [`randomRotatorInRange`](class/random-rotator-in-range.md)`(min?: Rotator, max?: Rotator)` | `Rotator` | Returns a random rotator between **Min** and **Max**, with each axis drawn on its own. |
| `shuffleArray(array: any[])` | `void` | Puts the items of the array in a random order, in place, as Shuffle Array does to its variable. In graphs: [Shuffle Array](class/shuffle-array.md). |

## Range

| Function | Returns | Description |
| --- | --- | --- |
| [`clampIntToRange`](class/clamp-int-to-range.md)`(value: Int, min?: Int, max?: Int)` | `Int` | Returns **Value** limited to **Min** and **Max**. |
| [`clampVector3ToRange`](class/clamp-vector3-to-range.md)`(value: Vector3, min?: Vector3, max?: Vector3)` | `Vector3` | Returns **Value** limited to **Min** and **Max**, axis by axis. |
| [`isIntInRange`](class/is-int-in-range.md)`(value: Int, min?: Int, max?: Int)` | `Bool` | Returns true when **Value** lies between **Min** and **Max**. |
| [`isFloatInRange`](class/is-float-in-range.md)`(value: Float, min?: Float, max?: Float)` | `Bool` | Returns true when **Value** lies between **Min** and **Max**. |
| [`lerpFloatRange`](class/lerp-float-range.md)`(min: Float \| undefined, max: Float \| undefined, alpha: Float)` | `Float` | Returns the value at **Alpha** between **Min** and **Max**. |
| [`mapFloatRange`](class/map-float-range.md)`(value: Float, inMin: Float \| undefined, inMax: Float \| undefined, outMin: Float \| undefined, outMax: Float \| undefined, clamp: Bool)` | `Float` | Maps **Value** from **In Min** – **In Max** to **Out Min** – **Out Max**. |

## Render

| Function | Returns | Description |
| --- | --- | --- |
| [`spawnDecal`](class/spawn-decal.md)`(material: Asset<Material>, location: Vector3, rotation: Rotator, size?: Vector3, tint?: Color, opacity?: Float, lifetime?: Float, fadeOutDuration?: Float)` | `void` | Projects a pooled runtime decal of a Decal Material onto opaque world surfaces at a world location and orientation, without spawning an actor. |
| [`getRenderTargetMode`](class/get-render-target-mode.md)`(renderTarget: Asset<RenderTarget>)` | `RenderTargetMode` | Returns what a Render Target records: Scene Color, Depth Pass or World Normal. |
| [`getTextureRenderTarget`](class/get-texture-render-target.md)`(texture: Asset<RenderTargetTexture>)` | `Asset<RenderTarget>` | Returns the Render Target that a Render Target Texture displays. |
| [`convertToSprite`](class/convert-to-sprite.md)`(texture: Asset<Texture>)` | `Asset<Sprite>` | Turns a Texture into a Sprite value, so Set Sprite can show the whole image without a Sprite asset. |
| [`captureRenderTarget`](class/capture-render-target.md)`(capture: RenderTargetCapture)` | `void` | Requests one capture from a Render Target Capture actor. Also `this.captureRenderTarget()` in Code classes of RenderTargetCapture. |
| [`recaptureReflectionProbes`](class/recapture-reflection-probes.md)`()` | `void` | Recaptures every Reflection Probe in the play world. |
| [`getCaptureRenderTarget`](class/get-capture-render-target.md)`(capture: RenderTargetCapture)` | `Asset<RenderTarget>` | Returns the Render Target that a Render Target Capture actor draws into. Also `this.getCaptureRenderTarget()` in Code classes of RenderTargetCapture. |
| [`setCaptureRenderTarget`](class/set-capture-render-target.md)`(capture: RenderTargetCapture, renderTarget: Asset<RenderTarget>)` | `void` | Changes the Render Target that a Render Target Capture actor draws into. Also `this.setCaptureRenderTarget()` in Code classes of RenderTargetCapture. |
| [`getCaptureEnabled`](class/get-capture-enabled.md)`(capture: RenderTargetCapture)` | `Bool` | Returns whether a Render Target Capture actor is allowed to capture. Also `this.getCaptureEnabled()` in Code classes of RenderTargetCapture. |
| [`setCaptureEnabled`](class/set-capture-enabled.md)`(capture: RenderTargetCapture, enabled: Bool)` | `void` | Turns a Render Target Capture actor on or off. Also `this.setCaptureEnabled()` in Code classes of RenderTargetCapture. |
| [`getCaptureEveryFrame`](class/get-capture-every-frame.md)`(capture: RenderTargetCapture)` | `Bool` | Returns whether a Render Target Capture actor updates every frame. Also `this.getCaptureEveryFrame()` in Code classes of RenderTargetCapture. |
| [`setCaptureEveryFrame`](class/set-capture-every-frame.md)`(capture: RenderTargetCapture, everyFrame: Bool)` | `void` | Sets whether a Render Target Capture actor updates every frame. Also `this.setCaptureEveryFrame()` in Code classes of RenderTargetCapture. |
| [`getCaptureOnlyActors`](class/get-capture-only-actors.md)`(capture: RenderTargetCapture)` | `Bool` | Returns whether a capture draws only the actors in its list. Also `this.getCaptureOnlyActors()` in Code classes of RenderTargetCapture. |
| [`setCaptureOnlyActors`](class/set-capture-only-actors.md)`(capture: RenderTargetCapture, onlyActors: Bool)` | `void` | Sets whether a capture draws only the actors in its list. Also `this.setCaptureOnlyActors()` in Code classes of RenderTargetCapture. |
| [`getCaptureActors`](class/get-capture-actors.md)`(capture: RenderTargetCapture)` | `Actor[]` | Returns the list of actors that a capture is limited to. Also `this.getCaptureActors()` in Code classes of RenderTargetCapture. |
| [`setCaptureActors`](class/set-capture-actors.md)`(capture: RenderTargetCapture, actors: Actor[])` | `void` | Sets the list of actors that a capture is limited to. Also `this.setCaptureActors()` in Code classes of RenderTargetCapture. |
| [`getCaptureFieldOfView`](class/get-capture-field-of-view.md)`(capture: RenderTargetCapture)` | `Float` | Returns the field of view of a capture actor's camera, in degrees. Also `this.getCaptureFieldOfView()` in Code classes of RenderTargetCapture. |
| [`setCaptureFieldOfView`](class/set-capture-field-of-view.md)`(capture: RenderTargetCapture, fieldOfView: Float)` | `void` | Sets the field of view of a capture actor's camera, in degrees. Also `this.setCaptureFieldOfView()` in Code classes of RenderTargetCapture. |
| [`getCaptureNearClip`](class/get-capture-near-clip.md)`(capture: RenderTargetCapture)` | `Float` | Returns the near clip distance of a capture actor's camera. Also `this.getCaptureNearClip()` in Code classes of RenderTargetCapture. |
| [`setCaptureNearClip`](class/set-capture-near-clip.md)`(capture: RenderTargetCapture, nearClip: Float)` | `void` | Sets the near clip distance of a capture actor's camera. Also `this.setCaptureNearClip()` in Code classes of RenderTargetCapture. |
| [`getCaptureFarClip`](class/get-capture-far-clip.md)`(capture: RenderTargetCapture)` | `Float` | Returns the far clip distance of a capture actor's camera. Also `this.getCaptureFarClip()` in Code classes of RenderTargetCapture. |
| [`setCaptureFarClip`](class/set-capture-far-clip.md)`(capture: RenderTargetCapture, farClip: Float)` | `void` | Sets the far clip distance of a capture actor's camera. Also `this.setCaptureFarClip()` in Code classes of RenderTargetCapture. |
| [`setSpriteTint`](class/set-sprite-tint.md)`(target: SpriteComponent, tint?: Color)` | `void` | Sets the color a Sprite component's image is multiplied by, its Tint. |
| [`getSpriteTint`](class/get-sprite-tint.md)`(target: SpriteComponent)` | `Color` | Returns the Tint a Sprite component's image is multiplied by. |
| [`setSpriteFlip`](class/set-sprite-flip.md)`(target: SpriteComponent, flipX?: Bool, flipY?: Bool)` | `void` | Mirrors a Sprite component's image left to right, top to bottom, or both. |
| [`getSpriteFlip`](class/get-sprite-flip.md)`(target: SpriteComponent)` | `{ flipX: Bool, flipY: Bool }` | Returns whether a Sprite component's image is mirrored left to right and top to bottom. |
| [`worldToTile`](class/world-to-tile.md)`(target: TilemapComponent, location: Vector3)` | `{ x: Int, y: Int, inBounds: Bool }` | Returns the Tilemap cell under a world location. |
| [`tileToWorld`](class/tile-to-world.md)`(target: TilemapComponent, x: Int, y: Int)` | `{ location: Vector3, inBounds: Bool }` | Returns the world location of a Tilemap cell's centre. |
| [`getTile`](class/get-tile.md)`(target: TilemapComponent, layer: String \| undefined, x: Int, y: Int)` | `{ tileset: Asset<Tileset>, tileId: Int, hasTile: Bool }` | Returns the tile on one cell of a Tilemap layer. |
| [`setTile`](class/set-tile.md)`(target: TilemapComponent, layer: String \| undefined, x: Int, y: Int, tileset: Asset<Tileset>, tileId?: Int)` | `Bool` | Places one tile on a cell of an actor's Tilemap while the game runs. |
| [`clearTile`](class/clear-tile.md)`(target: TilemapComponent, layer: String \| undefined, x: Int, y: Int)` | `Bool` | Empties one cell of an actor's Tilemap while the game runs. |

## RichText

| Function | Returns | Description |
| --- | --- | --- |
| [`getTagValue`](class/get-tag-value.md)`(key: String)` | `String` | Returns the value the tag a Letter Effect or a Rich Text Decorator is running for gives one of its keywords. |

## Rotator

| Function | Returns | Description |
| --- | --- | --- |
| [`equalRotator`](class/equal-rotator.md)`(a: Rotator, b: Rotator)` | `Bool` | Returns true when two rotators turn to exactly the same angles. |
| [`notEqualRotator`](class/not-equal-rotator.md)`(a: Rotator, b: Rotator)` | `Bool` | Returns true when two rotators do not turn to exactly the same angles. |
| [`interpToRotator`](class/interp-to-rotator.md)`(current: Rotator, target: Rotator, deltaTime: Float, interpSpeed?: Float)` | `Rotator` | Turns a rotator smoothly toward a target, slowing as it arrives. |
| [`combineRotators`](class/combine-rotators.md)`(a: Rotator, b: Rotator)` | `Rotator` | Combines two rotators into a single rotation. |
| [`deltaRotator`](class/delta-rotator.md)`(from: Rotator, to: Rotator)` | `Rotator` | Returns the rotation that turns one rotator into another. |
| [`inverseRotator`](class/inverse-rotator.md)`(value: Rotator)` | `Rotator` | Returns the rotation that undoes a given rotator. |
| [`lerpRotator`](class/lerp-rotator.md)`(a: Rotator, b: Rotator, alpha: Float)` | `Rotator` | Blends between two rotators along the shortest turn, using Alpha as the amount. |
| [`getForwardVector`](class/get-forward-vector.md)`(value: Rotator)` | `Vector3` | Returns the forward direction of a rotator as a unit vector. |
| [`getRightVector`](class/get-right-vector.md)`(value: Rotator)` | `Vector3` | Returns the right direction of a rotator as a unit vector. |
| [`getUpVector`](class/get-up-vector.md)`(value: Rotator)` | `Vector3` | Returns the up direction of a rotator as a unit vector. |
| [`findLookAtRotation`](class/find-look-at-rotation.md)`(from: Vector3, target: Vector3)` | `Rotator` | Returns the rotation that makes forward point from one location toward another. |
| [`nearlyEqualRotator`](class/nearly-equal-rotator.md)`(a: Rotator, b: Rotator, tolerance?: Float)` | `Bool` | Returns true when two rotators are equal within a small tolerance. |

## SaveGame

| Function | Returns | Description |
| --- | --- | --- |
| [`getSaveData`](class/get-save-data.md)`()` | `any` | Returns the current values of the default Save Game as one record. |
| [`newGame`](class/new-game.md)`()` | `Promise<{ error: String, errorCode: String, saveData: any }>` | Resets the game's save data to its defaults, ready for a fresh playthrough. Waits: use `await`. |
| [`saveGame`](class/save-game.md)`(slot?: String, profile?: String)` | `Promise<{ error: String, errorCode: String, save: SaveGameInfo }>` | Writes the current save data to a slot. Waits: use `await`. |
| [`loadGame`](class/load-game.md)`(slot?: String, profile?: String)` | `Promise<{ error: String, errorCode: String, save: SaveGameInfo, actorsRestored: Bool, savedScene: Asset<Scene> }>` | Restores the game from a saved slot. Waits: use `await`. |
| [`listSaves`](class/list-saves.md)`(profile?: String)` | `Promise<{ error: String, errorCode: String, saves: SaveGameInfo[] }>` | Lists the saved slots of a profile. Waits: use `await`. |
| [`deleteSave`](class/delete-save.md)`(slot?: String, profile?: String)` | `Promise<{ error: String, errorCode: String }>` | Deletes a saved slot, including the older copies kept for migration. Waits: use `await`. |
| [`registerSaveActor`](class/register-save-actor.md)`(target: Actor, persistentId?: String)` | `void` | Gives a spawned actor a persistent ID, so that loading a save restores the one your game spawned instead of replacing it. Also `this.registerSaveActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`registerSaveMigration`](class/register-save-migration.md)`(fromVersion?: Int)` | `void` | Registers a step that upgrades saves from an older Save Game schema version. |
| `isLoading()` | `Bool` | Whether the game loads a save right now, as the Is Loading node tells. In graphs: [Is Loading](class/is-loading.md). |
| `getSaveField(field: String)` | `T` | The value of the default Save Game's field with this name, as its Get Save node reads it. In graphs: [Get Save Field](class/get-save-field.md). |
| `setSaveField(field: String, value: any)` | `void` | Sets the default Save Game's field with this name, as its Set Save node does. In graphs: [Set Save Field](class/set-save-field.md). |
| `getMigrationField(field: String)` | `T` | Inside saveMigration: the staged save's field with this name, or with this permanent ID for a removed field. In graphs: [Get Migration Field](class/get-migration-field.md). |
| `setMigrationField(field: String, value: any)` | `void` | Inside saveMigration: sets the staged save's field with this name, or with this permanent ID. In graphs: [Set Migration Field](class/set-migration-field.md). |

## Scalability

| Function | Returns | Description |
| --- | --- | --- |
| [`getEffectiveScalability`](class/get-effective-scalability.md)`()` | `{ settings: ScalabilitySnapshot, ready: Bool, vignetteColor: Color, celOutlineColor: Color }` | Returns the quality settings you requested and the ones the renderer is using. |
| [`setScalabilityPreset`](class/set-scalability-preset.md)`(preset?: ScalabilityPreset)` | `ScalabilityResult` | Applies a Low, Medium, High or Ultra quality tier to the current session. |
| [`setRenderScale`](class/set-render-scale.md)`(scale?: Float)` | `ScalabilityResult` | Sets the render scale of the 3D world. |
| [`setRenderResolution`](class/set-render-resolution.md)`(width?: Int, height?: Int)` | `ScalabilityResult` | Locks the rendered output to a fixed width and height, with black bars if needed. |
| [`setFrameCap`](class/set-frame-cap.md)`(framesPerSecond?: Float)` | `ScalabilityResult` | Limits how many frames per second the game runs and presents. |
| [`setShadowsEnabled`](class/set-shadows-enabled.md)`(enabled?: Bool)` | `ScalabilityResult` | Turns shadows on or off for the current session without losing their settings. |
| [`setAntiAliasingQuality`](class/set-anti-aliasing-quality.md)`(quality?: AntiAliasingQuality)` | `ScalabilityResult` | Sets how much the project's anti-aliasing may cost for the current session: **Low**, **Medium** or **High**. |
| [`setAntiAliasingMethod`](class/set-anti-aliasing-method.md)`(method?: AntiAliasingMethod)` | `ScalabilityResult` | Overrides the project's **Anti-Aliasing Method** for the current session: **MSAA**, **FXAA** or **Off**. |
| [`setOcclusionCulling`](class/set-occlusion-culling.md)`(enabled?: Bool)` | `ScalabilityResult` | Overrides the project's **Occlusion Culling** for the current session. |
| [`setVignetteColor`](class/set-vignette-color.md)`(color?: Color)` | `ScalabilityResult` | Sets the vignette tint color for the current session. |
| [`setRenderMode`](class/set-render-mode.md)`(mode?: RenderMode)` | `ScalabilityResult` | Switches between PBR and CEL rendering for the current session. |
| [`setResolutionQuality`](class/set-resolution-quality.md)`(settings: ResolutionQuality)` | `ScalabilityResult` | Sets the render scale of the 3D world. |
| [`setShadowQuality`](class/set-shadow-quality.md)`(settings: ShadowQuality)` | `ScalabilityResult` | Sets shadow map size, filter quality, distance and the limits for local-light shadows. |
| [`setShadowAppearance`](class/set-shadow-appearance.md)`(settings: ShadowAppearance)` | `ScalabilityResult` | Overrides the project's shadow filter, contact hardening, bias and distance fade for the current session. |
| [`setLightingQuality`](class/set-lighting-quality.md)`(settings: LightingQuality)` | `ScalabilityResult` | Chooses automatic or manual limits on how many local lights are drawn. |
| [`setTextureQuality`](class/set-texture-quality.md)`(settings: TextureQuality)` | `ScalabilityResult` | Sets texture detail bias, anisotropic filtering and the texture memory budget. |
| [`setMaterialQuality`](class/set-material-quality.md)`(settings: MaterialQuality)` | `ScalabilityResult` | Sets which input every Quality Switch node in a Material takes. |
| [`setGeometryQuality`](class/set-geometry-quality.md)`(settings: GeometryQuality)` | `ScalabilityResult` | Turns automatic Model level of detail on or off, scales when simpler levels take over, and caps what Mirrors draw live. |
| [`setWaterQuality`](class/set-water-quality.md)`(settings: WaterQuality)` | `ScalabilityResult` | Caps the rendering cost of water, including shading, mesh density, reflections and wave detail. |
| [`setWaterStyle`](class/set-water-style.md)`(style?: WaterStyle)` | `ScalabilityResult` | Changes the look of all water for the current session. |
| [`setPostProcessingQuality`](class/set-post-processing-quality.md)`(settings: PostProcessingQuality)` | `ScalabilityResult` | Scales the resolution of post-process passes that allow scalable resolution, and sets the Anti-Aliasing Quality. |
| [`setRenderingEffects`](class/set-rendering-effects.md)`(settings: RenderEffects)` | `ScalabilityResult` | Sets the color pipeline, tone mapping, exposure, contrast, bloom and vignette. Anti-aliasing is set with Set Anti-Aliasing Method and Set Anti-Aliasing Quality. |
| [`setCelShading`](class/set-cel-shading.md)`(settings: CelShading)` | `ScalabilityResult` | Changes CEL banding, specular highlights, light mixing and outlines. |
| [`setCelOutlines`](class/set-cel-outlines.md)`(enabled?: Bool, color?: Color, width?: Float)` | `ScalabilityResult` | Turns global CEL outlines on or off and sets their color and width. |
| [`setPixelArt`](class/set-pixel-art.md)`(settings: PixelArt)` | `ScalabilityResult` | Changes whether the world draws as Pixel Art, its pixel style, the picture's height and its outlines. |
| [`setPixelArtEnabled`](class/set-pixel-art-enabled.md)`(enabled?: Bool)` | `ScalabilityResult` | Turns drawing the world as Pixel Art on or off for the current session. |
| [`setPixelArtStyle`](class/set-pixel-art-style.md)`(style?: PixelArtStyle)` | `ScalabilityResult` | Chooses what Pixel Art's game pixels stay with while the camera moves: the screen or the world. |
| [`setPixelArtOutlines`](class/set-pixel-art-outlines.md)`(enabled?: Bool, color?: Color, width?: Int)` | `ScalabilityResult` | Turns Pixel Art's outlines on or off and sets their color and width in game pixels. |
| [`setEnvironmentLighting`](class/set-environment-lighting.md)`(settings: EnvironmentLighting)` | `ScalabilityResult` | Changes image-based lighting: whether it is on, its intensity, rotation and CEL strength. |
| [`resetScalabilityToDefaults`](class/reset-scalability-to-defaults.md)`()` | `ScalabilityResult` | Clears all temporary quality and rendering changes made during this session, so the game returns to the values it started with. |

## Scene

| Function | Returns | Description |
| --- | --- | --- |
| [`changeScene`](class/change-scene.md)`(scene: Asset<Scene>)` | `void` | Leaves the current Scene and loads another one. |
| [`registerScenePostProcessing`](class/register-scene-post-processing.md)`(material: Asset<Material>)` | `MaterialObject` | Adds a post-process Material after the current Scene's post-process passes and returns the new pass's Material Object. |
| [`unregisterScenePostProcessing`](class/unregister-scene-post-processing.md)`(material: Asset<Material>)` | `void` | Removes the first of the current Scene's post-process passes that uses a Material. |
| [`getTargetSceneName`](class/get-target-scene-name.md)`(target: SceneStreamingActor)` | `String` | Returns the name of the Scene that a Scene Streaming Actor loads. Also `this.getTargetSceneName()` in Code classes of SceneStreamingActor. |
| [`loadSceneAsync`](class/load-scene-async.md)`(target: SceneStreamingActor)` | `void` | Starts loading a Scene Streaming Actor's Scene while the game keeps running. Also `this.loadSceneAsync()` in Code classes of SceneStreamingActor. |
| [`unloadSceneAsync`](class/unload-scene-async.md)`(target: SceneStreamingActor)` | `void` | Starts unloading a Scene Streaming Actor's Scene while the game keeps running. Also `this.unloadSceneAsync()` in Code classes of SceneStreamingActor. |
| [`loadSceneBlocking`](class/load-scene-blocking.md)`(target: SceneStreamingActor)` | `Promise<void>` | Loads a Scene Streaming Actor's Scene and waits until it is ready, pausing the game. Waits: use `await`. Also `this.loadSceneBlocking()` in Code classes of SceneStreamingActor. |
| [`unloadSceneBlocking`](class/unload-scene-blocking.md)`(target: SceneStreamingActor)` | `Promise<void>` | Unloads a Scene Streaming Actor's Scene and waits until it is gone, pausing the game. Waits: use `await`. Also `this.unloadSceneBlocking()` in Code classes of SceneStreamingActor. |
| [`isSceneLoaded`](class/is-scene-loaded.md)`(target: SceneStreamingActor)` | `Bool` | Returns true once all actors and render resources of a streamed Scene are ready. Also `this.isSceneLoaded()` in Code classes of SceneStreamingActor. |
| [`getSceneLoadProgress`](class/get-scene-load-progress.md)`(target: SceneStreamingActor)` | `Float` | Returns how far a streamed Scene has loaded, from 0 to 1. Also `this.getSceneLoadProgress()` in Code classes of SceneStreamingActor. |
| [`getSceneState`](class/get-scene-state.md)`(target: SceneStreamingActor)` | `SceneStreamingState` | Returns whether a streamed Scene is unloaded, loading, loaded or unloading. Also `this.getSceneState()` in Code classes of SceneStreamingActor. |

## SceneLayer

| Function | Returns | Description |
| --- | --- | --- |
| [`getRenderTransform`](class/get-render-transform.md)`(target?: Object)` | `{ translation: Vector2, rotation: Float, scale: Vector2, shear: Vector2, pivot: Vector2 }` | Returns the render transform of a Scene Layer actor or component. Also `this.getRenderTransform()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setRenderTransform`](class/set-render-transform.md)`(target?: Object, translation?: Vector2, rotation?: Float, scale?: Vector2, shear?: Vector2, pivot?: Vector2)` | `void` | Sets every value of the render transform of a Scene Layer actor or component. Also `this.setRenderTransform()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setRenderTransformTranslation`](class/set-render-transform-translation.md)`(target?: Object, newTranslation?: Vector2)` | `void` | Sets the render translation of a Scene Layer actor or component, keeping its other render transform values. Also `this.setRenderTransformTranslation()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setRenderTransformRotation`](class/set-render-transform-rotation.md)`(target?: Object, newRotation?: Float)` | `void` | Sets the render rotation of a Scene Layer actor or component, keeping its other render transform values. Also `this.setRenderTransformRotation()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setRenderTransformScale`](class/set-render-transform-scale.md)`(target?: Object, newScale?: Vector2)` | `void` | Sets the render scale of a Scene Layer actor or component, keeping its other render transform values. Also `this.setRenderTransformScale()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setRenderTransformShear`](class/set-render-transform-shear.md)`(target?: Object, newShear?: Vector2)` | `void` | Sets the render shear of a Scene Layer actor or component, keeping its other render transform values. Also `this.setRenderTransformShear()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setRenderTransformPivot`](class/set-render-transform-pivot.md)`(target?: Object, newPivot?: Vector2)` | `void` | Sets the render pivot of a Scene Layer actor or component, keeping its other render transform values. Also `this.setRenderTransformPivot()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`createSceneLayer`](class/create-scene-layer.md)`(asset: Asset<SceneLayer>, zOrder: Int)` | `Promise<SceneLayer>` | Creates a Scene Layer from an asset and waits until it is ready. Waits: use `await`. |
| [`removeSceneLayer`](class/remove-scene-layer.md)`(target: SceneLayer)` | `void` | Removes a Scene Layer and all of its actors. |
| [`clearSceneLayer`](class/clear-scene-layer.md)`()` | `void` | Removes every Scene Layer and all of their actors. |
| [`registerSceneLayerPostProcessing`](class/register-scene-layer-post-processing.md)`(material: Asset<Material>)` | `MaterialObject` | Adds a post-process Material to the passes every Scene Layer shares and returns the new pass's Material Object. |
| [`unregisterSceneLayerPostProcessing`](class/unregister-scene-layer-post-processing.md)`(material: Asset<Material>)` | `void` | Removes a post-process Material from the passes every Scene Layer shares. |
| [`getOwningSceneLayer`](class/get-owning-scene-layer.md)`(target?: Actor)` | `SceneLayer` | Returns the Scene Layer an actor belongs to. Also `this.getOwningSceneLayer()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorZOrder`](class/get-actor-z-order.md)`(target?: Actor)` | `Int` | Returns an actor's draw order in a 2D view: higher draws in front. Also `this.getActorZOrder()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorZOrder`](class/set-actor-z-order.md)`(target: Actor \| undefined, zOrder: Int)` | `void` | Sets an actor's draw order in a 2D view: higher draws in front. Also `this.setActorZOrder()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getSceneLayerZOrder`](class/get-scene-layer-z-order.md)`(target: SceneLayer)` | `Int` | Returns a Scene Layer's order among the layers on screen: higher draws on top. |
| [`setSceneLayerZOrder`](class/set-scene-layer-z-order.md)`(target: SceneLayer, zOrder: Int)` | `void` | Moves a Scene Layer above or below the other layers on screen. |
| [`getLayoutSlot`](class/get-layout-slot.md)`(target?: Object)` | `{ horizontalAlignment: String, verticalAlignment: String, padding: Vector4, size: String, fillWeight: Float, fillEmptySpace: Bool, row: Int, column: Int, rowSpan: Int, columnSpan: Int, slotName: String }` | Returns the slot that places a Scene Layer actor or 2D component in its parent. Also `this.getLayoutSlot()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotAlignment`](class/set-slot-alignment.md)`(target: Object \| undefined, horizontalAlignment: String, verticalAlignment: String)` | `void` | Sets where a Scene Layer actor or 2D component sits in the cell its parent gives it. Also `this.setSlotAlignment()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotPadding`](class/set-slot-padding.md)`(target: Object \| undefined, padding: Vector4)` | `void` | Sets the space a Scene Layer actor or 2D component keeps around itself inside its cell. Also `this.setSlotPadding()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotSize`](class/set-slot-size.md)`(target: Object \| undefined, size: String, fillWeight?: Float)` | `void` | Sets whether a Scene Layer actor or 2D component in a stack takes its own size or a share of the space left. Also `this.setSlotSize()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotFillEmptySpace`](class/set-slot-fill-empty-space.md)`(target: Object \| undefined, fillEmptySpace: Bool)` | `void` | Sets whether a Scene Layer actor or 2D component in a Wrap Box takes a share of the space left on its line. Also `this.setSlotFillEmptySpace()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotName`](class/set-slot-name.md)`(target: Object \| undefined, slotName: String)` | `void` | Sets which 2D Named Slot of its parent actor a Scene Layer actor goes into. Also `this.setSlotName()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotCell`](class/set-slot-cell.md)`(target: Object \| undefined, row: Int, column: Int, rowSpan: Int, columnSpan: Int)` | `void` | Sets the grid cell a Scene Layer actor or 2D component takes, and how many rows and columns it covers. Also `this.setSlotCell()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`getLayoutContainer`](class/get-layout-container.md)`(target?: Object)` | `{ padding: Vector4, sizeToContent: Bool, clipping: String }` | Returns the padding a Scene Layer actor or 2D component keeps around its children, whether it sizes itself to them and how it clips them. Also `this.getLayoutContainer()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setContainerPadding`](class/set-container-padding.md)`(target: Object \| undefined, padding: Vector4)` | `void` | Sets the space a Scene Layer actor or 2D component keeps between its edges and its children. Also `this.setContainerPadding()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSizeToContent`](class/set-size-to-content.md)`(target: Object \| undefined, sizeToContent: Bool)` | `void` | Turns Size to Content on or off for a Scene Layer panel, button, texture or material. Also `this.setSizeToContent()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setClipping`](class/set-clipping.md)`(target: Object \| undefined, clipping: String)` | `void` | Sets whether a Scene Layer container draws its children outside its rectangle. Also `this.setClipping()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`getElementVisibility`](class/get-element-visibility.md)`(target?: Object)` | `String` | Returns the Visibility of a Scene Layer actor or 2D component. Also `this.getElementVisibility()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setElementVisibility`](class/set-element-visibility.md)`(target: Object \| undefined, visibility: String)` | `void` | Sets the Visibility of a Scene Layer actor or 2D component: whether it draws, keeps its place in the layout and takes input. Also `this.setElementVisibility()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`getSizeLimits`](class/get-size-limits.md)`(target?: Object)` | `{ minWidth: Float, maxWidth: Float, minHeight: Float, maxHeight: Float }` | Returns the smallest and largest size a Scene Layer actor or 2D component may take. Also `this.getSizeLimits()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSizeLimits`](class/set-size-limits.md)`(target?: Object, minWidth?: Float, maxWidth?: Float, minHeight?: Float, maxHeight?: Float)` | `void` | Sets the smallest and largest size a Scene Layer actor or 2D component may take. Also `this.setSizeLimits()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`getCanvasSlot`](class/get-canvas-slot.md)`(target?: Actor)` | `{ anchorMin: Vector2, anchorMax: Vector2, alignment: Vector2 }` | Returns the anchors and Alignment of a Scene Layer actor that sits directly on its layer. Also `this.getCanvasSlot()` in Code classes of SceneLayerActor and SceneLayerActorSwitcher. |
| [`getCanvasPosition`](class/get-canvas-position.md)`(target?: Actor)` | `{ position: Vector2, size: Vector2 }` | Returns where layout placed a Scene Layer actor for the current screen, after its anchors: the centre and size of its rectangle. Also `this.getCanvasPosition()` in Code classes of SceneLayerActor and SceneLayerActorSwitcher. |
| [`canvasToDrawnLocation`](class/canvas-to-drawn-location.md)`(target: Actor \| undefined, canvasLocation: Vector3)` | `Vector3` | Returns where the current screen draws a place on a Scene Layer's canvas, after an actor's anchors. Also `this.canvasToDrawnLocation()` in Code classes of SceneLayerActor and SceneLayerActorSwitcher. |
| [`drawnToCanvasLocation`](class/drawn-to-canvas-location.md)`(target: Actor \| undefined, drawnLocation: Vector3)` | `Vector3` | Returns the place on a Scene Layer's canvas that the current screen draws at a location, before an actor's anchors. Also `this.drawnToCanvasLocation()` in Code classes of SceneLayerActor and SceneLayerActorSwitcher. |
| [`setCanvasAnchors`](class/set-canvas-anchors.md)`(target: Actor \| undefined, anchorMin: Vector2, anchorMax: Vector2)` | `void` | Sets which points of the layer a Scene Layer actor follows when the screen is a different shape from the canvas. Also `this.setCanvasAnchors()` in Code classes of SceneLayerActor and SceneLayerActorSwitcher. |
| [`setCanvasAlignment`](class/set-canvas-alignment.md)`(target: Actor \| undefined, alignment: Vector2)` | `void` | Sets which point of a Scene Layer actor its Position names, the point that stays put when its content resizes it. Also `this.setCanvasAlignment()` in Code classes of SceneLayerActor and SceneLayerActorSwitcher. |

## String

| Function | Returns | Description |
| --- | --- | --- |
| [`concat`](class/concat.md)`(a: String, b: String)` | `String` | Joins two strings end to end, with A first and B second. |
| [`getStringLength`](class/get-string-length.md)`(value: String)` | `Int` | Returns the number of characters in a string. |
| [`equalString`](class/equal-string.md)`(a: String, b: String)` | `Bool` | Returns true when two strings are exactly the same. |
| [`hasSubstring`](class/has-substring.md)`(value: String, search: String)` | `Bool` | Returns true when a string includes the search text anywhere. |
| [`startsWith`](class/starts-with.md)`(value: String, prefix: String)` | `Bool` | Returns true when a string begins with a given prefix. |
| [`endsWith`](class/ends-with.md)`(value: String, suffix: String)` | `Bool` | Returns true when a string finishes with a given suffix. |
| [`replace`](class/replace.md)`(value: String, search: String, replacement: String)` | `String` | Replaces every occurrence of the search text in a string with new text. |
| [`split`](class/split.md)`(value: String, separator: String)` | `String[]` | Splits a string into an array of pieces at each separator. |
| [`join`](class/join.md)`(array: String[], separator: String)` | `String` | Combines an array of strings into one string with a separator between items. |
| [`substring`](class/substring.md)`(value: String, start: Int, end: Int)` | `String` | Returns part of a string, from a start position up to an end position. |
| [`trim`](class/trim.md)`(value: String)` | `String` | Removes spaces and other whitespace from both ends of a string. |
| [`toLower`](class/to-lower.md)`(value: String)` | `String` | Converts every letter in a string to lower case. |
| [`toUpper`](class/to-upper.md)`(value: String)` | `String` | Converts every letter in a string to upper case. |
| [`parseInt`](class/parse-int.md)`(value: String)` | `{ out: Int, success: Bool }` | Converts text such as 42 into an Int and reports whether it worked. |
| [`parseFloat`](class/parse-float.md)`(value: String)` | `{ out: Float, success: Bool }` | Converts text such as 3.5 into a Float and reports whether it worked. |
| [`findSubstring`](class/find-substring.md)`(searchIn: String, substring: String, searchFromEnd?: Bool)` | `Int` | Returns where a piece of text first appears in a string. |
| [`reverseString`](class/reverse-string.md)`(string: String)` | `String` | Returns a string with its characters in reverse order. |
| [`isStringEmpty`](class/is-string-empty.md)`(string: String)` | `Bool` | Returns true when a string has no characters. |
| [`padLeft`](class/pad-left.md)`(string: String, length?: Int, padCharacter?: String)` | `String` | Adds characters before a string until it reaches a length. |
| [`padRight`](class/pad-right.md)`(string: String, length?: Int, padCharacter?: String)` | `String` | Adds characters after a string until it reaches a length. |
| [`formatFloat`](class/format-float.md)`(value: Float, decimals?: Int)` | `String` | Turns a number into text with a fixed number of decimals. |

## Subsystems

| Function | Returns | Description |
| --- | --- | --- |
| `get(classValue: Class)` | `Object` | The Game or Scene Subsystem of a class, as Get &lt;Subsystem> gives it, or null. In graphs: [Get Subsystem](class/get-subsystem.md). |

## System

| Function | Returns | Description |
| --- | --- | --- |
| [`getPlatform`](class/get-platform.md)`()` | `Platform` | Returns the operating system of the device the game runs on. |
| [`isTouchDevice`](class/is-touch-device.md)`()` | `Bool` | Returns true when the device has a touch screen. |
| [`isInEditor`](class/is-in-editor.md)`()` | `Bool` | Returns true while the game runs inside the editor. |
| [`isDevelopmentBuild`](class/is-development-build.md)`()` | `Bool` | Returns true unless the game is a release export. |
| [`getViewportSize`](class/get-viewport-size.md)`()` | `{ size: Vector2, aspectRatio: Float }` | Returns the size of the game view. |
| [`getLocale`](class/get-locale.md)`()` | `{ locale: String, language: String }` | Returns the player's language and region. |
| [`newGuid`](class/new-guid.md)`()` | `String` | Returns a new random identifier. |
| [`copyToClipboard`](class/copy-to-clipboard.md)`(text?: String)` | `void` | Copies text to the device's clipboard. |
| [`openUrl`](class/open-url.md)`(url?: String)` | `void` | Opens a web address in a new browser tab. Needs a trusted project. |
| [`setGamePaused`](class/set-game-paused.md)`(paused?: Bool)` | `void` | Pauses or resumes the game. |
| [`isGamePaused`](class/is-game-paused.md)`()` | `Bool` | Returns true while the game is paused. |
| [`quitGame`](class/quit-game.md)`()` | `void` | Ends the game. |

## Tags

| Function | Returns | Description |
| --- | --- | --- |
| [`getActorTags`](class/get-actor-tags.md)`(target?: Actor)` | `TagContainer` | Returns the actor's Tags: its Class's Tags, the placed actor's own, or what scripts set since. Also `this.getActorTags()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`actorHasTag`](class/actor-has-tag.md)`(target?: Actor, tag?: Tag, exactMatch?: Bool)` | `Bool` | True when one of the actor's Tags is Tag or, unless Exact Match is on, a child of it. Also `this.actorHasTag()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addActorTag`](class/add-actor-tag.md)`(target?: Actor, tag?: Tag)` | `void` | Gives the actor Tag for the rest of its life, unless removed. Also `this.addActorTag()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`removeActorTag`](class/remove-actor-tag.md)`(target?: Actor, tag?: Tag)` | `void` | Takes Tag off the actor; its child Tags stay. Also `this.removeActorTag()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getAllActorsWithTag`](class/get-all-actors-with-tag.md)`(tag?: Tag, exactMatch?: Bool)` | `Actor[]` | Returns every actor with Tag or, unless Exact Match is on, a child of it, in spawn order. |
| [`makeTag`](class/make-tag.md)`(tag?: Tag)` | `Tag` | Returns a Tag chosen from the project's Tags. |
| [`makeTagContainer`](class/make-tagcontainer.md)`(tags?: TagContainer)` | `TagContainer` | Returns a TagContainer holding the Tags you select. |
| [`makeTagContainerFromArray`](class/make-tagcontainer-from-array.md)`(tags?: Tag[])` | `TagContainer` | Returns a TagContainer built from an array of Tags. |
| [`getTags`](class/get-tags.md)`(container?: TagContainer)` | `Tag[]` | Returns the Tags held in a TagContainer as an array. |
| [`equalTag`](class/equal-tag.md)`(a?: Tag, b?: Tag)` | `Bool` | Returns true when two Tags are the same Tag. |
| [`notEqualTag`](class/not-equal-tag.md)`(a?: Tag, b?: Tag)` | `Bool` | Returns true when two Tags are different Tags. |
| [`matchesTag`](class/matches-tag.md)`(tag?: Tag, query?: Tag, exactMatch?: Bool)` | `Bool` | Returns true when a Tag is the same as, or a child of, a query Tag. |
| [`isValidTag`](class/is-valid-tag.md)`(tag?: Tag)` | `Bool` | Returns true when a Tag exists in the project's Tags. |
| [`toStringTag`](class/to-string-tag.md)`(tag?: Tag)` | `String` | Returns the full dotted path of a Tag as text. |
| [`hasTag`](class/has-tag.md)`(container?: TagContainer, tag?: Tag, exactMatch?: Bool)` | `Bool` | Returns true when a TagContainer holds a Tag, or a child of that Tag. |
| [`hasAnyTags`](class/has-any-tags.md)`(container?: TagContainer, queries?: TagContainer, exactMatch?: Bool)` | `Bool` | Returns true when a TagContainer matches at least one Tag in a second TagContainer. |
| [`hasAllTags`](class/has-all-tags.md)`(container?: TagContainer, queries?: TagContainer, exactMatch?: Bool)` | `Bool` | Returns true when a TagContainer matches every Tag in a second TagContainer. |
| [`getTagCount`](class/get-tag-count.md)`(container?: TagContainer)` | `Int` | Returns how many Tags a TagContainer holds. |
| [`isTagContainerEmpty`](class/is-tagcontainer-empty.md)`(container?: TagContainer)` | `Bool` | Returns true when a TagContainer holds no Tags. |
| [`equalTagContainer`](class/equal-tagcontainer.md)`(a?: TagContainer, b?: TagContainer)` | `Bool` | Returns true when two TagContainers hold exactly the same Tags. |
| [`unionTags`](class/union-tags.md)`(a?: TagContainer, b?: TagContainer)` | `TagContainer` | Returns a TagContainer with every Tag from either of two TagContainers. |
| [`intersectTags`](class/intersect-tags.md)`(a?: TagContainer, b?: TagContainer)` | `TagContainer` | Returns a TagContainer with only the Tags found in both TagContainers. |
| [`differenceTags`](class/difference-tags.md)`(a?: TagContainer, b?: TagContainer)` | `TagContainer` | Returns a TagContainer with the Tags from the first that are not in the second. |

## Time

| Function | Returns | Description |
| --- | --- | --- |
| [`getDeltaSeconds`](class/get-delta-seconds.md)`()` | `Float` | Returns the length of the current frame in seconds, scaled by time dilation. |
| [`getCurrentFrameCount`](class/get-current-frame-count.md)`()` | `Int` | Returns how many logic frames the game has finished since Play started. |
| [`getTimeNow`](class/get-time-now.md)`()` | `Time` | Returns the current time of day in UTC. |
| [`getDateNow`](class/get-date-now.md)`()` | `Date` | Returns today's date in UTC. |
| [`getLocalTimeNow`](class/get-local-time-now.md)`()` | `Time` | Returns the current time of day in the device's time zone. |
| [`getLocalDateNow`](class/get-local-date-now.md)`()` | `Date` | Returns today's date in the device's time zone. |
| [`getTimeDilation`](class/get-time-dilation.md)`()` | `Float` | Returns how fast game time runs. |
| [`setTimeDilation`](class/set-time-dilation.md)`(timeDilation?: Float)` | `void` | Sets how fast game time runs, for slow motion or a freeze. |
| [`getGameTimeInSeconds`](class/get-game-time-in-seconds.md)`()` | `Float` | Returns the game time since Play started, scaled by time dilation. |
| [`getRealTimeInSeconds`](class/get-real-time-in-seconds.md)`()` | `Float` | Returns the time since Play started, ignoring time dilation. |
| [`getTimeInMilliseconds`](class/get-time-in-milliseconds.md)`()` | `Float` | Returns the current Unix time in milliseconds. |
| [`getFramesPerSecond`](class/get-frames-per-second.md)`()` | `Float` | Returns how many frames the game showed per second, over the last second. |
| [`formatTime`](class/format-time.md)`(seconds: Float)` | `String` | Shows a number of seconds as clock text, such as 1:05 or 1:02:03. |
| [`addDaysToDate`](class/add-days-to-date.md)`(date: Date, days?: Int)` | `Date` | Returns the calendar date a number of days after, or before, a date. |
| [`daysBetweenDates`](class/days-between-dates.md)`(from: Date, to: Date)` | `Int` | Returns how many calendar days lie from one date to another. |

## Timeline

| Function | Returns | Description |
| --- | --- | --- |
| [`playTimelineClip`](class/play-timeline-clip.md)`(target: TimelineClip)` | `void` | Plays a Timeline Clip forwards from where it is. |
| [`playTimelineClipFromStart`](class/play-timeline-clip-from-start.md)`(target: TimelineClip)` | `void` | Plays a Timeline Clip forwards from its start. |
| [`reverseTimelineClip`](class/reverse-timeline-clip.md)`(target: TimelineClip)` | `void` | Plays a Timeline Clip backwards from where it is. |
| [`reverseTimelineClipFromEnd`](class/reverse-timeline-clip-from-end.md)`(target: TimelineClip)` | `void` | Plays a Timeline Clip backwards from its end. |
| [`pauseTimelineClip`](class/pause-timeline-clip.md)`(target: TimelineClip)` | `void` | Stops a Timeline Clip where it is. |
| [`stopTimelineClip`](class/stop-timeline-clip.md)`(target: TimelineClip)` | `void` | Stops a Timeline Clip and returns it to its start, or to its end while it plays backwards. |
| [`setTimelineClipPosition`](class/set-timeline-clip-position.md)`(target: TimelineClip, time?: Float, fireEvents?: Bool)` | `void` | Moves a Timeline Clip to a time and applies its values there. |
| [`setTimelineClipPlayRate`](class/set-timeline-clip-play-rate.md)`(target: TimelineClip, playRate?: Float)` | `void` | Sets how fast a Timeline Clip plays. |
| [`setTimelineClipLoopMode`](class/set-timeline-clip-loop-mode.md)`(target: TimelineClip, loopMode?: TimelineLoopMode)` | `void` | Sets whether a Timeline Clip stops at its end, starts over or turns around. |
| [`getTimelineClipPosition`](class/get-timeline-clip-position.md)`(target: TimelineClip)` | `Float` | Returns where a Timeline Clip is, in seconds. |
| [`getTimelineClipLength`](class/get-timeline-clip-length.md)`(target: TimelineClip)` | `Float` | Returns a Timeline Clip's Length, in seconds. |
| [`getTimelineClipPlayRate`](class/get-timeline-clip-play-rate.md)`(target: TimelineClip)` | `Float` | Returns a Timeline Clip's current Play Rate. |
| [`isTimelineClipPlaying`](class/is-timeline-clip-playing.md)`(target: TimelineClip)` | `Bool` | Returns true while a Timeline Clip plays, forwards or in reverse. |
| [`isTimelineClipReversed`](class/is-timeline-clip-reversed.md)`(target: TimelineClip)` | `Bool` | Returns true when a Timeline Clip plays, or last played, in reverse. |
| [`getLoadedTimelineClips`](class/get-loaded-timeline-clips.md)`(target: Timeline)` | `TimelineClip[]` | Returns every loaded clip of a Timeline asset. |
| [`unbindAllTimelineProxies`](class/unbind-all-timeline-proxies.md)`(target: TimelineClip)` | `void` | Clears every proxy of a Timeline Clip asset instance, so none of its tracks apply. |

## Timers

| Function | Returns | Description |
| --- | --- | --- |
| [`delay`](class/delay.md)`(duration: Float)` | `Promise<void>` | Waits for a number of seconds, then continues. Waits: use `await`. |
| [`retriggerableDelay`](class/retriggerable-delay.md)`(duration: Float)` | `Promise<void>` | Waits for a number of seconds after its latest call, then continues once. Waits: use `await`. |
| [`delayOneTick`](class/delay-one-tick.md)`()` | `Promise<void>` | Waits until the next frame, then continues. Waits: use `await`. |
| [`setTimerByEvent`](class/set-timer-by-event.md)`(event: Event, time?: Float, looping?: Bool, initialStartDelay?: Float)` | `TimerHandle` | Runs Event after Time seconds of game time, and again every Time seconds while Looping is on. |
| [`clearTimerByHandle`](class/clear-timer-by-handle.md)`(handle: TimerHandle)` | `void` | Stops the timer; it will not run its event again. |
| [`pauseTimerByHandle`](class/pause-timer-by-handle.md)`(handle: TimerHandle)` | `void` | Holds the timer where it is until Unpause Timer by Handle. |
| [`unpauseTimerByHandle`](class/unpause-timer-by-handle.md)`(handle: TimerHandle)` | `void` | Lets a paused timer count on from where it stopped. |
| [`isTimerActiveByHandle`](class/is-timer-active-by-handle.md)`(handle: TimerHandle)` | `Bool` | True while the timer exists and is not paused. |
| [`isTimerPausedByHandle`](class/is-timer-paused-by-handle.md)`(handle: TimerHandle)` | `Bool` | True while the timer exists and is paused. |
| [`doesTimerExistByHandle`](class/does-timer-exist-by-handle.md)`(handle: TimerHandle)` | `Bool` | True until the timer is cleared, its owner is destroyed or, when not looping, it has run. |
| [`getTimerRemainingTimeByHandle`](class/get-timer-remaining-time-by-handle.md)`(handle: TimerHandle)` | `Float` | Seconds until the timer runs its event, or -1 when there is no timer. |
| [`getTimerElapsedTimeByHandle`](class/get-timer-elapsed-time-by-handle.md)`(handle: TimerHandle)` | `Float` | Seconds since the timer last ran or started, or -1 when there is no timer. |

## Transform

| Function | Returns | Description |
| --- | --- | --- |
| [`getActorLocation`](class/get-actor-location.md)`(target?: Actor)` | `Vector3` | Returns an actor's location as a vector. Also `this.getActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorLocation`](class/set-actor-location.md)`(target: Actor \| undefined, location: Vector3, teleport?: Bool)` | `void` | Moves an actor to a new location. Also `this.setActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorRotation`](class/get-actor-rotation.md)`(target?: Actor)` | `Rotator` | Returns an actor's rotation as a rotator in degrees. Also `this.getActorRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorRotation`](class/set-actor-rotation.md)`(target: Actor \| undefined, rotation: Rotator, teleport?: Bool)` | `void` | Sets an actor's rotation from pitch, yaw and roll angles in degrees. Also `this.setActorRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorScale`](class/get-actor-scale.md)`(target?: Actor)` | `Vector3` | Returns an actor's scale on each axis as a vector. Also `this.getActorScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorScale`](class/set-actor-scale.md)`(target?: Actor, scale?: Vector3)` | `void` | Sets the scale of an actor on each axis. Also `this.setActorScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorTransform`](class/get-actor-transform.md)`(target?: Actor)` | `Transform` | Returns an actor's location, rotation and scale as one transform. Also `this.getActorTransform()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorTransform`](class/set-actor-transform.md)`(target: Actor \| undefined, transform: Transform, teleport?: Bool)` | `void` | Sets an actor's location, rotation and scale from one transform. Also `this.setActorTransform()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorForwardVector`](class/get-actor-forward-vector.md)`(target?: Actor)` | `Vector3` | Returns the direction an actor faces, as a unit vector along its forward axis. Also `this.getActorForwardVector()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorRightVector`](class/get-actor-right-vector.md)`(target?: Actor)` | `Vector3` | Returns the direction to an actor's right, as a unit vector along its right axis. Also `this.getActorRightVector()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorUpVector`](class/get-actor-up-vector.md)`(target?: Actor)` | `Vector3` | Returns the direction above an actor, as a unit vector along its up axis. Also `this.getActorUpVector()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addActorWorldOffset`](class/add-actor-world-offset.md)`(target: Actor \| undefined, offset: Vector3, teleport?: Bool)` | `void` | Moves an actor along the world's axes by adding an offset to its location. Also `this.addActorWorldOffset()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorWorldLocation`](class/get-actor-world-location.md)`(target?: Actor)` | `Vector3` | Returns where an actor is in the world, through every parent it is attached to. Also `this.getActorWorldLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorWorldLocation`](class/set-actor-world-location.md)`(target: Actor \| undefined, location: Vector3, teleport?: Bool)` | `void` | Moves an actor to a location in the world, even when it is attached to a parent. Also `this.setActorWorldLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorWorldRotation`](class/get-actor-world-rotation.md)`(target?: Actor)` | `Rotator` | Returns which way an actor faces in the world, through every parent it is attached to, as a rotator in degrees. Also `this.getActorWorldRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorWorldRotation`](class/set-actor-world-rotation.md)`(target: Actor \| undefined, rotation: Rotator, teleport?: Bool)` | `void` | Turns an actor to face a rotation in the world, even when it is attached to a parent. Also `this.setActorWorldRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getActorWorldScale`](class/get-actor-world-scale.md)`(target?: Actor)` | `Vector3` | Returns an actor's size in the world on each axis, through every parent it is attached to. Also `this.getActorWorldScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`setActorWorldScale`](class/set-actor-world-scale.md)`(target?: Actor, scale?: Vector3)` | `void` | Sets an actor's size in the world on each axis, even when it is attached to a parent. Also `this.setActorWorldScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`getComponentRelativeLocation`](class/get-component-relative-location.md)`(target: ActorComponent)` | `Vector3` | Returns the component's location relative to the component it is attached to, or to its actor. Also `this.getComponentRelativeLocation()` in Code classes of ActorComponent. |
| [`setComponentRelativeLocation`](class/set-component-relative-location.md)`(target: ActorComponent, newLocation?: Vector3)` | `void` | Sets the component's location relative to the component it is attached to, or to its actor. Also `this.setComponentRelativeLocation()` in Code classes of ActorComponent. |
| [`getComponentRelativeRotation`](class/get-component-relative-rotation.md)`(target: ActorComponent)` | `Rotator` | Returns the component's rotation relative to the component it is attached to, or to its actor. Also `this.getComponentRelativeRotation()` in Code classes of ActorComponent. |
| [`setComponentRelativeRotation`](class/set-component-relative-rotation.md)`(target: ActorComponent, newRotation?: Rotator)` | `void` | Sets the component's rotation relative to the component it is attached to, or to its actor. Also `this.setComponentRelativeRotation()` in Code classes of ActorComponent. |
| [`getComponentRelativeScale`](class/get-component-relative-scale.md)`(target: ActorComponent)` | `Vector3` | Returns the component's scale relative to the component it is attached to, or to its actor. Also `this.getComponentRelativeScale()` in Code classes of ActorComponent. |
| [`setComponentRelativeScale`](class/set-component-relative-scale.md)`(target: ActorComponent, newScale?: Vector3)` | `void` | Sets the component's scale relative to the component it is attached to, or to its actor. Also `this.setComponentRelativeScale()` in Code classes of ActorComponent. |
| [`getComponentRelativeTransform`](class/get-component-relative-transform.md)`(target: ActorComponent)` | `Transform` | Returns the component's transform relative to the component it is attached to, or to its actor. Also `this.getComponentRelativeTransform()` in Code classes of ActorComponent. |
| [`setComponentRelativeTransform`](class/set-component-relative-transform.md)`(target: ActorComponent, newTransform: Transform)` | `void` | Sets the component's transform relative to the component it is attached to, or to its actor. Also `this.setComponentRelativeTransform()` in Code classes of ActorComponent. |
| [`getComponentWorldLocation`](class/get-component-world-location.md)`(target: ActorComponent)` | `Vector3` | Returns the component's location in the world. Also `this.getComponentWorldLocation()` in Code classes of ActorComponent. |
| [`setComponentWorldLocation`](class/set-component-world-location.md)`(target: ActorComponent, newLocation?: Vector3)` | `void` | Sets the component's location in the world; it stays attached and keeps that place until its parent moves. Also `this.setComponentWorldLocation()` in Code classes of ActorComponent. |
| [`getComponentWorldRotation`](class/get-component-world-rotation.md)`(target: ActorComponent)` | `Rotator` | Returns the component's rotation in the world. Also `this.getComponentWorldRotation()` in Code classes of ActorComponent. |
| [`setComponentWorldRotation`](class/set-component-world-rotation.md)`(target: ActorComponent, newRotation?: Rotator)` | `void` | Sets the component's rotation in the world; it stays attached and keeps that place until its parent moves. Also `this.setComponentWorldRotation()` in Code classes of ActorComponent. |
| [`getComponentWorldScale`](class/get-component-world-scale.md)`(target: ActorComponent)` | `Vector3` | Returns the component's scale in the world. Also `this.getComponentWorldScale()` in Code classes of ActorComponent. |
| [`setComponentWorldScale`](class/set-component-world-scale.md)`(target: ActorComponent, newScale?: Vector3)` | `void` | Sets the component's scale in the world; it stays attached and keeps that place until its parent moves. Also `this.setComponentWorldScale()` in Code classes of ActorComponent. |
| [`getComponentWorldTransform`](class/get-component-world-transform.md)`(target: ActorComponent)` | `Transform` | Returns the component's transform in the world. Also `this.getComponentWorldTransform()` in Code classes of ActorComponent. |
| [`setComponentWorldTransform`](class/set-component-world-transform.md)`(target: ActorComponent, newTransform: Transform)` | `void` | Sets the component's transform in the world; it stays attached and keeps that place until its parent moves. Also `this.setComponentWorldTransform()` in Code classes of ActorComponent. |
| [`getComponentForwardVector`](class/get-component-forward-vector.md)`(target: ActorComponent)` | `Vector3` | Returns the component's forward direction in the world, of length 1. Also `this.getComponentForwardVector()` in Code classes of ActorComponent. |
| [`getComponentRightVector`](class/get-component-right-vector.md)`(target: ActorComponent)` | `Vector3` | Returns the component's right direction in the world, of length 1. Also `this.getComponentRightVector()` in Code classes of ActorComponent. |
| [`getComponentUpVector`](class/get-component-up-vector.md)`(target: ActorComponent)` | `Vector3` | Returns the component's up direction in the world, of length 1. Also `this.getComponentUpVector()` in Code classes of ActorComponent. |
| [`addActorLocalOffset`](class/add-actor-local-offset.md)`(target?: Actor, deltaLocation?: Vector3, teleport?: Bool)` | `void` | Moves the actor along its own axes, as its rotation turns them; its scale does not stretch the move. Also `this.addActorLocalOffset()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addActorLocalRotation`](class/add-actor-local-rotation.md)`(target?: Actor, deltaRotation?: Rotator, teleport?: Bool)` | `void` | Turns the actor about its own axes. Also `this.addActorLocalRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`addActorWorldRotation`](class/add-actor-world-rotation.md)`(target?: Actor, deltaRotation?: Rotator, teleport?: Bool)` | `void` | Turns the actor about the world's axes. Also `this.addActorWorldRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`teleport`](class/teleport.md)`(target?: Actor, destLocation?: Vector3, destRotation?: Rotator, resetVelocity?: Bool)` | `void` | Moves and turns the actor at once, without sweeping through what lies between. Also `this.teleport()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`makeTransform`](class/make-transform.md)`(location: Vector3, rotation: Rotator, scale?: Vector3)` | `Transform` | Builds a transform from a location, a rotation and an optional scale. |
| [`breakTransform`](class/break-transform.md)`(value: Transform)` | `{ location: Vector3, rotation: Rotator, scale: Vector3 }` | Splits a transform into its location, rotation and scale. |

## Tween

| Function | Returns | Description |
| --- | --- | --- |
| [`tweenActorLocation`](class/tween-actor-location.md)`(target?: Actor, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Moves an actor from position A to position B over Duration seconds. Waits: use `await`. Also `this.tweenActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`tweenActorRotation`](class/tween-actor-rotation.md)`(target?: Actor, a?: Rotator, b?: Rotator, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Rotates an actor from rotation A to rotation B over Duration seconds. Waits: use `await`. Also `this.tweenActorRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`tweenActorScale`](class/tween-actor-scale.md)`(target?: Actor, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Scales an actor from scale A to scale B over Duration seconds. Waits: use `await`. Also `this.tweenActorScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`tweenActorTransform`](class/tween-actor-transform.md)`(target?: Actor, a?: Transform, b?: Transform, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Moves, rotates and scales an actor from Transform A to Transform B together. Waits: use `await`. Also `this.tweenActorTransform()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors). |
| [`tweenComponentLocation`](class/tween-component-location.md)`(target: ActorComponent, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Moves a component from position A to position B over Duration seconds. Waits: use `await`. Also `this.tweenComponentLocation()` in Code classes of ActorComponent. |
| [`tweenComponentRotation`](class/tween-component-rotation.md)`(target: ActorComponent, a?: Rotator, b?: Rotator, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Rotates a component from rotation A to rotation B over Duration seconds. Waits: use `await`. Also `this.tweenComponentRotation()` in Code classes of ActorComponent. |
| [`tweenComponentScale`](class/tween-component-scale.md)`(target: ActorComponent, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Scales a component from scale A to scale B over Duration seconds. Waits: use `await`. Also `this.tweenComponentScale()` in Code classes of ActorComponent. |
| [`tweenComponentTransform`](class/tween-component-transform.md)`(target: ActorComponent, a?: Transform, b?: Transform, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Moves, rotates and scales a component from Transform A to Transform B together. Waits: use `await`. Also `this.tweenComponentTransform()` in Code classes of ActorComponent. |
| [`tween2dOpacity`](class/tween-2d-opacity.md)`(target: ActorComponent, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Fades the opacity of a 2D component from A to B over Duration seconds. Everything the component holds fades with it. Waits: use `await`. Also `this.tween2dOpacity()` in Code classes of ActorComponent. |
| [`tween2dTint`](class/tween-2d-tint.md)`(target: ActorComponent, a?: Color, b?: Color, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Blends the tint color of a 2D component from A to B over Duration seconds. Waits: use `await`. Also `this.tween2dTint()` in Code classes of ActorComponent. |
| [`tweenScrollOffset`](class/tween-scroll-offset.md)`(target: 2DScrollBoxComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Scrolls a 2D Scroll Box, 2D Virtualized List or 2D Virtualized Grid from offset A to offset B over Duration seconds. Waits: use `await`. |
| [`tweenLayoutSize`](class/tween-layout-size.md)`(target: ActorComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Resizes a 2D layout component from size A to size B over Duration seconds. Waits: use `await`. Also `this.tweenLayoutSize()` in Code classes of ActorComponent. |
| [`tweenTextFontSize`](class/tween-text-font-size.md)`(target: ActorComponent, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Changes the font size of a 2D text component from A to B over Duration seconds. Waits: use `await`. Also `this.tweenTextFontSize()` in Code classes of ActorComponent. |
| [`tweenTextColor`](class/tween-text-color.md)`(target: ActorComponent, a?: Color, b?: Color, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Blends the text color of a 2D text component from A to B over Duration seconds. Waits: use `await`. Also `this.tweenTextColor()` in Code classes of ActorComponent. |
| [`tweenTextOutline`](class/tween-text-outline.md)`(target: ActorComponent, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Changes the outline width of a 2D text component from A to B over Duration seconds. Waits: use `await`. Also `this.tweenTextOutline()` in Code classes of ActorComponent. |
| [`tweenTextOutlineColor`](class/tween-text-outline-color.md)`(target: ActorComponent, a?: Color, b?: Color, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Blends the outline color of a 2D text component from A to B over Duration seconds. Waits: use `await`. Also `this.tweenTextOutlineColor()` in Code classes of ActorComponent. |
| [`tweenTextWrapSize`](class/tween-text-wrap-size.md)`(target: ActorComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Changes the wrap width and height of a 2D text component from A to B over Duration seconds. Waits: use `await`. Also `this.tweenTextWrapSize()` in Code classes of ActorComponent. |
| [`tweenRenderTransformTranslation`](class/tween-render-transform-translation.md)`(target?: Object, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Moves the drawing of a Scene Layer actor or component from render translation A to B over Duration seconds. Waits: use `await`. Also `this.tweenRenderTransformTranslation()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenRenderTransformRotation`](class/tween-render-transform-rotation.md)`(target?: Object, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Turns the drawing of a Scene Layer actor or component from render rotation A to B over Duration seconds. Waits: use `await`. Also `this.tweenRenderTransformRotation()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenRenderTransformScale`](class/tween-render-transform-scale.md)`(target?: Object, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Scales the drawing of a Scene Layer actor or component from render scale A to B over Duration seconds. Waits: use `await`. Also `this.tweenRenderTransformScale()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenRenderTransformShear`](class/tween-render-transform-shear.md)`(target?: Object, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Slants the drawing of a Scene Layer actor or component from render shear A to B over Duration seconds. Waits: use `await`. Also `this.tweenRenderTransformShear()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenLayerCameraLocation`](class/tween-layer-camera-location.md)`(target: LayerCamera, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Pans a Layer Camera from location A to location B over Duration seconds. Waits: use `await`. |
| [`tweenLayerCameraRotation`](class/tween-layer-camera-rotation.md)`(target: LayerCamera, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Turns a Layer Camera from angle A to angle B over Duration seconds. Waits: use `await`. |
| [`tweenLayerCameraZoom`](class/tween-layer-camera-zoom.md)`(target: LayerCamera, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Zooms a Layer Camera from A to B over Duration seconds. Waits: use `await`. |

## Vector

| Function | Returns | Description |
| --- | --- | --- |
| [`equalVector2`](class/equal-vector2.md)`(a: Vector2, b: Vector2)` | `Bool` | Returns true when two Vector2 values are exactly the same. |
| [`notEqualVector2`](class/not-equal-vector2.md)`(a: Vector2, b: Vector2)` | `Bool` | Returns true when two Vector2 values are not exactly the same. |
| [`equalVector3`](class/equal-vector3.md)`(a: Vector3, b: Vector3)` | `Bool` | Returns true when two Vector3 values are exactly the same. |
| [`notEqualVector3`](class/not-equal-vector3.md)`(a: Vector3, b: Vector3)` | `Bool` | Returns true when two Vector3 values are not exactly the same. |
| [`equalVector4`](class/equal-vector4.md)`(a: Vector4, b: Vector4)` | `Bool` | Returns true when two Vector4 values are exactly the same. |
| [`notEqualVector4`](class/not-equal-vector4.md)`(a: Vector4, b: Vector4)` | `Bool` | Returns true when two Vector4 values are not exactly the same. |
| [`vector2ToVector3`](class/vector2-to-vector3.md)`(value: Vector2, z: Float)` | `Vector3` | Turns a Vector2 into a Vector3 with the same X and Y and the Z you give it. |
| [`vector3ToVector2`](class/vector3-to-vector2.md)`(value: Vector3)` | `Vector2` | Turns a Vector3 into a Vector2 with the same X and Y, dropping Z. |
| [`dotVector3`](class/dot-vector3.md)`(a: Vector3, b: Vector3)` | `Float` | Returns the dot product of two vectors. |
| [`crossVector3`](class/cross-vector3.md)`(a: Vector3, b: Vector3)` | `Vector3` | Returns a vector perpendicular to both input vectors. |
| [`lengthVector3`](class/length-vector3.md)`(v: Vector3)` | `Float` | Returns the length of a vector. |
| [`lengthSquaredVector3`](class/length-squared-vector3.md)`(v: Vector3)` | `Float` | Returns the length of a vector multiplied by itself. |
| [`normalizeVector3`](class/normalize-vector3.md)`(v: Vector3)` | `Vector3` | Returns the vector scaled to a length of 1, keeping its direction. |
| [`distanceVector3`](class/distance-vector3.md)`(a: Vector3, b: Vector3)` | `Float` | Returns the distance between two points. |
| [`lerpVector3`](class/lerp-vector3.md)`(a: Vector3, b: Vector3, alpha: Float)` | `Vector3` | Blends between two vectors using a factor from 0 to 1. |
| [`dotVector2`](class/dot-vector2.md)`(a: Vector2, b: Vector2)` | `Float` | Returns the dot product of two vectors. |
| [`lengthVector2`](class/length-vector2.md)`(v: Vector2)` | `Float` | Returns the length of a vector. |
| [`lengthSquaredVector2`](class/length-squared-vector2.md)`(v: Vector2)` | `Float` | Returns the length of a vector multiplied by itself. |
| [`normalizeVector2`](class/normalize-vector2.md)`(v: Vector2)` | `Vector2` | Returns the vector scaled to a length of 1, keeping its direction. |
| [`distanceVector2`](class/distance-vector2.md)`(a: Vector2, b: Vector2)` | `Float` | Returns the distance between two points. |
| [`lerpVector2`](class/lerp-vector2.md)`(a: Vector2, b: Vector2, alpha: Float)` | `Vector2` | Blends between two vectors using a factor from 0 to 1. |
| [`dotVector4`](class/dot-vector4.md)`(a: Vector4, b: Vector4)` | `Float` | Returns the dot product of two vectors. |
| [`lengthVector4`](class/length-vector4.md)`(v: Vector4)` | `Float` | Returns the length of a vector. |
| [`lengthSquaredVector4`](class/length-squared-vector4.md)`(v: Vector4)` | `Float` | Returns the length of a vector multiplied by itself. |
| [`normalizeVector4`](class/normalize-vector4.md)`(v: Vector4)` | `Vector4` | Returns the vector scaled to a length of 1, keeping its direction. |
| [`distanceVector4`](class/distance-vector4.md)`(a: Vector4, b: Vector4)` | `Float` | Returns the distance between two Vector4 values. |
| [`lerpVector4`](class/lerp-vector4.md)`(a: Vector4, b: Vector4, alpha: Float)` | `Vector4` | Blends between two vectors using a factor from 0 to 1. |
| [`interpToVector3`](class/interp-to-vector3.md)`(current: Vector3, target: Vector3, deltaTime: Float, interpSpeed?: Float)` | `Vector3` | Moves a vector smoothly toward a target, slowing as it arrives. |
| [`interpToConstantVector3`](class/interp-to-constant-vector3.md)`(current: Vector3, target: Vector3, deltaTime: Float, interpSpeed?: Float)` | `Vector3` | Moves a vector straight toward a target at a steady speed. |
| [`getUnitDirection`](class/get-unit-direction.md)`(from: Vector3, to: Vector3)` | `Vector3` | Returns the one-unit direction from one point to another. |
| [`angleBetweenVector3`](class/angle-between-vector3.md)`(a: Vector3, b: Vector3)` | `Float` | Returns the angle between two vectors in degrees. |
| [`projectVector3OntoVector3`](class/project-vector3-onto-vector3.md)`(vector: Vector3, target: Vector3)` | `Vector3` | Returns the part of a vector that points along another. |
| [`projectVector3OntoPlane`](class/project-vector3-onto-plane.md)`(vector: Vector3, planeNormal: Vector3)` | `Vector3` | Flattens a vector onto a plane. |
| [`mirrorVector3ByNormal`](class/mirror-vector3-by-normal.md)`(vector: Vector3, normal: Vector3)` | `Vector3` | Bounces a vector off a surface. |
| [`clampVector3Size`](class/clamp-vector3-size.md)`(vector: Vector3, min?: Float, max?: Float)` | `Vector3` | Keeps a vector's length between a minimum and a maximum. |
| [`nearlyEqualVector3`](class/nearly-equal-vector3.md)`(a: Vector3, b: Vector3, tolerance?: Float)` | `Bool` | Returns true when two vectors are almost the same. |
| [`nearlyEqualVector2`](class/nearly-equal-vector2.md)`(a: Vector2, b: Vector2, tolerance?: Float)` | `Bool` | Returns true when two vectors are almost the same. |
| [`interpToVector2`](class/interp-to-vector2.md)`(current: Vector2, target: Vector2, deltaTime: Float, interpSpeed?: Float)` | `Vector2` | Moves a vector smoothly toward a target, slowing as it arrives. |
| [`nearlyEqualVector4`](class/nearly-equal-vector4.md)`(a: Vector4, b: Vector4, tolerance?: Float)` | `Bool` | Returns true when two vectors are almost the same. |
| [`interpToVector4`](class/interp-to-vector4.md)`(current: Vector4, target: Vector4, deltaTime: Float, interpSpeed?: Float)` | `Vector4` | Moves a vector smoothly toward a target, slowing as it arrives. |
