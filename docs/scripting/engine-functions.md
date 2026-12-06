# Engine Functions

Every engine function a [Code](code.md) class can call, by namespace: `Engine.<Namespace>.<function>`. Each one does what its node does in a graph; [Calling engine functions](code.md#calling-engine-functions) explains the names, the parameters and what each returns. A parameter marked `?` can be left out, and then has the value its pin has when nothing is connected to it.

The functions of **Math**, **Vector**, **Rotator** and **Quaternion** are also members of `Math` in Code, except where JavaScript's `Math` already has a member of that name.

This page lists the engine's built-in nodes. It is generated from them, so it always matches the engine.

## Actor

| Function | Returns | Description |
| --- | --- | --- |
| [`getSelf`](class/get-self.md)`()` | `Actor` | Returns a reference to the actor that is running this graph. |
| [`destroyActor`](class/destroy-actor.md)`(target?: Actor)` | `void` | Removes an actor, and all of its components, from the game. Also `this.destroyActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorName`](class/get-actor-name.md)`(target?: Actor)` | `String` | Returns the name of an actor as text. Also `this.getActorName()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`isValid`](class/is-valid.md)`(object: Object)` | `Bool` | True for an object that exists and is not destroyed. |
| [`spawnActor`](class/spawn-actor.md)`(classId: Class<Actor>, transform?: Transform)` | `Promise<Actor>` | Creates and starts an actor of Class; at once when the Class is already loaded. Waits: use `await`. |
| [`spawnActorDeferred`](class/spawn-actor-deferred.md)`(classId: Class<Actor>, transform?: Transform)` | `Promise<Actor>` | Creates the actor without starting it. Finish with Finish Deferred Spawn Actor. Waits: use `await`. |
| [`finishDeferredSpawnActor`](class/finish-deferred-spawn-actor.md)`(actor: Actor)` | `Actor` | Starts a deferred actor and runs its Begin Play. Also `this.finishDeferredSpawnActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getAllActorsOfClass`](class/get-all-actors-of-class.md)`(classValue: Class<Actor>)` | `Actor[]` | Every actor of Class or a subclass. |
| [`getActorOfClass`](class/get-actor-of-class.md)`(classValue: Class<Actor>)` | `Actor` | The first actor of Class or a subclass. |
| [`attachActor`](class/attach-actor.md)`(target?: Actor, parent: Actor)` | `void` | Makes the actor a child that follows Parent. Also `this.attachActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`attachToBone`](class/attach-to-bone.md)`(actor?: Actor, target: Actor, boneName: String)` | `void` | Makes the actor follow a bone of Target's model. Also `this.attachToBone()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`detachActor`](class/detach-actor.md)`(target?: Actor)` | `void` | Removes the actor's parent. Also `this.detachActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getParent`](class/get-parent.md)`(target?: Actor)` | `Actor` | Returns the actor that another actor is attached to. Also `this.getParent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setOwner`](class/set-owner.md)`(target?: Actor, owner: Actor)` | `void` | Records an actor as the owner of another actor, without attaching or moving it. Also `this.setOwner()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getOwner`](class/get-owner.md)`(target?: Actor)` | `Actor` | Returns the actor that owns another actor. Also `this.getOwner()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorHiddenInGame`](class/set-actor-hidden-in-game.md)`(target?: Actor, newHidden?: Bool)` | `void` | Hides or shows the actor and all its components. Actors attached to it keep their own visibility; collision is unchanged. Also `this.setActorHiddenInGame()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`isActorHiddenInGame`](class/is-actor-hidden-in-game.md)`(target?: Actor)` | `Bool` | True while the actor is hidden. Also `this.isActorHiddenInGame()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getDistanceTo`](class/get-distance-to.md)`(target?: Actor, otherActor: Actor)` | `Float` | Returns the distance between the two actors' world locations, or 0 when either is missing. Also `this.getDistanceTo()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |

## Animation

| Function | Returns | Description |
| --- | --- | --- |
| [`getAnimGraphVariable`](class/get-anim-graph-variable.md)`(target: AnimationGraphComponent, name: String)` | `any` | Returns the value of a variable on an Animation Graph component. |
| [`setAnimGraphVariable`](class/set-anim-graph-variable.md)`(target: AnimationGraphComponent, name: String, value: any)` | `void` | Sets a variable on an Animation Graph component. |
| [`getCurrentState`](class/get-current-state.md)`(target: AnimationGraphComponent)` | `{ name: String, id: String }` | Returns the name and ID of the state an Animation Graph is in. |
| [`jumpToState`](class/jump-to-state.md)`(target: AnimationGraphComponent, state: String)` | `void` | Switches an Animation Graph to a named state, skipping its transitions. |
| [`stopSlotAnimation`](class/stop-slot-animation.md)`(target: AnimationGraphComponent, slotName?: String, blendOutTime?: Float)` | `void` | Blends a slot's Animation out over Blend Out Time; its Play Slot Animation runs On Blend Out but not On Completed. |
| [`isSlotActive`](class/is-slot-active.md)`(target: AnimationGraphComponent, slotName?: String)` | `Bool` | Whether a slot is playing an Animation, blending out included. |
| [`getAnimationTickMode`](class/get-animation-tick-mode.md)`(target: AnimationGraphComponent)` | `AnimationTickMode` | Returns when an Animation Graph runs: Always, When Visible or Never. |
| [`setAnimationTickMode`](class/set-animation-tick-mode.md)`(target: AnimationGraphComponent, tickMode?: AnimationTickMode)` | `void` | Changes when an Animation Graph runs, for example to stop animating characters nobody can see. |

## Array

| Function | Returns | Description |
| --- | --- | --- |
| [`sortArray`](class/sort-array.md)`(array: any[], descending?: Bool)` | `any[]` | A copy of Array in ascending order, or descending with Descending. Numbers sort by value, text alphabetically by character code. |
| [`addUniqueArrayItem`](class/add-unique-array-item.md)`(array: any[], item: any)` | `{ out: any[], index: Int }` | Array with Item appended unless it already holds an equal item. Index is where Item is in the result. |
| [`swapArrayItems`](class/swap-array-items.md)`(array: any[], firstIndex: Int, secondIndex?: Int)` | `{ out: any[], success: Bool }` | Array with the items at First Index and Second Index changed places. Unchanged, with Success off, when either index is outside the array. |
| [`resizeArray`](class/resize-array.md)`(array: any[], size: Int)` | `any[]` | Array cut or extended to Size items. New items take the item type's default value. |
| [`maxOfFloatArray`](class/max-of-float-array.md)`(array: Float[])` | `{ index: Int, value: Float }` | The largest item in Array and its Index; the first one when several tie. Index -1 and Value 0 when Array is empty. |
| [`minOfFloatArray`](class/min-of-float-array.md)`(array: Float[])` | `{ index: Int, value: Float }` | The smallest item in Array and its Index; the first one when several tie. Index -1 and Value 0 when Array is empty. |
| [`maxOfIntArray`](class/max-of-int-array.md)`(array: Int[])` | `{ index: Int, value: Int }` | The largest item in Array and its Index; the first one when several tie. Index -1 and Value 0 when Array is empty. |
| [`minOfIntArray`](class/min-of-int-array.md)`(array: Int[])` | `{ index: Int, value: Int }` | The smallest item in Array and its Index; the first one when several tie. Index -1 and Value 0 when Array is empty. |
| [`getArrayItem`](class/get-array-item.md)`(array: any[], index: Int)` | `{ out: any, success: Bool }` | Returns the item at an index, and whether that index exists. |
| [`getArrayLength`](class/get-array-length.md)`(array: any[])` | `Int` | Returns how many items an array holds. |
| [`isArrayEmpty`](class/is-array-empty.md)`(array: any[])` | `Bool` | Returns true when an array has no items. |
| [`getLastArrayIndex`](class/get-last-array-index.md)`(array: any[])` | `Int` | Length minus 1. -1 when empty. |
| [`isValidArrayIndex`](class/is-valid-array-index.md)`(array: any[], index: Int)` | `Bool` | Returns true when an index points at an item in an array. |
| [`hasArrayItem`](class/has-array-item.md)`(array: any[], item: any)` | `Bool` | Returns true when an array holds an item equal to the given item. |
| [`findArrayItem`](class/find-array-item.md)`(array: any[], item: any)` | `Int` | Index of the first equal item, or -1. |
| [`appendArrayItem`](class/append-array-item.md)`(array: any[], item: any)` | `any[]` | Returns a copy of an array with one item added to the end. |
| [`appendArray`](class/append-array.md)`(array: any[], other: any[])` | `any[]` | Returns a copy of an array with the items of a second array added to the end. |
| [`setArrayItem`](class/set-array-item.md)`(array: any[], index: Int, item: any)` | `{ out: any[], success: Bool }` | A copy with the item at Index replaced. |
| [`insertArrayItem`](class/insert-array-item.md)`(array: any[], index: Int, item: any)` | `{ out: any[], success: Bool }` | A copy with Item at Index. Index may be the length. |
| [`removeArrayItemAt`](class/remove-array-item-at.md)`(array: any[], index: Int)` | `{ out: any[], success: Bool }` | Returns a copy of an array with the item at an index removed. |
| [`removeArrayItem`](class/remove-array-item.md)`(array: any[], item: any)` | `{ out: any[], success: Bool }` | A copy without the first equal item. |
| [`clearArray`](class/clear-array.md)`(array: any[])` | `any[]` | Returns an empty array, leaving the input array unchanged. |
| [`reverseArray`](class/reverse-array.md)`(array: any[])` | `any[]` | Returns a copy of an array with its items in reverse order. |
| [`sliceArray`](class/slice-array.md)`(array: any[], start: Int, end: Int)` | `any[]` | Items from Start up to, not including, End. |
| [`getFirstArrayItem`](class/get-first-array-item.md)`(array: any[])` | `any` | Returns the first item of an array. |
| [`getLastArrayItem`](class/get-last-array-item.md)`(array: any[])` | `any` | Returns the last item of an array. |

## AssetRegistry

| Function | Returns | Description |
| --- | --- | --- |
| [`getAssetData`](class/get-asset-data.md)`(asset: Asset<Asset>)` | `{ assetData: AssetData, found: Bool }` | Looks up an asset in the packaged asset catalog. Found is false, and Asset Data empty, when the catalog does not hold it. |
| [`getAssetByPath`](class/get-asset-by-path.md)`(path: String)` | `{ assetData: AssetData, found: Bool }` | Looks up an asset by its full storage path, such as assets/Weapons/Rifle.class.hasset. Found is false when no packaged asset has that path. |
| [`getAssetsByPath`](class/get-assets-by-path.md)`(folder?: String, recursive?: Bool)` | `AssetData[]` | Lists the assets in a folder, sorted by path. Recursive includes subfolders. An empty folder with Recursive lists everything. |
| [`getAssetsByType`](class/get-assets-by-type.md)`(type: AssetType, folder?: String, recursive?: Bool)` | `AssetData[]` | Lists the assets of one type, sorted by path. Folder limits the search; empty searches every folder. |
| [`getAssetsByClass`](class/get-assets-by-class.md)`(classValue: Class<Object>, includeSubclasses?: Bool, folder?: String, recursive?: Bool)` | `{ assets: AssetData[], classes: Class<Object>[] }` | Lists the Class assets of a Class, and with Include Subclasses the Classes that inherit from it, without loading them. Classes holds their Class values, typed as the selected Class so a Class that inherits from Actor can feed Spawn Actor. |
| [`findAssets`](class/find-assets.md)`(filter: AssetFilter)` | `AssetData[]` | Lists the assets matching every part of the filter: folders, types, Classes, and a name fragment (not case sensitive). An empty part does not constrain the search. |
| [`getSubFolders`](class/get-sub-folders.md)`(folder?: String, recursive?: Bool)` | `String[]` | Lists the full paths of the folders below a folder. Exported games know only the folders of packaged assets. |
| [`folderHasAssets`](class/folder-has-assets.md)`(folder?: String, recursive?: Bool)` | `Bool` | True when the folder holds at least one packaged asset. |
| [`getAssetDependencies`](class/get-asset-dependencies.md)`(asset: Asset<Asset>, hardOnly?: Bool)` | `Asset<Asset>[]` | Lists the catalog assets this asset references, sorted by path. Hard Only keeps the references that load with it. |
| [`getAssetReferencers`](class/get-asset-referencers.md)`(asset: Asset<Asset>, hardOnly?: Bool)` | `Asset<Asset>[]` | Lists the catalog assets that reference this asset, sorted by path. Hard Only keeps the references that load with their owner. |

## Assets

| Function | Returns | Description |
| --- | --- | --- |
| [`loadAssetAsync`](class/load-asset-async.md)`(asset: Asset<Asset>, priority?: AssetLoadPriority, sessionWide?: Bool)` | `Promise<{ asset: Asset<Asset>, handle: String, error: String }>` | Loads the Asset and its required dependencies while gameplay continues, then runs Completed; runs Failed with an Error if it cannot load. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. Soft (Load On Demand) references need this; Hard (Load With Owner) references already load with their owner. Waits: use `await`. |
| [`loadAssetsAsync`](class/load-assets-async.md)`(assets: Asset<Asset>[], priority?: AssetLoadPriority, sessionWide?: Bool)` | `Promise<{ assets: Asset<Asset>[], handle: String, error: String }>` | Loads every Asset and its required dependencies as one request while gameplay continues, then runs Completed; runs Failed with an Error if any cannot load, and none stay loaded. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. Soft (Load On Demand) references need this; Hard (Load With Owner) references already load with their owner. Waits: use `await`. |
| [`loadClassAsync`](class/load-class-async.md)`(classValue: Class<Object>, priority?: AssetLoadPriority, sessionWide?: Bool)` | `Promise<{ handle: String, error: String }>` | Loads the Class (its scripts and required resources) while gameplay continues, then runs Completed; runs Failed with an Error if it cannot load. Spawn Actor can then create it in the same frame, without holding the game. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. Waits: use `await`. |
| [`loadAssetBlocking`](class/load-asset-blocking.md)`(asset: Asset<Asset>, sessionWide?: Bool)` | `Promise<{ asset: Asset<Asset>, handle: String, error: String }>` | Loads the Asset at High priority and pauses game simulation (ticks, physics, timers, tweens) until it settles; loading and rendering preparation continue. Runs Completed or Failed with an Error. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. Waits: use `await`. |
| [`loadAssetsBlocking`](class/load-assets-blocking.md)`(assets: Asset<Asset>[], sessionWide?: Bool)` | `Promise<{ assets: Asset<Asset>[], handle: String, error: String }>` | Loads every Asset at High priority as one request and pauses game simulation until it settles; loading and rendering preparation continue. Runs Completed or Failed with an Error. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. Waits: use `await`. |
| [`loadClassBlocking`](class/load-class-blocking.md)`(classValue: Class<Object>, sessionWide?: Bool)` | `Promise<{ handle: String, error: String }>` | Loads the Class at High priority and pauses game simulation until it settles; loading and rendering preparation continue. Runs Completed or Failed with an Error. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. Waits: use `await`. |
| [`requestLoadAsync`](class/request-load-async.md)`(assets: Asset<Asset>[], priority?: AssetLoadPriority, sessionWide?: Bool)` | `String` | Starts loading the Assets and returns a Handle at once, without waiting. Follow it with Wait For Load Handle, Get Load Handle State or Get Load Handle Progress. The load handle belongs to the calling object (the current Scene without one, or the session with Session Wide) and keeps the load owned until it is released, that owner is destroyed or Play stops. |
| [`waitForLoadHandle`](class/wait-for-load-handle.md)`(handle: String)` | `Promise<String>` | Waits until the Handle is Loaded, then runs Completed (immediately when it already is). Runs Failed with the stored Error when the load failed, or when the Handle was released or never existed. Gameplay continues while it waits. Waits: use `await`. |
| [`getLoadHandleState`](class/get-load-handle-state.md)`(handle: String)` | `AssetLoadHandleState` | Returns Loading, Loaded, Failed or Released. A Failed Handle stays queryable until it is released; a released or unknown Handle reads Released. |
| [`getLoadHandleProgress`](class/get-load-handle-progress.md)`(handle: String)` | `Float` | Returns the load progress from 0 to 1. It never decreases, and reaches 1 only when the Handle is Loaded. |
| [`releaseLoadHandle`](class/release-load-handle.md)`(handle: String)` | `void` | Cancels the load if it is pending and drops this Handle's ownership; the Handle then reads Released. Assets other owners hold stay loaded. |
| [`unloadAsset`](class/unload-asset.md)`(asset: Asset<Asset>, sessionWide?: Bool)` | `void` | Releases every load handle that includes the Asset and belongs to the calling object (or the session with Session Wide). A handle is released whole, so load assets in separate requests to unload them individually. Assets other owners hold, and on-demand loads by sounds, spawned actors and material assignments, are not affected. |
| [`getAssetLoadState`](class/get-asset-load-state.md)`(asset: Asset<Asset>)` | `AssetLoadState` | Returns Unloaded, Loading, Loaded or Failed. Loaded includes the runtime preparation of the Asset's resources, and an Asset nothing has loaded reads Unloaded. |
| [`isAssetLoaded`](class/is-asset-loaded.md)`(asset: Asset<Asset>)` | `Bool` | True when the Asset is Loaded: its resources are prepared and ready to use right now. |
| `loadAsset(reference: String, type?: String)` | `T` | The asset an Asset Reference names, as asset and class pins take it; with a type, checks the asset is of it. Code only: no node. |

## Audio

| Function | Returns | Description |
| --- | --- | --- |
| [`playSound`](class/play-sound.md)`(asset: Asset<Audio>, volume?: Float)` | `SoundHandle` | Plays an Audio asset, positioned at the actor running the graph when the sound is spatial. |
| [`playSoundAtLocation`](class/play-sound-at-location.md)`(sound: Asset<Audio>, location: Vector3, volume?: Float, pitchMultiplier?: Float)` | `SoundHandle` | Plays the Audio at a fixed world Location. It is heard from there when the Audio has a Sound Attenuation, else like Play Sound. |
| [`stopSound`](class/stop-sound.md)`(handle: SoundHandle)` | `void` | Stops the sound at once. |
| [`setSoundVolume`](class/set-sound-volume.md)`(handle: SoundHandle, volume?: Float)` | `void` | Changes the playing sound's volume, from 0 to 1, and ends a fade in progress. |
| [`setSoundPitch`](class/set-sound-pitch.md)`(handle: SoundHandle, pitchMultiplier?: Float)` | `void` | Multiplies the Audio's own pitch: 2 plays an octave higher and twice as fast, 0.5 an octave lower. From 0.25 to 4. |
| [`fadeInSound`](class/fade-in-sound.md)`(handle: SoundHandle, fadeInDuration?: Float, volume?: Float)` | `void` | Starts the sound silent and raises it to Volume over Fade In Duration seconds. |
| [`fadeOutSound`](class/fade-out-sound.md)`(handle: SoundHandle, fadeOutDuration?: Float)` | `void` | Lowers the sound to silent over Fade Out Duration seconds, then stops it. |
| [`getSoundVolume`](class/get-sound-volume.md)`(handle: SoundHandle)` | `Float` | The playing sound's volume, mid-fade included. 0 once it has ended. |
| [`isSoundPlaying`](class/is-sound-playing.md)`(handle: SoundHandle)` | `Bool` | True from Play Sound until the sound ends, is stopped or fades out. |
| [`setChannelVolume`](class/set-channel-volume.md)`(channel: Asset<AudioChannel>, volume?: Float)` | `void` | Sets the volume of an Audio Channel for the current session. |
| [`setGlobalVolume`](class/set-global-volume.md)`(volume?: Float)` | `void` | Sets the master volume of the selected Audio Mixer for the current session. |

## BehaviourTree

| Function | Returns | Description |
| --- | --- | --- |
| [`finishExecute`](class/finish-execute.md)`(success?: Bool)` | `void` | Ends the running task with success or failure. |
| [`returnCondition`](class/return-condition.md)`(condition?: Bool)` | `void` | Sets whether the decorator lets its branch run. |
| [`getBlackboard`](class/get-blackboard.md)`(key: String)` | `any` | Returns the value stored under a key in the tree's Blackboard. |
| [`setBlackboard`](class/set-blackboard.md)`(key: String, value: any)` | `void` | Stores a value under a key in the tree's Blackboard. |

## Camera

| Function | Returns | Description |
| --- | --- | --- |
| [`playCameraShake`](class/play-camera-shake.md)`(shake: Asset<CameraShake>, scale?: Float)` | `CameraShakeHandle` | Shakes the view with a Camera Shake asset, whichever camera is in view, times Scale. Returns a Handle for the other Camera Shake nodes. |
| [`playCameraShakeOnSceneLayer`](class/play-camera-shake-on-scene-layer.md)`(sceneLayer: SceneLayer, shake: Asset<CameraShake>, scale?: Float)` | `CameraShakeHandle` | Shakes a Scene Layer's own view with a Camera Shake asset, times Scale. The shake ends when the Scene Layer is removed. |
| [`playWorldCameraShake`](class/play-world-camera-shake.md)`(shake: Asset<CameraShake>, epicenter: Vector3, innerRadius?: Float, outerRadius?: Float, falloff?: Float)` | `CameraShakeHandle` | Shakes the view with a Camera Shake asset at full strength within Inner Radius of Epicenter, fading to none at Outer Radius as the view moves. |
| [`stopCameraShake`](class/stop-camera-shake.md)`(handle: CameraShakeHandle, immediately?: Bool)` | `void` | Blends the shake out over its Blend Out Time, or stops it at once with Immediately. |
| [`stopAllCameraShakes`](class/stop-all-camera-shakes.md)`(immediately?: Bool)` | `void` | Blends every playing camera shake out, or stops them at once with Immediately. |
| [`pauseCameraShake`](class/pause-camera-shake.md)`(handle: CameraShakeHandle)` | `void` | Holds the shake where it is, view included, until Resume Camera Shake. |
| [`resumeCameraShake`](class/resume-camera-shake.md)`(handle: CameraShakeHandle)` | `void` | Lets a paused shake play on from where it stopped. |
| [`setCameraShakeScale`](class/set-camera-shake-scale.md)`(handle: CameraShakeHandle, scale?: Float)` | `void` | Changes how strongly the playing shake moves the view: 0 holds it still, 2 doubles it. |
| [`isCameraShakePlaying`](class/is-camera-shake-playing.md)`(handle: CameraShakeHandle)` | `Bool` | True from Play until the shake ends or is stopped, including while it is paused or blending out. |
| [`isCameraShakePaused`](class/is-camera-shake-paused.md)`(handle: CameraShakeHandle)` | `Bool` | True while the shake is paused. |
| [`possessCamera`](class/possess-camera.md)`(target?: Actor)` | `void` | Views the Scene through Target's first Camera component. None, or an actor without a Camera component, returns the view to the Scene's Layer Camera. Also `this.possessCamera()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`possessCameraWithBlend`](class/possess-camera-with-blend.md)`(target?: Actor, blendTime?: Float, blendFunction?: EasingCurve)` | `void` | Views the Scene through Target's first Camera component, easing the view from where it is over Blend Time seconds along Blend Function. Blend Time 0 cuts at once, as Possess Camera does. Also `this.possessCameraWithBlend()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getSceneCameraManager`](class/get-scene-camera-manager.md)`()` | `SceneCameraManager` | The Scene's camera view: its Layer Camera, and the Camera Actor and Camera Component in view (None while the Layer Camera is in view). |
| [`getFieldOfView`](class/get-field-of-view.md)`(target: CameraComponent)` | `Float` | Returns a camera's field of view in degrees. |
| [`setFieldOfView`](class/set-field-of-view.md)`(target: CameraComponent, fov: Float)` | `void` | Sets a camera's field of view in degrees. |
| [`getOrthographicSize`](class/get-orthographic-size.md)`(target: CameraComponent)` | `Float` | Returns half the height of an orthographic camera's view, in world units. |
| [`setOrthographicSize`](class/set-orthographic-size.md)`(target: CameraComponent, size: Float)` | `void` | Sets half the height of an orthographic camera's view, in world units. |

## Casting

| Function | Returns | Description |
| --- | --- | --- |
| [`floatToInt`](class/float-to-int.md)`(value: Float)` | `Int` | Drops the fractional part. |
| [`castToObject`](class/cast-to.md)`(object: Object, classValue: Class<Object>)` | `{ success: Bool, result: Object }` | Object as the chosen Class. Success is off when it is not one. |
| [`wildcardToBool`](class/wildcard-to-bool.md)`(value: any, fallback?: Bool)` | `{ success: Bool, value: Bool }` | Converts an Any value to a Boolean and reports whether it worked. |
| [`wildcardToInt`](class/wildcard-to-int.md)`(value: any, fallback?: Int)` | `{ success: Bool, value: Int }` | Converts an Any value to an Integer and reports whether it worked. |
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
| [`wildcardTypeOf`](class/wildcard-type-of.md)`(value: any)` | `String` | The name of the value's type, such as int or vec3. |
| [`wildcardIs`](class/wildcard-is.md)`(value: any, tag: String)` | `Bool` | True when the value's type name matches. |

## Color

| Function | Returns | Description |
| --- | --- | --- |
| [`lerpColor`](class/lerp-color.md)`(a: Color, b: Color, alpha: Float)` | `Color` | Returns a colour blended between two colours, using Alpha as the mix amount. |
| [`multiplyColor`](class/multiply-color.md)`(a: Color, b: Color)` | `Color` | Multiplies two colours channel by channel. |
| [`nearlyEqualColor`](class/nearly-equal-color.md)`(a: Color, b: Color, tolerance?: Float)` | `Bool` | Returns true when two colours are equal within a small tolerance. |

## Component

| Function | Returns | Description |
| --- | --- | --- |
| [`getFirstComponentOfType`](class/get-first-component-of-type.md)`(classValue: Class<ActorComponent>)` | `ActorComponent` | Returns the first component of a type found on any actor in the game. |
| [`getAllComponentsOfType`](class/get-all-components-of-type.md)`(classValue: Class<ActorComponent>)` | `ActorComponent[]` | Returns every component of a type across all actors in the game. |
| [`getComponent`](class/get-component.md)`(actor?: Actor, classId: Class<ActorComponent>)` | `ActorComponent` | The first component of Class or a subclass. Also `this.getComponent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`hasComponent`](class/has-component.md)`(actor?: Actor, classId: Class<ActorComponent>)` | `Bool` | True when Target has a component of Class or a subclass. Also `this.hasComponent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addComponent`](class/add-component.md)`(actor?: Actor, classId: Class<ActorComponent>, transform?: Transform)` | `ActorComponent` | Adds a new component of a chosen type to an actor and returns it. Also `this.addComponent()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setVisibility`](class/set-visibility.md)`(target: ActorComponent, newVisibility?: Bool, propagateToChildren?: Bool)` | `void` | Shows or hides what the component draws. It keeps its place, so attached components follow it; Propagate To Children applies the same to them. Also `this.setVisibility()` in Code classes of ActorComponent. |
| [`isVisible`](class/is-visible.md)`(target: ActorComponent)` | `Bool` | True while the component draws, unless Set Visibility turned it off. Also `this.isVisible()` in Code classes of ActorComponent. |

## Curve

| Function | Returns | Description |
| --- | --- | --- |
| [`evaluateFloatCurve`](class/evaluate-float-curve.md)`(curve?: FloatCurve, time: Float)` | `Float` | Returns the Float Curve's value at **Time**. |
| [`evaluateVectorCurve`](class/evaluate-vector-curve.md)`(curve?: VectorCurve, time: Float)` | `Vector3` | Returns the Vector Curve's value at **Time**. |
| [`evaluateColorCurve`](class/evaluate-color-curve.md)`(curve?: ColorCurve, time: Float)` | `Color` | Returns the Color Curve's value at **Time**. |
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
| [`readUnknownDataEntryAsync`](class/read-unknown-data-entry-async.md)`(tree: Asset<DataTree>, entryPath: String, dataDefinition: Asset<DataDefinition>)` | `Promise<{ value: Structure, found: Bool, error: String }>` | Loads a Data Tree chosen while the game runs and the Data Definition picked on the node, then reads an independent entry copy. Ownership follows this runtime object. Waits: use `await`. |
| [`readUnknownDataEntry`](class/read-unknown-data-entry.md)`(tree: Asset<DataTree>, entryPath: String, dataDefinition: Asset<DataDefinition>)` | `{ value: Structure, found: Bool }` | Read an already prepared entry copy by its exact path, as the Data Definition picked on the node. Found requires valid values matching that Definition. |
| [`getDataChildren`](class/get-data-children.md)`(tree: Asset<DataTree>, entryPath: String)` | `{ entryPaths: String[], found: Bool }` | Get immediate child entry paths in sibling order. An empty Entry Path selects the tree root. Found includes untyped grouping entries. |
| [`getDataDescendants`](class/get-data-descendants.md)`(tree: Asset<DataTree>, entryPath: String)` | `{ entryPaths: String[], found: Bool }` | Get all descendant entry paths in preorder, excluding the selected entry. An empty Entry Path selects the tree root. Found includes untyped grouping entries. |
| [`getDataParent`](class/get-data-parent.md)`(tree: Asset<DataTree>, entryPath: String)` | `{ parentPath: String, found: Bool }` | Get an entry's parent path. Top-level entries return an empty path for the tree root. Found is false for the virtual root or a missing entry. |

## Debug

| Function | Returns | Description |
| --- | --- | --- |
| [`assert`](class/assert.md)`(condition: Bool, message?: String)` | `void` | Reports an error when Condition is false. |
| [`assertEqual`](class/assert-equal.md)`(actual: any, expected: any, message?: String)` | `void` | Reports an error when the two values differ. |
| [`assertIsValid`](class/assert-is-valid.md)`(object: Object, message?: String)` | `void` | Reports an error for an empty or destroyed object. |
| [`print`](class/print.md)`(value?: any, key?: String, duration?: Float, color?: Color)` | `void` | Shows any value on screen during Play. |
| [`printString`](class/print-string.md)`(inString?: String, key?: String, duration?: Float, color?: Color)` | `void` | Shows a string on screen during Play. |
| [`executeConsoleCommand`](class/execute-console-command.md)`(command: String)` | `Promise<{ output: String, error: String }>` | Runs a console command and waits for it to finish. Waits: use `await`. |
| [`reportCommand`](class/report-command.md)`(success: Bool, output: String)` | `void` | Sets the result of the running console command. |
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
| [`getGameInstance`](class/get-game-instance.md)`()` | `GameInstance` | Returns the session Game Instance. Cast it to the project's Game Instance class. |
| [`getSceneLoadingProgress`](class/get-scene-loading-progress.md)`()` | `Float` | How far the main Scene has loaded, from 0 to 1. |
| [`getSceneReference`](class/get-scene-reference.md)`()` | `Scene` | Returns the main Scene, or null while no Scene is loaded. |

## GlobalEvents

| Function | Returns | Description |
| --- | --- | --- |
| `call(reference: String, fields?: any)` | `void` | Calls a Global Event, as Call Global does, with its fields keyed by name. Code only: no node. |
| `bind(reference: String, handler: any)` | `() => void` | Receives a Global Event on this object, its fields keyed by name; returns the function that unbinds it. Code only: no node. |

## GlobalParameters

| Function | Returns | Description |
| --- | --- | --- |
| [`setGlobalFloatParameter`](class/set-global-float-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Float)` | `void` | Sets a Float parameter of a Global Parameter Collection for the rest of Play. Every Material and Particle Graph that reads it follows at once. Not saved. |
| [`setGlobalVector2Parameter`](class/set-global-vector2-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Vector2)` | `void` | Sets a Vector2 parameter of a Global Parameter Collection for the rest of Play. Every Material and Particle Graph that reads it follows at once. Not saved. |
| [`setGlobalVector3Parameter`](class/set-global-vector3-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Vector3)` | `void` | Sets a Vector3 parameter of a Global Parameter Collection for the rest of Play. Every Material and Particle Graph that reads it follows at once. Not saved. |
| [`setGlobalVector4Parameter`](class/set-global-vector4-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Vector4)` | `void` | Sets a Vector4 parameter of a Global Parameter Collection for the rest of Play. Every Material and Particle Graph that reads it follows at once. Not saved. |
| [`setGlobalColorParameter`](class/set-global-color-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String, value?: Color)` | `void` | Sets a Color parameter of a Global Parameter Collection for the rest of Play. Every Material and Particle Graph that reads it follows at once. Not saved. |
| [`getGlobalFloatParameter`](class/get-global-float-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Float, found: Bool }` | Returns a Float parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalVector2Parameter`](class/get-global-vector2-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Vector2, found: Bool }` | Returns a Vector2 parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalVector3Parameter`](class/get-global-vector3-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Vector3, found: Bool }` | Returns a Vector3 parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalVector4Parameter`](class/get-global-vector4-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Vector4, found: Bool }` | Returns a Vector4 parameter of a Global Parameter Collection: the value set this Play session, else its default. |
| [`getGlobalColorParameter`](class/get-global-color-parameter.md)`(collection: Asset<GlobalParameterCollection>, parameter?: String)` | `{ value: Color, found: Bool }` | Returns a Color parameter of a Global Parameter Collection: the value set this Play session, else its default. |

## Input

| Function | Returns | Description |
| --- | --- | --- |
| [`addInputActionBinding`](class/add-input-action-binding.md)`(inputAction: InputType, key: Key, bindingOptions?: InputBinding)` | `Bool` | Adds a key binding to an Input Action while the game runs. |
| [`setInputActionBinding`](class/set-input-action-binding.md)`(inputBinding: InputBinding, key: Key)` | `Bool` | Changes the key of an existing Input Action binding. |
| [`removeInputActionBinding`](class/remove-input-action-binding.md)`(inputAction: InputType, key: Key)` | `Bool` | Removes every binding of a key from an Input Action. |
| [`addInputAxisBinding`](class/add-input-axis-binding.md)`(inputAxis: InputType, key: Key, bindingOptions?: InputBinding)` | `Bool` | Adds a key binding to an Input Axis while the game runs. |
| [`setInputAxisBinding`](class/set-input-axis-binding.md)`(inputBinding: InputBinding, key: Key)` | `Bool` | Changes the key of an existing Input Axis binding. |
| [`removeInputAxisBinding`](class/remove-input-axis-binding.md)`(inputAxis: InputType, key: Key)` | `Bool` | Removes every binding of a key from an Input Axis. |
| [`getInputBindings`](class/get-input-bindings.md)`(input: InputType)` | `InputBinding[]` | Returns the current bindings of an Input Action or Input Axis. |
| [`resetInputBindings`](class/reset-input-bindings.md)`(input: InputType)` | `Bool` | Restores one input to its authored bindings. |
| [`resetAllInputBindings`](class/reset-all-input-bindings.md)`()` | `void` | Restores every input to its authored bindings. |
| [`exportInputBindings`](class/export-input-bindings.md)`()` | `String` | The player's binding changes as text to save. |
| [`importInputBindings`](class/import-input-bindings.md)`(data: String)` | `Bool` | Applies binding changes from Export Input Bindings. |
| [`setGamepadRumble`](class/set-gamepad-rumble.md)`(index: Int, intensity: Float, duration: Float)` | `void` | Vibrates a gamepad for a set time. |
| [`vibrateDevice`](class/vibrate-device.md)`(duration?: Float)` | `void` | Vibrates the phone or tablet for a set time. |
| [`getCursorPosition`](class/get-cursor-position.md)`()` | `{ position: Vector2, pressed: Bool }` | Returns the pointer position over the game view. |
| [`getTouchCount`](class/get-touch-count.md)`()` | `Int` | Returns how many touches the game view has this tick. |
| [`getTouch`](class/get-touch.md)`(index?: Int)` | `{ valid: Bool, touch: Touch, finger: Int, position: Vector2, delta: Vector2, pressure: Float, phase: TouchPhase }` | This frame's touch at Index, lowest Finger first. |
| [`findTouch`](class/find-touch.md)`(finger?: Int)` | `{ found: Bool, touch: Touch, position: Vector2, delta: Vector2, pressure: Float, phase: TouchPhase }` | This frame's touch with the given Finger. |
| [`projectTouchToScene`](class/project-touch-to-scene.md)`(finger?: Int, channel?: CollisionChannel, drawDebug?: Bool, duration?: Float)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor, worldOrigin: Vector3, worldDirection: Vector3 }` | Casts a ray from the active camera through a touch and returns what it hits. |
| [`getDeviceMotion`](class/get-device-motion.md)`()` | `{ available: Bool, tilt: Vector2, acceleration: Vector3, rotationRate: Vector3 }` | Returns how the phone or tablet is tilted, moving and turning. |
| [`calibrateTilt`](class/calibrate-tilt.md)`()` | `void` | Makes the device's current pose zero tilt. |
| [`projectCursorToScene`](class/project-cursor-to-scene.md)`(channel?: CollisionChannel, drawDebug?: Bool, duration?: Float)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor, worldOrigin: Vector3, worldDirection: Vector3 }` | Casts a ray from the active camera through the cursor and returns what it hits. |
| [`showCursor`](class/show-cursor.md)`()` | `void` | Shows the mouse pointer over the game view. |
| [`hideCursor`](class/hide-cursor.md)`()` | `void` | Hides the mouse pointer over the game view. |

## Light

| Function | Returns | Description |
| --- | --- | --- |
| [`isLightEnabled`](class/is-light-enabled.md)`(target: LightComponent)` | `Bool` | Returns whether a light is on. |
| [`getLightColor`](class/get-light-color.md)`(target: LightComponent)` | `Color` | Returns the colour of a light. |
| [`getLightIntensity`](class/get-light-intensity.md)`(target: LightComponent)` | `Float` | Returns how bright a light is. |
| [`setLightEnabled`](class/set-light-enabled.md)`(target: LightComponent, enabled: Bool)` | `void` | Turns a light on or off. |
| [`setLightColor`](class/set-light-color.md)`(target: LightComponent, color: Color)` | `void` | Sets the colour of a light. |
| [`setLightIntensity`](class/set-light-intensity.md)`(target: LightComponent, intensity: Float)` | `void` | Sets how bright a light is. |

## Literal

| Function | Returns | Description |
| --- | --- | --- |
| [`toStringBool`](class/to-string-bool.md)`(value: Bool)` | `String` | Converts a Boolean to the text true or false. |
| [`toStringInt`](class/to-string-int.md)`(value: Int)` | `String` | Converts an Integer to its text form, such as 42. |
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
| [`setMapValue`](class/set-map-value.md)`(map: Map<any, any>, key: any, value: any)` | `Map<any, any>` | Returns a copy of a map with a key set to a value. |
| [`hasMapKey`](class/has-map-key.md)`(map: Map<any, any>, key: any)` | `Bool` | Returns true when a map contains a key. |
| [`removeMapKey`](class/remove-map-key.md)`(map: Map<any, any>, key: any)` | `{ out: Map<any, any>, removed: Bool }` | Returns a copy of a map without the given key. |
| [`getMapSize`](class/get-map-size.md)`(map: Map<any, any>)` | `Int` | Returns how many key and value pairs a map holds. |
| [`isMapEmpty`](class/is-map-empty.md)`(map: Map<any, any>)` | `Bool` | Returns true when a map has no entries. |
| [`clearMap`](class/clear-map.md)`(map: Map<any, any>)` | `Map<any, any>` | Returns an empty map, leaving the input map unchanged. |
| [`getMapKeys`](class/get-map-keys.md)`(map: Map<any, any>)` | `any[]` | Returns all keys of a map as an array. |
| [`getMapValues`](class/get-map-values.md)`(map: Map<any, any>)` | `any[]` | Returns all values of a map as an array. |
| [`breakMap`](class/break-map.md)`(map: Map<any, any>)` | `{ keys: any[], values: any[] }` | Keys and Values as two arrays in the same order. |

## Material

| Function | Returns | Description |
| --- | --- | --- |
| [`setMaterialInstance`](class/set-material-instance.md)`(target: ActorComponent, instance: Asset<MaterialInstance>)` | `Promise<MaterialObject>` | Prepares a Material Instance and assigns it to a mesh component. The existing material remains valid until the replacement is ready. Waits: use `await`. Also `this.setMaterialInstance()` in Code classes of ActorComponent. |
| [`getMaterialAsset`](class/get-material-asset.md)`(material: MaterialObject)` | `Asset<Material>` | The Material or Material Instance asset a Material Object renders. |
| [`getPostProcessEntry`](class/get-post-process-entry.md)`(owner: Object, entryId?: String)` | `MaterialObject` | Returns the Material Object of one post-process pass of a Scene, or of the passes every Scene Layer shares. |
| [`getMaterialFloatParameter`](class/get-material-float-parameter.md)`(material: MaterialObject, name?: String)` | `{ value: Float, found: Bool }` | Returns the current value of a named Float parameter on a Material Object. |
| [`getMaterialVector2Parameter`](class/get-material-vector2-parameter.md)`(material: MaterialObject, name?: String)` | `{ value: Vector2, found: Bool }` | Returns the current value of a named Vector2 parameter on a Material Object. |
| [`getMaterialVector3Parameter`](class/get-material-vector3-parameter.md)`(material: MaterialObject, name?: String)` | `{ value: Vector3, found: Bool }` | Returns the current value of a named Vector3 parameter on a Material Object. |
| [`getMaterialVector4Parameter`](class/get-material-vector4-parameter.md)`(material: MaterialObject, name?: String)` | `{ value: Vector4, found: Bool }` | Returns the current value of a named Vector4 parameter on a Material Object. |
| [`getMaterialColorParameter`](class/get-material-color-parameter.md)`(material: MaterialObject, name?: String)` | `{ value: Color, found: Bool }` | Returns the current value of a named Color parameter on a Material Object. |
| [`getMaterialTextureParameter`](class/get-material-texture-parameter.md)`(material: MaterialObject, name?: String)` | `{ value: Asset<Texture>, found: Bool }` | Returns the Texture assigned to a named Texture parameter on a Material Object. |
| [`resetMaterialFloatParameter`](class/reset-material-float-parameter.md)`(material: MaterialObject, name?: String)` | `Bool` | Restores a Float parameter on a Material Object to its original value. |
| [`resetMaterialVector2Parameter`](class/reset-material-vector2-parameter.md)`(material: MaterialObject, name?: String)` | `Bool` | Restores a Vector2 parameter on a Material Object to its original value. |
| [`resetMaterialVector3Parameter`](class/reset-material-vector3-parameter.md)`(material: MaterialObject, name?: String)` | `Bool` | Restores a Vector3 parameter on a Material Object to its original value. |
| [`resetMaterialVector4Parameter`](class/reset-material-vector4-parameter.md)`(material: MaterialObject, name?: String)` | `Bool` | Restores a Vector4 parameter on a Material Object to its original value. |
| [`resetMaterialColorParameter`](class/reset-material-color-parameter.md)`(material: MaterialObject, name?: String)` | `Bool` | Restores a Color parameter on a Material Object to its original value. |
| [`resetMaterialTextureParameter`](class/reset-material-texture-parameter.md)`(material: MaterialObject, name?: String)` | `Bool` | Restores a Texture parameter on a Material Object to its original Texture. |
| [`setMaterialFloatParameter`](class/set-material-float-parameter.md)`(material: MaterialObject, name?: String, value: Float)` | `void` | Sets a named Float parameter on a Material Object. |
| [`setMaterialVector2Parameter`](class/set-material-vector2-parameter.md)`(material: MaterialObject, name?: String, value: Vector2)` | `void` | Sets a named Vector2 parameter on a Material Object. |
| [`setMaterialVector3Parameter`](class/set-material-vector3-parameter.md)`(material: MaterialObject, name?: String, value: Vector3)` | `void` | Sets a named Vector3 parameter on a Material Object. |
| [`setMaterialVector4Parameter`](class/set-material-vector4-parameter.md)`(material: MaterialObject, name?: String, value: Vector4)` | `void` | Sets a named Vector4 parameter on a Material Object. |
| [`setMaterialColorParameter`](class/set-material-color-parameter.md)`(material: MaterialObject, name?: String, value: Color)` | `void` | Sets a named Color parameter on a Material Object. |
| [`setMaterialTextureParameter`](class/set-material-texture-parameter.md)`(material: MaterialObject, name?: String, value: Asset<Texture>)` | `Promise<void>` | Sets a named Texture parameter on a Material Object, loading the Texture first. Waits: use `await`. |

## Math

| Function | Returns | Description |
| --- | --- | --- |
| [`add`](class/add.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | Returns the sum of two numbers or vectors. |
| [`subtract`](class/subtract.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | Returns the first number or vector minus the second. |
| [`multiply`](class/multiply.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | A times B, per component for vectors. A number scales a vector. |
| [`divide`](class/divide.md)`(a: Float \| Vector, b: Float \| Vector)` | `Float \| Vector` | A divided by B. Integers round toward zero. 0 where B is 0. |
| [`modulo`](class/modulo.md)`(a: Float, b: Float)` | `Float` | Remainder of A / B, with the sign of A. 0 when B is 0. |
| [`negate`](class/negate.md)`(value: Float \| Vector)` | `Float \| Vector` | Flips the sign of a number, or points a vector the opposite way. |
| [`abs`](class/abs.md)`(value: Float)` | `Float` | Returns the input with any negative sign removed. |
| [`nearlyEqual`](class/nearly-equal.md)`(a: Float, b: Float, tolerance?: Float)` | `Bool` | True when A and B differ by no more than Tolerance. |
| [`equal`](class/equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when two numbers are exactly equal. |
| [`notEqual`](class/not-equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when two numbers are not exactly equal. |
| [`greaterThan`](class/greater-than.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is greater than **B**. |
| [`greaterOrEqual`](class/greater-or-equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is greater than or equal to **B**. |
| [`lessThan`](class/less-than.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is less than **B**. |
| [`lessOrEqual`](class/less-or-equal.md)`(a: Float, b: Float)` | `Bool` | Returns true when **A** is less than or equal to **B**. |
| [`andBool`](class/and-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true only when both inputs are true. |
| [`orBool`](class/or-bool.md)`(a: Bool, b: Bool)` | `Bool` | Returns true when at least one input is true. |
| [`notBool`](class/not-bool.md)`(value: Bool)` | `Bool` | Returns the opposite of the input: true becomes false and false becomes true. |
| [`lerp`](class/lerp.md)`(a: Float, b: Float, alpha: Float)` | `Float` | A to B by Alpha. Alpha is not clamped. |
| [`clamp`](class/clamp.md)`(value: Float, min: Float, max: Float)` | `Float` | Limits a value so that it stays between a minimum and a maximum. |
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
| [`floor`](class/floor.md)`(value: Float)` | `Float` | Rounds down. |
| [`ceil`](class/ceil.md)`(value: Float)` | `Float` | Rounds up. |
| [`round`](class/round.md)`(value: Float)` | `Float` | Rounds to the nearest whole number. |
| [`sign`](class/sign.md)`(value: Float)` | `Float` | -1, 0 or 1 by the sign of the input. |
| [`power`](class/power.md)`(base: Float, exp: Float)` | `Float` | Base raised to Exp. |
| [`sqrt`](class/sqrt.md)`(value: Float)` | `Float` | Square root. 0 for a negative input. |
| [`exp`](class/exp.md)`(value: Float)` | `Float` | e raised to the power of Value. |
| [`naturalLog`](class/natural-log.md)`(value: Float)` | `Float` | The logarithm of Value to base e. 0 when Value is not above 0. |
| [`logarithm`](class/logarithm.md)`(value: Float, base?: Float)` | `Float` | The logarithm of Value to Base. 0 when Value or Base is not above 0, or Base is 1. |
| [`truncate`](class/truncate.md)`(value: Float)` | `Int` | Value without its fraction, rounded toward zero. 0 when Value is not a finite number. |
| [`fraction`](class/fraction.md)`(value: Float)` | `Float` | The part of Value above the whole number below it, from 0 up to 1. |
| [`square`](class/square.md)`(value: Float)` | `Float` | Value multiplied by itself. |
| [`wrap`](class/wrap.md)`(value: Float, min?: Float, max?: Float)` | `Float` | Value wrapped into the range from Min up to Max: past Max it starts again from Min. Min when Max is not above Min. |
| [`snapToGrid`](class/snap-to-grid.md)`(value: Float, gridSize?: Float)` | `Float` | The multiple of Grid Size nearest to Value. Value itself when Grid Size is not above 0. |
| [`ease`](class/ease.md)`(a: Float, b?: Float, alpha: Float, curve?: EasingCurve)` | `Float` | Blends from A to B by Alpha along the chosen easing Curve. Alpha is clamped to 0 to 1. |
| [`normalizeAxis`](class/normalize-axis.md)`(angle: Float)` | `Float` | Angle in degrees, wrapped to the same direction between -180 and 180. |
| [`clampAngle`](class/clamp-angle.md)`(angle: Float, minAngleDegrees?: Float, maxAngleDegrees?: Float)` | `Float` | Angle in degrees limited to the arc from Min Angle Degrees round to Max Angle Degrees, returned between -180 and 180. |
| [`xorBool`](class/xor-bool.md)`(a: Bool, b: Bool)` | `Bool` | True when exactly one of A and B is true. |
| [`bitwiseAnd`](class/bitwise-and.md)`(a: Int, b: Int)` | `Int` | The bits set in both A and B. |
| [`bitwiseOr`](class/bitwise-or.md)`(a: Int, b: Int)` | `Int` | The bits set in A, B or both. |
| [`bitwiseXor`](class/bitwise-xor.md)`(a: Int, b: Int)` | `Int` | The bits set in exactly one of A and B. |
| [`bitwiseNot`](class/bitwise-not.md)`(value: Int)` | `Int` | Value with every bit flipped. |
| [`shiftLeft`](class/shift-left.md)`(value: Int, shift?: Int)` | `Int` | Value's bits moved Shift places toward the high end; each place doubles it. |
| [`shiftRight`](class/shift-right.md)`(value: Int, shift?: Int)` | `Int` | Value's bits moved Shift places toward the low end, keeping its sign; each place halves it, rounding down. |
| [`absInt`](class/abs-int.md)`(value: Int)` | `Int` | Value without its sign. |
| [`minInt`](class/min-int.md)`(a: Int, b: Int)` | `Int` | The smaller of A and B. |
| [`maxInt`](class/max-int.md)`(a: Int, b: Int)` | `Int` | The larger of A and B. |
| [`clampInt`](class/clamp-int.md)`(value: Int, min?: Int, max?: Int)` | `Int` | Value kept between Min and Max. |
| [`signInt`](class/sign-int.md)`(value: Int)` | `Int` | -1, 0 or 1 by the sign of Value. |
| [`interpToFloat`](class/interp-to-float.md)`(current: Float, target: Float, deltaTime: Float, interpSpeed?: Float)` | `Float` | Moves Current toward Target by a share of the remaining distance each call, so it slows as it arrives. Interp Speed 0 jumps to Target. |
| [`interpToConstantFloat`](class/interp-to-constant-float.md)`(current: Float, target: Float, deltaTime: Float, interpSpeed?: Float)` | `Float` | Moves Current toward Target by at most Interp Speed per second. Interp Speed 0 jumps to Target. |

## Navigation

| Function | Returns | Description |
| --- | --- | --- |
| [`findPathTo`](class/find-path-to.md)`(from: Vector3, to: Vector3)` | `Vector3[]` | Finds a walkable route between two points on the navigation mesh. |
| [`moveTo`](class/move-to.md)`(target?: Actor, destination: Vector3)` | `void` | Walks the actor to Destination along the navigation mesh. Also `this.moveTo()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`stopMovement`](class/stop-movement.md)`(target?: Actor)` | `void` | Stops an actor that is walking along a navigation path. Also `this.stopMovement()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`isPathValid`](class/is-path-valid.md)`(from: Vector3, to: Vector3)` | `Bool` | Checks whether a walkable route exists between two points. |
| [`getClosestNavigablePoint`](class/get-closest-navigable-point.md)`(point: Vector3)` | `{ closest: Vector3, found: Bool }` | Finds the point on the navigation mesh nearest to a position. |
| [`getRandomPointInRadius`](class/get-random-point-in-radius.md)`(center: Vector3, radius: Float)` | `{ point: Vector3, found: Bool }` | Picks a random walkable point within a radius of a position. |
| [`addObstacle`](class/add-obstacle.md)`(kind?: NavObstacleKind, pose: Vector3, size: Vector3)` | `String` | Carve an unwalkable box or cylinder. Pose is the volume center and Size its full extent (a cylinder uses its X/Z size as diameters and Y as height). The id is empty when nothing was carved. |
| [`removeObstacle`](class/remove-obstacle.md)`(id: String)` | `void` | Removes an obstacle that Add Obstacle placed, making the area walkable again. |

## Object

| Function | Returns | Description |
| --- | --- | --- |
| [`createObject`](class/create-object.md)`(classValue: Class<Object>)` | `Object` | Creates an object of a Class whose parent is Object and runs its Event On Init. The object lives while a variable, array, map, structure or waiting node holds it, and is collected once nothing does. A Class with the Tickable Object interface also receives Event Tick. |
| [`collectGarbage`](class/collect-garbage.md)`()` | `void` | Collects objects made by Create Object that nothing references any more, at the end of the current tick. Haptic also does this on its own, about once a second. |
| [`getClass`](class/get-class.md)`(object: Object)` | `Class<Object>` | Returns the object's Class, or None for a missing object. |
| [`classIsChildOf`](class/class-is-child-of.md)`(testClass: Class<Object>, parentClass: Class<Object>)` | `Bool` | True when Test Class is Parent Class or one of its child Classes. |
| [`getDisplayName`](class/get-display-name.md)`(object: Object)` | `String` | Returns an actor's or component's name, or the Class of any other object. Also `this.getDisplayName()` in Code classes of Object, Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor, ActorComponent, GameInstance, GameSubsystem, SceneSubsystem, EditorUtilityObject, BTTask, BTDecorator, BTService, BTComposite, RichText2DAppearMode, RichText2DLetterEffect, RichText2DDecorator and CustomEasingCurve. |

## Particles

| Function | Returns | Description |
| --- | --- | --- |
| [`spawnParticlesAtLocation`](class/spawn-particles-at-location.md)`(system: Asset<ParticleSystem>, location: Vector3, rotation: Rotator, scale?: Vector3, autoDestroy?: Bool)` | `Actor` | Plays a Particle System once at a world location, without an actor class. With Auto Destroy the effect removes itself when it finishes or is stopped. |
| [`spawnParticlesAttached`](class/spawn-particles-attached.md)`(system: Asset<ParticleSystem>, attachTo: Actor, bone?: String, locationOffset: Vector3, rotationOffset: Rotator, autoDestroy?: Bool)` | `Actor` | Plays a Particle System attached to an actor, or one of its bones, without an actor class. If the actor is destroyed, the effect stops emitting, stays where it was, and finishes. |

## Physics

| Function | Returns | Description |
| --- | --- | --- |
| [`lineTrace`](class/line-trace.md)`(start: Vector3, end: Vector3, channel?: CollisionChannel, drawDebug?: Bool, actorsToIgnore?: Actor[])` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | The first hit along the line from Start to End. |
| [`sphereOverlapActors`](class/sphere-overlap-actors.md)`(center: Vector3, radius?: Float, channel?: CollisionChannel)` | `{ actors: Actor[], count: Int }` | The actors whose colliders touch the sphere. |
| [`sphereShapeSweep`](class/sphere-shape-sweep.md)`(start: Vector3, end: Vector3, radius?: Float, channel?: CollisionChannel)` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | The first hit of a sphere moved from Start to End. |
| [`addImpulse`](class/add-impulse.md)`(target?: Actor, impulse: Vector3, strength?: Float)` | `void` | An instant push on a Dynamic Rigid Body. Also `this.addImpulse()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getPhysicsLinearVelocity`](class/get-physics-linear-velocity.md)`(target?: Actor)` | `Vector3` | Target's Rigid Body velocity in units per second, at its center of mass. Zero without a body. Also `this.getPhysicsLinearVelocity()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setPhysicsLinearVelocity`](class/set-physics-linear-velocity.md)`(target?: Actor, velocity: Vector3, addToCurrent?: Bool)` | `void` | Replaces Target's Rigid Body velocity, in units per second, or adds to it with Add To Current. Only a Dynamic body moves by its velocity. Also `this.setPhysicsLinearVelocity()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getPhysicsAngularVelocityInDegrees`](class/get-physics-angular-velocity-in-degrees.md)`(target?: Actor)` | `Vector3` | Target's Rigid Body spin in degrees per second about each world axis. Zero without a body. Also `this.getPhysicsAngularVelocityInDegrees()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setPhysicsAngularVelocityInDegrees`](class/set-physics-angular-velocity-in-degrees.md)`(target?: Actor, angularVelocity: Vector3, addToCurrent?: Bool)` | `void` | Replaces Target's Rigid Body spin, in degrees per second about each world axis, or adds to it with Add To Current. In 2D only Z turns. Also `this.setPhysicsAngularVelocityInDegrees()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addForce`](class/add-force.md)`(target?: Actor, force: Vector3)` | `void` | Pushes Target's Rigid Body for this frame, or for this physics step in Event Physics Tick: an impulse of Force times Get Delta Seconds, so calling it every frame accelerates the body steadily. Also `this.addForce()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addTorque`](class/add-torque.md)`(target?: Actor, torque: Vector3)` | `void` | Twists Target's Rigid Body for this frame (or physics step, in Event Physics Tick) about its center of mass: Torque is a world axis whose length is the strength, applied for Get Delta Seconds. Also `this.addTorque()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getMotionType`](class/get-motion-type.md)`(target?: Actor)` | `MotionType` | The Motion Type of Target's Rigid Body. Static when Target has none. Also `this.getMotionType()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setMotionType`](class/set-motion-type.md)`(target?: Actor, motionType?: MotionType)` | `void` | Sets the Motion Type of Target's Rigid Body: Dynamic simulates, Kinematic follows the actor's transform and pushes Dynamic bodies, Static never moves. Also `this.setMotionType()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorEnableCollision`](class/set-actor-enable-collision.md)`(target?: Actor, enabled?: Bool)` | `void` | Turns all of Target's collision off or back on. While off, its shapes block and overlap nothing and traces and overlaps skip it; its Rigid Body keeps simulating. Also `this.setActorEnableCollision()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorEnableCollision`](class/get-actor-enable-collision.md)`(target?: Actor)` | `Bool` | False while Set Actor Enable Collision has turned Target's collision off. Also `this.getActorEnableCollision()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`boxTrace`](class/box-trace.md)`(start: Vector3, end: Vector3, halfSize?: Vector3, orientation?: Rotator, channel?: CollisionChannel, actorsToIgnore?: Actor[])` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | Sweeps a box of Half Size, turned by Orientation, from Start to End and returns the first thing it hits. |
| [`capsuleTrace`](class/capsule-trace.md)`(start: Vector3, end: Vector3, radius?: Float, halfHeight?: Float, orientation?: Rotator, channel?: CollisionChannel, actorsToIgnore?: Actor[])` | `{ hitResult: HitResult, hit: Bool, location: Vector3, normal: Vector3, distance: Float, actor: Actor }` | Sweeps a capsule from Start to End and returns the first thing it hits. Half Height is the straight part's half length along the capsule's Up axis, which Orientation turns. |
| [`multiLineTrace`](class/multi-line-trace.md)`(start: Vector3, end: Vector3, channel?: CollisionChannel, actorsToIgnore?: Actor[])` | `{ hits: HitResult[], hit: Bool }` | Traces a line from Start to End and returns every actor it passes through as a Hit Result, nearest first, one per actor. |
| [`multiSphereTrace`](class/multi-sphere-trace.md)`(start: Vector3, end: Vector3, radius?: Float, channel?: CollisionChannel, actorsToIgnore?: Actor[])` | `{ hits: HitResult[], hit: Bool }` | Sweeps a sphere from Start to End and returns every actor it touches as a Hit Result, nearest first, one per actor. |
| [`boxOverlapActors`](class/box-overlap-actors.md)`(center: Vector3, halfSize?: Vector3, orientation?: Rotator, channel?: CollisionChannel)` | `{ actors: Actor[], count: Int }` | The actors whose collision a box of Half Size at Center, turned by Orientation, overlaps. |
| [`capsuleOverlapActors`](class/capsule-overlap-actors.md)`(center: Vector3, radius?: Float, halfHeight?: Float, orientation?: Rotator, channel?: CollisionChannel)` | `{ actors: Actor[], count: Int }` | The actors whose collision a capsule at Center overlaps. Half Height is the straight part's half length along the capsule's Up axis, which Orientation turns. |
| [`moveCharacter`](class/move-character.md)`(target?: Actor, translation: Vector3, offset?: Float)` | `void` | Moves by a distance, sliding along solid colliders. Also `this.moveCharacter()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`sampleWaterSurface`](class/sample-water-surface.md)`(worldPosition: Vector3, waterActor?: Actor)` | `{ found: Bool, surfaceHeight: Float, immersionDepth: Float, surfaceNormal: Vector3, waterVelocity: Vector3, bankDistance: Float, waterActor: Actor }` | Samples the rendered water surface at a world position, including Gerstner wave motion. Water Velocity is the current plus, in X and Z, the waves' orbital motion (it rocks back and forth and averages to zero at a fixed point) and, in Y, how fast the surface height changes at this X/Z. |

## Project

| Function | Returns | Description |
| --- | --- | --- |
| [`getProjectName`](class/get-project-name.md)`()` | `String` | Returns the name of the project. |
| [`getProjectVersion`](class/get-project-version.md)`()` | `String` | Returns the version of the project as text. |
| [`getBuildNumber`](class/get-build-number.md)`()` | `Int` | Returns the build number of the project as a whole number. |
| [`getThirdPartyNotices`](class/get-third-party-notices.md)`()` | `Promise<{ notices: String, error: String }>` | Reads the licence notices of the open-source software the game runs on, the same text exported games ship in legal/THIRD-PARTY-NOTICES.txt, for a credits or legal screen. Runs Failed with an Error when the notices cannot be read. Waits: use `await`. |

## Quaternion

| Function | Returns | Description |
| --- | --- | --- |
| [`rotatorToQuaternion`](class/rotator-to-quaternion.md)`(value: Rotator)` | `Quaternion` | Converts a rotator in degrees into a quaternion. |
| [`quaternionToRotator`](class/quaternion-to-rotator.md)`(value: Quaternion)` | `Rotator` | Converts a quaternion into a rotator in degrees. |
| [`multiplyQuaternion`](class/multiply-quaternion.md)`(a: Quaternion, b: Quaternion)` | `Quaternion` | Combines two quaternion rotations into one. |
| [`inverseQuaternion`](class/inverse-quaternion.md)`(value: Quaternion)` | `Quaternion` | Returns the quaternion that undoes a rotation. |
| [`slerpQuaternion`](class/slerp-quaternion.md)`(a: Quaternion, b: Quaternion, alpha: Float)` | `Quaternion` | A smooth turn from A to B by Alpha. Not clamped. |
| [`rotateVector`](class/rotate-vector.md)`(quaternion: Quaternion, vector: Vector3)` | `Vector3` | Vector turned by the quaternion. |
| [`normalizeQuaternion`](class/normalize-quaternion.md)`(value: Quaternion)` | `Quaternion` | Scales a quaternion to a length of 1 so it is a valid rotation. |

## Random

| Function | Returns | Description |
| --- | --- | --- |
| [`randomFloat`](class/random-float.md)`()` | `Float` | 0 up to, not including, 1. |
| [`randomInt`](class/random-int.md)`(min: Int, max: Int)` | `Int` | Min to Max, both included. |
| [`randomBool`](class/random-bool.md)`()` | `Bool` | Returns true or false with equal chance. |
| [`randomBoolWithWeight`](class/random-bool-with-weight.md)`(weight?: Float)` | `Bool` | Returns true with the chance Weight, from 0 (never) to 1 (always). |
| [`randomUnitVector`](class/random-unit-vector.md)`()` | `Vector3` | Returns a random direction of length 1. |
| [`randomArrayItem`](class/random-array-item.md)`(array: any[])` | `{ item: any, index: Int }` | Returns a random item of the Array and its index; an empty Array returns no item at Index -1. |
| [`shuffleArray`](class/shuffle-array.md)`(array: any[])` | `any[]` | Returns the Array's items in a random order; the Array itself is unchanged. |
| [`setGlobalRandomizationSeed`](class/set-global-randomization-seed.md)`(seed: Seed)` | `void` | The normal Random nodes continue from this Seed and its Step. |
| [`getGlobalRandomizationSeed`](class/get-global-randomization-seed.md)`()` | `Seed` | Returns the global seed and, as its Step, how many values the normal Random nodes have drawn. |
| [`getStepCount`](class/get-step-count.md)`(seed: Seed)` | `Int` | Returns how many values have been drawn from Seed. |
| [`randomIntInRange`](class/random-int-in-range.md)`(range?: IntRange)` | `Int` | Returns a random whole number from **Min** to **Max**. |
| [`randomFloatInRange`](class/random-float-in-range.md)`(range?: FloatRange)` | `Float` | Returns a random number from **Min** up to, but not including, **Max**. |
| [`randomVector2InRange`](class/random-vector2-in-range.md)`(range?: Vector2Range)` | `Vector2` | Returns a random Vector2 inside the range, with each axis drawn on its own. |
| [`randomVector3InRange`](class/random-vector3-in-range.md)`(range?: VectorRange)` | `Vector3` | Returns a random vector inside the range, with each axis drawn on its own. |
| [`randomRotatorInRange`](class/random-rotator-in-range.md)`(range?: RotatorRange)` | `Rotator` | Returns a random rotator inside the range, with each axis drawn on its own. |

## Range

| Function | Returns | Description |
| --- | --- | --- |
| [`clampIntToRange`](class/clamp-int-to-range.md)`(value: Int, range?: IntRange)` | `Int` | Returns **Value** limited to the range. |
| [`clampFloatToRange`](class/clamp-float-to-range.md)`(value: Float, range?: FloatRange)` | `Float` | Returns **Value** limited to the range. |
| [`clampVector3ToRange`](class/clamp-vector3-to-range.md)`(value: Vector3, range?: VectorRange)` | `Vector3` | Returns **Value** limited to the range, axis by axis. |
| [`isIntInRange`](class/is-int-in-range.md)`(value: Int, range?: IntRange)` | `Bool` | Returns true when **Value** lies inside the range. |
| [`isFloatInRange`](class/is-float-in-range.md)`(value: Float, range?: FloatRange)` | `Bool` | Returns true when **Value** lies inside the range. |
| [`lerpFloatRange`](class/lerp-float-range.md)`(range?: FloatRange, alpha: Float)` | `Float` | Min to Max by Alpha. Alpha is not clamped. |
| [`mapFloatRange`](class/map-float-range.md)`(value: Float, from?: FloatRange, to?: FloatRange, clamp: Bool)` | `Float` | Value moved from the From range to the To range. |

## Render

| Function | Returns | Description |
| --- | --- | --- |
| [`spawnDecal`](class/spawn-decal.md)`(material: Asset<Material>, location: Vector3, rotation: Rotator, size?: Vector3, tint?: Color, opacity?: Float, lifetime?: Float, fadeOutDuration?: Float)` | `void` | Projects a pooled runtime decal of a Decal Material onto world surfaces at a location and orientation. Tint and Opacity multiply the Material's own. Set Lifetime above 0 to expire and optionally fade out automatically. |
| [`getRenderTargetMode`](class/get-render-target-mode.md)`(renderTarget: Asset<RenderTarget>)` | `RenderTargetMode` | Returns what a Render Target records: Scene Color, Depth Pass or World Normal. |
| [`getTextureRenderTarget`](class/get-texture-render-target.md)`(texture: Asset<RenderTargetTexture>)` | `Asset<RenderTarget>` | Returns the Render Target that a Render Target Texture displays. |
| [`captureRenderTarget`](class/capture-render-target.md)`(capture: RenderTargetCapture)` | `void` | Requests one capture now. Also `this.captureRenderTarget()` in Code classes of RenderTargetCapture. |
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

## RichText

| Function | Returns | Description |
| --- | --- | --- |
| [`getTagValue`](class/get-tag-value.md)`(key: String)` | `String` | The value the current tag sets for Key: a keyword Get Keys lists, or in Decorate any keyword of the tag. Empty when it sets none. |

## Rotator

| Function | Returns | Description |
| --- | --- | --- |
| [`interpToRotator`](class/interp-to-rotator.md)`(current: Rotator, target: Rotator, deltaTime: Float, interpSpeed?: Float)` | `Rotator` | Turns Current toward Target the short way round by a share of the remaining angle each call, so it slows as it arrives. Interp Speed 0 jumps to Target. |
| [`combineRotators`](class/combine-rotators.md)`(a: Rotator, b: Rotator)` | `Rotator` | A, then B, as one rotation. |
| [`deltaRotator`](class/delta-rotator.md)`(from: Rotator, to: Rotator)` | `Rotator` | The rotation that turns From into To. |
| [`inverseRotator`](class/inverse-rotator.md)`(value: Rotator)` | `Rotator` | Returns the rotation that undoes a given rotator. |
| [`lerpRotator`](class/lerp-rotator.md)`(a: Rotator, b: Rotator, alpha: Float)` | `Rotator` | A smooth turn from A to B by Alpha. Not clamped. |
| [`getForwardVector`](class/get-forward-vector.md)`(value: Rotator)` | `Vector3` | Returns the forward direction of a rotator as a unit vector. |
| [`getRightVector`](class/get-right-vector.md)`(value: Rotator)` | `Vector3` | Returns the right direction of a rotator as a unit vector. |
| [`getUpVector`](class/get-up-vector.md)`(value: Rotator)` | `Vector3` | Returns the up direction of a rotator as a unit vector. |
| [`findLookAtRotation`](class/find-look-at-rotation.md)`(from: Vector3, target: Vector3)` | `Rotator` | The rotation at From that faces Target. Roll is 0. |
| [`nearlyEqualRotator`](class/nearly-equal-rotator.md)`(a: Rotator, b: Rotator, tolerance?: Float)` | `Bool` | Returns true when two rotators are equal within a small tolerance. |

## SaveGame

| Function | Returns | Description |
| --- | --- | --- |
| [`getSaveData`](class/get-save-data.md)`()` | `any` | Returns the default Save Game's current mutable data. Use generated Get/Set Save Field nodes for typed field pins. |
| [`newGame`](class/new-game.md)`()` | `Promise<{ error: String, errorCode: String, saveData: any }>` | Waits for completion, then runs Completed or Failed. Empty Slot and Profile use project defaults. Failure preserves the last valid save. Waits: use `await`. |
| [`saveGame`](class/save-game.md)`(slot?: String, profile?: String)` | `Promise<{ error: String, errorCode: String, save: SaveGameInfo }>` | Waits for completion, then runs Completed or Failed. Empty Slot and Profile use project defaults. Failure preserves the last valid save. Waits: use `await`. |
| [`loadGame`](class/load-game.md)`(slot?: String, profile?: String)` | `Promise<{ error: String, errorCode: String, save: SaveGameInfo }>` | Waits for completion, then runs Completed or Failed. Empty Slot and Profile use project defaults. Failure preserves the last valid save. Waits: use `await`. |
| [`listSaves`](class/list-saves.md)`(profile?: String)` | `Promise<{ error: String, errorCode: String, saves: SaveGameInfo[] }>` | Waits for completion, then runs Completed or Failed. Empty Slot and Profile use project defaults. Failure preserves the last valid save. Waits: use `await`. |
| [`deleteSave`](class/delete-save.md)`(slot?: String, profile?: String)` | `Promise<{ error: String, errorCode: String }>` | Waits for completion, then runs Completed or Failed. Empty Slot and Profile use project defaults. Failure preserves the last valid save. Waits: use `await`. |
| [`registerSaveActor`](class/register-save-actor.md)`(actor: Actor, persistentId?: String)` | `void` | Register a spawned actor for persistence. Use a stable custom ID to reconnect it across loads; its Save Game Component selects saved state. Also `this.registerSaveActor()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`registerSaveMigration`](class/register-save-migration.md)`(fromVersion?: Int)` | `void` | Register during On Init or Begin Play, before Load Game. Event On Save Migration receives each registered From Version and can update staged fields. Register every step to the current schema version. |

## Scalability

| Function | Returns | Description |
| --- | --- | --- |
| [`getEffectiveScalability`](class/get-effective-scalability.md)`()` | `{ settings: ScalabilitySnapshot, ready: Bool, vignetteColor: Color, celOutlineColor: Color }` | Read requested and last renderer-confirmed settings. Ready is false before the first ready frame; pending or failed requests retain the previous effective values. |
| [`setScalabilityPreset`](class/set-scalability-preset.md)`(preset?: ScalabilityPreset)` | `ScalabilityResult` | Apply a session quality tier. CEL/PBR, outline appearance, artistic effects, the Anti-Aliasing Method, shadow appearance and Occlusion Culling remain independently authored. |
| [`setRenderScale`](class/set-render-scale.md)`(scale?: Float)` | `ScalabilityResult` | Set the 3D world render scale (0.25 to 1). Wait for the settings-changed event for effective values. |
| [`setRenderResolution`](class/set-render-resolution.md)`(width?: Int, height?: Int)` | `ScalabilityResult` | Lock the output dimensions with letterboxing. Reset Scalability To Defaults restores the authored output policy. |
| [`setFrameCap`](class/set-frame-cap.md)`(framesPerSecond?: Float)` | `ScalabilityResult` | Cap the game's frames per second, which also sets how often game logic runs; 0 follows the display's refresh rate. A cap runs at the fastest even division of the refresh rate at or below it. The physics rate is unchanged. |
| [`setShadowsEnabled`](class/set-shadows-enabled.md)`(enabled?: Bool)` | `ScalabilityResult` | Enable or disable shadows for this session while retaining shadow settings. |
| [`setAntiAliasingQuality`](class/set-anti-aliasing-quality.md)`(quality?: AntiAliasingQuality)` | `ScalabilityResult` | Set how much the project's Anti-Aliasing Method may cost for this session: with MSAA, Low draws FXAA, Medium 2 samples and High 4. FXAA and Off ignore it. The view prepares its replacement graph before acknowledging the request. |
| [`setAntiAliasingMethod`](class/set-anti-aliasing-method.md)`(method?: AntiAliasingMethod)` | `ScalabilityResult` | Override the project's Anti-Aliasing Method for this session: MSAA, FXAA or off. Quality presets leave it; Reset Scalability To Defaults returns to the project's. The view prepares its replacement graph before acknowledging the request. |
| [`setOcclusionCulling`](class/set-occlusion-culling.md)`(enabled?: Bool)` | `ScalabilityResult` | Override the project's Occlusion Culling for this session. Quality presets leave it; Reset Scalability To Defaults returns to the project's. |
| [`setVignetteColor`](class/set-vignette-color.md)`(color?: Color)` | `ScalabilityResult` | Set the display-space vignette tint without changing its enablement or weight. |
| [`setRenderMode`](class/set-render-mode.md)`(mode?: RenderMode)` | `ScalabilityResult` | Switch PBR/CEL for this session through the shared material owner. The result remains pending until ready. |
| [`setResolutionQuality`](class/set-resolution-quality.md)`(settings: ResolutionQuality)` | `ScalabilityResult` | Configure the 3D world render scale for this session. |
| [`setShadowQuality`](class/set-shadow-quality.md)`(settings: ShadowQuality)` | `ScalabilityResult` | Configure shadow maps, filter quality, distance and local admission. Resource changes prepare at a frame boundary. |
| [`setShadowAppearance`](class/set-shadow-appearance.md)`(settings: ShadowAppearance)` | `ScalabilityResult` | Override the project's shadow filter, contact hardening, bias and distance fade for this session, over the Scene's. Quality presets leave them; Reset Scalability To Defaults returns to the Scene's or the project's. |
| [`setLightingQuality`](class/set-lighting-quality.md)`(settings: LightingQuality)` | `ScalabilityResult` | Choose automatic or explicit local-light admission within the current quality tier. |
| [`setTextureQuality`](class/set-texture-quality.md)`(settings: TextureQuality)` | `ScalabilityResult` | Set texture LOD bias, anisotropy and the managed byte budget. Device anisotropy limits appear in effective readback. |
| [`setGeometryQuality`](class/set-geometry-quality.md)`(settings: GeometryQuality)` | `ScalabilityResult` | Enable automatic Model LOD, scale the distance at which simplified levels take over, and cap what Mirrors draw live. Applies without reloading models. |
| [`setWaterQuality`](class/set-water-quality.md)`(settings: WaterQuality)` | `ScalabilityResult` | Cap render-only water cost: shading detail, mesh density, contact resolution, refraction, reflections and FFT detail. Buoyancy and surface queries are unchanged. Device limits appear in effective readback. |
| [`setPostProcessingQuality`](class/set-post-processing-quality.md)`(settings: PostProcessingQuality)` | `ScalabilityResult` | Scale passes that opt into scalable resolution and set the Anti-Aliasing Quality. Artistic effect enablement and the Anti-Aliasing Method remain independent. |
| [`setRenderingEffects`](class/set-rendering-effects.md)`(settings: RenderEffects)` | `ScalabilityResult` | Configure the supported color pipeline, tone mapping, exposure, bloom and vignette for this session. |
| [`setCelShading`](class/set-cel-shading.md)`(settings: CelShading)` | `ScalabilityResult` | Change CEL banding, specular, light mixing and outlines without changing project defaults. |
| [`setCelOutlines`](class/set-cel-outlines.md)`(enabled?: Bool, color?: Color, width?: Float)` | `ScalabilityResult` | Set strictly occluded global CEL outlines. Component styles and editor selection remain independent. |
| [`setEnvironmentLighting`](class/set-environment-lighting.md)`(settings: EnvironmentLighting)` | `ScalabilityResult` | Change IBL enablement, intensity, orientation and CEL strength. Environment assets remain authored scene data. |
| [`resetScalabilityToDefaults`](class/reset-scalability-to-defaults.md)`()` | `ScalabilityResult` | Return to the values the session started with: the project's rendering settings (its Anti-Aliasing Method among them) with this device's Scalability in the editor, the values baked at packaging in a packaged game. Scene overrides apply again. Persistent player preferences are separate. |

## Scene

| Function | Returns | Description |
| --- | --- | --- |
| [`changeScene`](class/change-scene.md)`(scene: Asset<Scene>)` | `void` | Leaves the current Scene and loads another. |
| [`registerScenePostProcessing`](class/register-scene-post-processing.md)`(material: Asset<Material>)` | `MaterialObject` | Adds a post-process Material after the current Scene's post-process passes and returns the new pass's Material Object. |
| [`unregisterScenePostProcessing`](class/unregister-scene-post-processing.md)`(material: Asset<Material>)` | `void` | Removes the first of the current Scene's post-process passes that uses a Material. |
| [`getTargetSceneName`](class/get-target-scene-name.md)`(target: SceneStreamingActor)` | `String` | Returns the target Scene asset name of this Scene Streaming Actor. Also `this.getTargetSceneName()` in Code classes of SceneStreamingActor. |
| [`loadSceneAsync`](class/load-scene-async.md)`(target: SceneStreamingActor)` | `void` | Starts loading this scene instance while game simulation and the Then pin continue. Also `this.loadSceneAsync()` in Code classes of SceneStreamingActor. |
| [`unloadSceneAsync`](class/unload-scene-async.md)`(target: SceneStreamingActor)` | `void` | Starts unloading only this scene instance while game simulation and the Then pin continue. Also `this.unloadSceneAsync()` in Code classes of SceneStreamingActor. |
| [`loadSceneBlocking`](class/load-scene-blocking.md)`(target: SceneStreamingActor)` | `Promise<void>` | Pauses game simulation until this scene instance is fully ready, then executes Then. Waits: use `await`. Also `this.loadSceneBlocking()` in Code classes of SceneStreamingActor. |
| [`unloadSceneBlocking`](class/unload-scene-blocking.md)`(target: SceneStreamingActor)` | `Promise<void>` | Pauses game simulation until this scene instance is unloaded, then executes Then. Waits: use `await`. Also `this.unloadSceneBlocking()` in Code classes of SceneStreamingActor. |
| [`isSceneLoaded`](class/is-scene-loaded.md)`(target: SceneStreamingActor)` | `Bool` | True only after all runtime actors and render resources for this scene instance are ready. Also `this.isSceneLoaded()` in Code classes of SceneStreamingActor. |
| [`getSceneLoadProgress`](class/get-scene-load-progress.md)`(target: SceneStreamingActor)` | `Float` | Loading progress from 0 to 1. Fully loaded is 1; unloaded is 0. Also `this.getSceneLoadProgress()` in Code classes of SceneStreamingActor. |
| [`getSceneState`](class/get-scene-state.md)`(target: SceneStreamingActor)` | `SceneStreamingState` | Returns this instance's Scene Streaming State: Unloaded, Loading, Loaded, or Unloading. Also `this.getSceneState()` in Code classes of SceneStreamingActor. |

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
| [`removeSceneLayer`](class/remove-scene-layer.md)`(layer: SceneLayer)` | `void` | Removes a Scene Layer and all of its actors. |
| [`clearSceneLayer`](class/clear-scene-layer.md)`()` | `void` | Removes every Scene Layer and its actors. |
| [`registerSceneLayerPostProcessing`](class/register-scene-layer-post-processing.md)`(material: Asset<Material>)` | `MaterialObject` | Adds a post-process Material after the passes every Scene Layer shares and returns the new pass's Material Object. |
| [`unregisterSceneLayerPostProcessing`](class/unregister-scene-layer-post-processing.md)`(material: Asset<Material>)` | `void` | Removes the first pass that uses a Material from the post-processing every Scene Layer shares. |
| [`getOwningSceneLayer`](class/get-owning-scene-layer.md)`(actor?: Actor)` | `SceneLayer` | Returns the Scene Layer an actor belongs to. Also `this.getOwningSceneLayer()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorZOrder`](class/get-actor-z-order.md)`(actor?: Actor)` | `Int` | The actor's draw order in a 2D view. Higher draws in front. Also `this.getActorZOrder()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorZOrder`](class/set-actor-z-order.md)`(actor?: Actor, zOrder: Int)` | `void` | Sets the actor's draw order in a 2D view. Higher draws in front. Also `this.setActorZOrder()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getSceneLayerZOrder`](class/get-scene-layer-z-order.md)`(layer: SceneLayer)` | `Int` | The layer's order among the Scene Layers. Higher draws in front. |
| [`setSceneLayerZOrder`](class/set-scene-layer-z-order.md)`(layer: SceneLayer, zOrder: Int)` | `void` | Reorders the layer among the Scene Layers, with its pointer and focus order. |
| [`getLayoutSlot`](class/get-layout-slot.md)`(target?: Object)` | `{ horizontalAlignment: String, verticalAlignment: String, margin: Vector4, size: String, fillWeight: Float, fillEmptySpace: Bool, row: Int, column: Int, rowSpan: Int, columnSpan: Int }` | Returns the slot that places a Scene Layer actor or 2D component in its parent. Also `this.getLayoutSlot()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotAlignment`](class/set-slot-alignment.md)`(target?: Object, horizontalAlignment: String, verticalAlignment: String)` | `void` | Sets where a Scene Layer actor or 2D component sits in the cell its parent gives it. Also `this.setSlotAlignment()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotMargin`](class/set-slot-margin.md)`(target?: Object, margin: Vector4)` | `void` | Sets the space a Scene Layer actor or 2D component keeps from the edges of its cell. Also `this.setSlotMargin()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotSize`](class/set-slot-size.md)`(target?: Object, size: String, fillWeight: Float)` | `void` | Sets whether a Scene Layer actor or 2D component in a stack takes its own size or a share of the space left. Also `this.setSlotSize()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotFillEmptySpace`](class/set-slot-fill-empty-space.md)`(target?: Object, fillEmptySpace: Bool)` | `void` | Sets whether a Scene Layer actor or 2D component in a Wrap Box takes a share of the space left on its line. Also `this.setSlotFillEmptySpace()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSlotCell`](class/set-slot-cell.md)`(target?: Object, row: Int, column: Int, rowSpan: Int, columnSpan: Int)` | `void` | Sets the grid cell a Scene Layer actor or 2D component takes, and how many rows and columns it covers. Also `this.setSlotCell()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`getLayoutContainer`](class/get-layout-container.md)`(target?: Object)` | `{ padding: Vector4, sizeToContent: Bool, clipping: String }` | Returns the padding a Scene Layer actor or 2D component keeps around its children, whether it sizes itself to them and how it clips them. Also `this.getLayoutContainer()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setContainerPadding`](class/set-container-padding.md)`(target?: Object, padding: Vector4)` | `void` | Sets the space a Scene Layer actor or 2D component keeps between its edges and its children. Also `this.setContainerPadding()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSizeToContent`](class/set-size-to-content.md)`(target?: Object, sizeToContent: Bool)` | `void` | Turns Size To Content on or off for a Scene Layer panel, button, texture or material. Also `this.setSizeToContent()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setClipping`](class/set-clipping.md)`(target?: Object, clipping: String)` | `void` | Sets whether a Scene Layer container draws its children outside its rectangle. Also `this.setClipping()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`getSizeLimits`](class/get-size-limits.md)`(target?: Object)` | `{ minWidth: Float, maxWidth: Float, minHeight: Float, maxHeight: Float }` | Returns the smallest and largest size a Scene Layer actor or 2D component may take. Also `this.getSizeLimits()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`setSizeLimits`](class/set-size-limits.md)`(target?: Object, minWidth: Float, maxWidth: Float, minHeight: Float, maxHeight: Float)` | `void` | Sets the smallest and largest size a Scene Layer actor or 2D component may take. Also `this.setSizeLimits()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |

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
| [`split`](class/split.md)`(value: String, separator: String)` | `String[]` | The parts of the string between each Separator. |
| [`join`](class/join.md)`(array: String[], separator: String)` | `String` | The items as one string, with Separator between them. |
| [`substring`](class/substring.md)`(value: String, start: Int, end: Int)` | `String` | Characters from Start up to, not including, End. |
| [`trim`](class/trim.md)`(value: String)` | `String` | Removes spaces and other whitespace from both ends of a string. |
| [`toLower`](class/to-lower.md)`(value: String)` | `String` | Converts every letter in a string to lower case. |
| [`toUpper`](class/to-upper.md)`(value: String)` | `String` | Converts every letter in a string to upper case. |
| [`parseInt`](class/parse-int.md)`(value: String)` | `{ out: Int, success: Bool }` | Converts text such as 42 into an Integer and reports whether it worked. |
| [`parseFloat`](class/parse-float.md)`(value: String)` | `{ out: Float, success: Bool }` | Converts text such as 3.5 into a Float and reports whether it worked. |
| [`findSubstring`](class/find-substring.md)`(searchIn: String, substring: String, searchFromEnd?: Bool)` | `Int` | Where Substring first starts in Search In, counting from 0, or -1 when it is not there. Search From End finds the last one. |
| [`reverseString`](class/reverse-string.md)`(string: String)` | `String` | String with its characters in the opposite order. |
| [`isStringEmpty`](class/is-string-empty.md)`(string: String)` | `Bool` | True when String has no characters. |
| [`padLeft`](class/pad-left.md)`(string: String, length?: Int, padCharacter?: String)` | `String` | String with Pad Character added before it until it is Length characters long. A longer String is unchanged. |
| [`padRight`](class/pad-right.md)`(string: String, length?: Int, padCharacter?: String)` | `String` | String with Pad Character added after it until it is Length characters long. A longer String is unchanged. |
| [`formatFloat`](class/format-float.md)`(value: Float, decimals?: Int)` | `String` | Value as text with exactly Decimals digits after the point, rounded. |

## System

| Function | Returns | Description |
| --- | --- | --- |
| [`getPlatform`](class/get-platform.md)`()` | `Platform` | Returns the operating system of the device the game runs on. |
| [`isTouchDevice`](class/is-touch-device.md)`()` | `Bool` | Returns true when the device has a touch screen. |
| [`isInEditor`](class/is-in-editor.md)`()` | `Bool` | Returns true while the game runs inside the editor, in Play or Simulate. |
| [`isDevelopmentBuild`](class/is-development-build.md)`()` | `Bool` | Returns true unless the game is a release export, where Development Only nodes are left out. |
| [`getViewportSize`](class/get-viewport-size.md)`()` | `{ size: Vector2, aspectRatio: Float }` | Returns the size of the game view in pixels and its aspect ratio. |
| [`getLocale`](class/get-locale.md)`()` | `{ locale: String, language: String }` | Returns the player's locale, such as en-US, and its language, such as en. |
| [`newGuid`](class/new-guid.md)`()` | `String` | Returns a new random identifier, different every time the node runs. |
| [`copyToClipboard`](class/copy-to-clipboard.md)`(text?: String)` | `void` | Asks the device to copy text to the clipboard. The browser may refuse without a recent tap or click. |
| [`openUrl`](class/open-url.md)`(url?: String)` | `void` | Opens a web address in a new browser tab. Only http and https addresses open; the browser may block it without a recent tap or click. Needs a trusted project. |
| [`setGamePaused`](class/set-game-paused.md)`(paused?: Bool)` | `void` | Pauses or resumes the game from the next step. While paused, only the Game Instance, actors and Scene Layers with Tick On Pause keep ticking. |
| [`isGamePaused`](class/is-game-paused.md)`()` | `Bool` | Returns true while the game is paused by Set Game Paused. |
| [`quitGame`](class/quit-game.md)`()` | `void` | Ends the game after the current step: Play stops in the editor, and an exported game stops. |

## Tags

| Function | Returns | Description |
| --- | --- | --- |
| [`getActorTags`](class/get-actor-tags.md)`(target?: Actor)` | `TagContainer` | Returns the actor's Tags: its Class's Tags, the placed actor's own, or what scripts set since. Also `this.getActorTags()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`actorHasTag`](class/actor-has-tag.md)`(target?: Actor, tag?: Tag, exactMatch?: Bool)` | `Bool` | True when one of the actor's Tags is Tag or, unless Exact Match is on, a child of it. Also `this.actorHasTag()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addActorTag`](class/add-actor-tag.md)`(target?: Actor, tag?: Tag)` | `void` | Gives the actor Tag for the rest of its life, unless removed. Also `this.addActorTag()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`removeActorTag`](class/remove-actor-tag.md)`(target?: Actor, tag?: Tag)` | `void` | Takes Tag off the actor; its child Tags stay. Also `this.removeActorTag()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getAllActorsWithTag`](class/get-all-actors-with-tag.md)`(tag?: Tag, exactMatch?: Bool)` | `Actor[]` | Returns every actor with Tag or, unless Exact Match is on, a child of it, in spawn order. |
| [`makeTag`](class/make-tag.md)`(tag?: Tag)` | `Tag` | A Tag selected from the project registry. |
| [`makeTagContainer`](class/make-tagcontainer.md)`(tags?: TagContainer)` | `TagContainer` | A collection of explicitly selected Tags. |
| [`makeTagContainerFromArray`](class/make-tagcontainer-from-array.md)`(tags?: Tag[])` | `TagContainer` | Returns a TagContainer built from an array of Tags. |
| [`getTags`](class/get-tags.md)`(container?: TagContainer)` | `Tag[]` | Returns the Tags held in a TagContainer as an array. |
| [`equalTag`](class/equal-tag.md)`(a?: Tag, b?: Tag)` | `Bool` | Returns true when two Tags are the same Tag. |
| [`notEqualTag`](class/not-equal-tag.md)`(a?: Tag, b?: Tag)` | `Bool` | Returns true when two Tags are different Tags. |
| [`matchesTag`](class/matches-tag.md)`(tag?: Tag, query?: Tag, exactMatch?: Bool)` | `Bool` | A child Tag matches its parent categories unless Exact Match is enabled. |
| [`isValidTag`](class/is-valid-tag.md)`(tag?: Tag)` | `Bool` | Returns true when a Tag exists in the project's Tags. |
| [`toStringTag`](class/to-string-tag.md)`(tag?: Tag)` | `String` | Returns the full dotted path of a Tag as text. |
| [`hasTag`](class/has-tag.md)`(container?: TagContainer, tag?: Tag, exactMatch?: Bool)` | `Bool` | True for the Tag or one of its children. |
| [`hasAnyTags`](class/has-any-tags.md)`(container?: TagContainer, queries?: TagContainer, exactMatch?: Bool)` | `Bool` | True when at least one query Tag matches; empty queries return false. |
| [`hasAllTags`](class/has-all-tags.md)`(container?: TagContainer, queries?: TagContainer, exactMatch?: Bool)` | `Bool` | True when every query Tag matches; empty queries return true. |
| [`addTag`](class/add-tag.md)`(container?: TagContainer, tag?: Tag)` | `TagContainer` | Adds a unique Tag in a new container. Assign the result to retain the change. |
| [`removeTag`](class/remove-tag.md)`(container?: TagContainer, tag?: Tag)` | `TagContainer` | Removes an explicit Tag in a new container. Assign the result to retain the change. |
| [`clearTagContainer`](class/clear-tagcontainer.md)`(container?: TagContainer)` | `TagContainer` | Returns a new, empty TagContainer, whatever the input holds. |
| [`getTagCount`](class/get-tag-count.md)`(container?: TagContainer)` | `Int` | Returns how many Tags a TagContainer holds. |
| [`isTagContainerEmpty`](class/is-tagcontainer-empty.md)`(container?: TagContainer)` | `Bool` | Returns true when a TagContainer holds no Tags. |
| [`equalTagContainer`](class/equal-tagcontainer.md)`(a?: TagContainer, b?: TagContainer)` | `Bool` | Returns true when two TagContainers hold exactly the same Tags. |
| [`unionTags`](class/union-tags.md)`(a?: TagContainer, b?: TagContainer)` | `TagContainer` | Tags in either container. |
| [`intersectTags`](class/intersect-tags.md)`(a?: TagContainer, b?: TagContainer)` | `TagContainer` | Tags in both containers. |
| [`differenceTags`](class/difference-tags.md)`(a?: TagContainer, b?: TagContainer)` | `TagContainer` | Tags of the first that are not in the second. |

## Time

| Function | Returns | Description |
| --- | --- | --- |
| [`getDeltaSeconds`](class/get-delta-seconds.md)`()` | `Float` | Returns the time since the previous frame in seconds, scaled by time dilation. |
| [`getCurrentFrameCount`](class/get-current-frame-count.md)`()` | `Int` | Returns how many logic frames the game has finished since Play started. |
| [`getTimeNow`](class/get-time-now.md)`()` | `Time` | Returns the current time of day in UTC as a Time structure of Hour, Minute, Second and Millisecond. |
| [`getDateNow`](class/get-date-now.md)`()` | `Date` | Returns today's date in UTC as a Date structure of Year, Month, Day, Day Of Week and Day Of Year. |
| [`getLocalTimeNow`](class/get-local-time-now.md)`()` | `Time` | Returns the current time of day in the device's time zone as a Time structure. |
| [`getLocalDateNow`](class/get-local-date-now.md)`()` | `Date` | Returns today's date in the device's time zone as a Date structure. |
| [`getTimeDilation`](class/get-time-dilation.md)`()` | `Float` | Returns how fast game time runs: 1 is normal speed, 0.5 half speed. |
| [`setTimeDilation`](class/set-time-dilation.md)`(timeDilation?: Float)` | `void` | Sets how fast game time runs, from 0 (frozen) to 8, starting with the next step. |
| [`getGameTimeInSeconds`](class/get-game-time-in-seconds.md)`()` | `Float` | Returns the game time since Play started, in seconds, scaled by time dilation. |
| [`getRealTimeInSeconds`](class/get-real-time-in-seconds.md)`()` | `Float` | Returns the time since Play started, in seconds, ignoring time dilation. |
| [`getTimeInMilliseconds`](class/get-time-in-milliseconds.md)`()` | `Float` | Returns the current Unix time: milliseconds since 1 January 1970 UTC. |

## Timeline

| Function | Returns | Description |
| --- | --- | --- |
| [`playTimelineClip`](class/play-timeline-clip.md)`(target: TimelineClip)` | `void` | Plays the clip forwards from where it is. A Once clip at its end starts over. |
| [`playTimelineClipFromStart`](class/play-timeline-clip-from-start.md)`(target: TimelineClip)` | `void` | Plays the clip forwards from its start. |
| [`reverseTimelineClip`](class/reverse-timeline-clip.md)`(target: TimelineClip)` | `void` | Plays the clip backwards from where it is. A Once clip at its start starts over from the end. |
| [`pauseTimelineClip`](class/pause-timeline-clip.md)`(target: TimelineClip)` | `void` | Stops the clip where it is. |
| [`stopTimelineClip`](class/stop-timeline-clip.md)`(target: TimelineClip)` | `void` | Stops the clip and returns it to the start, or to the end while it plays in reverse. |
| [`setTimelineClipPosition`](class/set-timeline-clip-position.md)`(target: TimelineClip, time?: Float, fireEvents?: Bool)` | `void` | Moves the clip to Time, in seconds, and applies its values there. With Fire Events, the event keys it passes over fire. |
| [`setTimelineClipPlayRate`](class/set-timeline-clip-play-rate.md)`(target: TimelineClip, playRate?: Float)` | `void` | Sets how fast the clip plays: 1 is its authored speed in seconds. A negative rate counts as 0; use Reverse to play backwards. |
| [`setTimelineClipLoopMode`](class/set-timeline-clip-loop-mode.md)`(target: TimelineClip, loopMode?: TimelineLoopMode)` | `void` | Sets whether the clip stops at its end, starts over or turns around. |
| [`getTimelineClipPosition`](class/get-timeline-clip-position.md)`(target: TimelineClip)` | `Float` | Returns where the clip is, in seconds. |
| [`getTimelineClipLength`](class/get-timeline-clip-length.md)`(target: TimelineClip)` | `Float` | Returns the clip's Length, in seconds. |
| [`getTimelineClipPlayRate`](class/get-timeline-clip-play-rate.md)`(target: TimelineClip)` | `Float` | Returns the clip's current Play Rate. |
| [`isTimelineClipPlaying`](class/is-timeline-clip-playing.md)`(target: TimelineClip)` | `Bool` | Returns true while the clip plays, forwards or in reverse. |
| [`isTimelineClipReversed`](class/is-timeline-clip-reversed.md)`(target: TimelineClip)` | `Bool` | Returns true when the clip plays, or last played, in reverse. |
| [`getLoadedTimelineClips`](class/get-loaded-timeline-clips.md)`(target: Timeline)` | `TimelineClip[]` | Every loaded scene clip of the Timeline's asset: the main Scene's first, then the Scene Layer copies' in the order they were created. |
| [`unbindAllTimelineProxies`](class/unbind-all-timeline-proxies.md)`(target: TimelineClip)` | `void` | Clears every proxy of a Timeline Clip asset instance. |

## Timers

| Function | Returns | Description |
| --- | --- | --- |
| [`delay`](class/delay.md)`(duration: Float)` | `Promise<void>` | Continues after Duration seconds of game time. Waits: use `await`. |
| [`retriggerableDelay`](class/retriggerable-delay.md)`(duration: Float)` | `Promise<void>` | Delay that starts over each time it is called. Waits: use `await`. |
| [`delayOneTick`](class/delay-one-tick.md)`()` | `Promise<void>` | Continues on the next frame. Waits: use `await`. |
| [`clearTimerByHandle`](class/clear-timer-by-handle.md)`(handle: TimerHandle)` | `void` | Stops the timer; it will not run its event again. |
| [`pauseTimerByHandle`](class/pause-timer-by-handle.md)`(handle: TimerHandle)` | `void` | Holds the timer where it is until Unpause Timer By Handle. |
| [`unpauseTimerByHandle`](class/unpause-timer-by-handle.md)`(handle: TimerHandle)` | `void` | Lets a paused timer count on from where it stopped. |
| [`isTimerActiveByHandle`](class/is-timer-active-by-handle.md)`(handle: TimerHandle)` | `Bool` | True while the timer exists and is not paused. |
| [`isTimerPausedByHandle`](class/is-timer-paused-by-handle.md)`(handle: TimerHandle)` | `Bool` | True while the timer exists and is paused. |
| [`doesTimerExistByHandle`](class/does-timer-exist-by-handle.md)`(handle: TimerHandle)` | `Bool` | True until the timer is cleared, its owner is destroyed or, when not looping, it has run. |
| [`getTimerRemainingTimeByHandle`](class/get-timer-remaining-time-by-handle.md)`(handle: TimerHandle)` | `Float` | Seconds until the timer runs its event, or -1 when there is no timer. |
| [`getTimerElapsedTimeByHandle`](class/get-timer-elapsed-time-by-handle.md)`(handle: TimerHandle)` | `Float` | Seconds since the timer last ran or started, or -1 when there is no timer. |

## Transform

| Function | Returns | Description |
| --- | --- | --- |
| [`getActorLocation`](class/get-actor-location.md)`(target?: Actor)` | `Vector3` | Returns an actor's location as a vector. Also `this.getActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorLocation`](class/set-actor-location.md)`(target?: Actor, location: Vector3)` | `void` | Moves an actor to a new location. Also `this.setActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorRotation`](class/get-actor-rotation.md)`(target?: Actor)` | `Rotator` | Returns an actor's rotation as a rotator in degrees. Also `this.getActorRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorRotation`](class/set-actor-rotation.md)`(target?: Actor, rotation: Rotator)` | `void` | Sets an actor's rotation from pitch, yaw and roll angles in degrees. Also `this.setActorRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorScale`](class/get-actor-scale.md)`(target?: Actor)` | `Vector3` | Returns an actor's scale on each axis as a vector. Also `this.getActorScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorScale`](class/set-actor-scale.md)`(target?: Actor, scale: Vector3)` | `void` | Sets the scale of an actor on each axis. Also `this.setActorScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorTransform`](class/get-actor-transform.md)`(target?: Actor)` | `Transform` | Returns an actor's location, rotation and scale as one transform. Also `this.getActorTransform()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`setActorTransform`](class/set-actor-transform.md)`(target?: Actor, transform: Transform)` | `void` | Sets an actor's location, rotation and scale from one transform. Also `this.setActorTransform()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorForwardVector`](class/get-actor-forward-vector.md)`(target?: Actor)` | `Vector3` | Returns the direction an actor faces, as a unit vector along its forward axis. Also `this.getActorForwardVector()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorRightVector`](class/get-actor-right-vector.md)`(target?: Actor)` | `Vector3` | Returns the direction to an actor's right, as a unit vector along its right axis. Also `this.getActorRightVector()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`getActorUpVector`](class/get-actor-up-vector.md)`(target?: Actor)` | `Vector3` | Returns the direction above an actor, as a unit vector along its up axis. Also `this.getActorUpVector()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addActorWorldOffset`](class/add-actor-world-offset.md)`(target?: Actor, offset: Vector3)` | `void` | Moves an actor by adding an offset to its current location. Also `this.addActorWorldOffset()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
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
| [`addActorLocalOffset`](class/add-actor-local-offset.md)`(target?: Actor, deltaLocation?: Vector3)` | `void` | Moves the actor along its own axes, as its rotation turns them; its scale does not stretch the move. Also `this.addActorLocalOffset()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addActorLocalRotation`](class/add-actor-local-rotation.md)`(target?: Actor, deltaRotation?: Rotator)` | `void` | Turns the actor about its own axes. Also `this.addActorLocalRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`addActorWorldRotation`](class/add-actor-world-rotation.md)`(target?: Actor, deltaRotation?: Rotator)` | `void` | Turns the actor about the world's axes. Also `this.addActorWorldRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`teleport`](class/teleport.md)`(target?: Actor, destLocation?: Vector3, destRotation?: Rotator, resetVelocity?: Bool)` | `void` | Moves and turns the actor at once, without sweeping through what lies between. Also `this.teleport()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`makeTransform`](class/make-transform.md)`(location: Vector3, rotation: Rotator, scale?: Vector3)` | `Transform` | Builds a transform from a location, a rotation and an optional scale. |
| [`breakTransform`](class/break-transform.md)`(value: Transform)` | `{ location: Vector3, rotation: Rotator, scale: Vector3 }` | Splits a transform into its location, rotation and scale. |

## Tween

| Function | Returns | Description |
| --- | --- | --- |
| [`tweenActorLocation`](class/tween-actor-location.md)`(target?: Actor, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`tweenActorRotation`](class/tween-actor-rotation.md)`(target?: Actor, a?: Rotator, b?: Rotator, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenActorRotation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`tweenActorScale`](class/tween-actor-scale.md)`(target?: Actor, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenActorScale()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`tweenActorTransform`](class/tween-actor-transform.md)`(target?: Actor, a?: Transform, b?: Transform, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenActorTransform()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher and SceneStreamingActor. |
| [`tweenComponentLocation`](class/tween-component-location.md)`(target: ActorComponent, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenComponentLocation()` in Code classes of ActorComponent. |
| [`tweenComponentRotation`](class/tween-component-rotation.md)`(target: ActorComponent, a?: Rotator, b?: Rotator, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenComponentRotation()` in Code classes of ActorComponent. |
| [`tweenComponentScale`](class/tween-component-scale.md)`(target: ActorComponent, a?: Vector3, b?: Vector3, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenComponentScale()` in Code classes of ActorComponent. |
| [`tweenComponentTransform`](class/tween-component-transform.md)`(target: ActorComponent, a?: Transform, b?: Transform, duration?: Float, curve?: EasingCurve, space?: TweenSpace)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenComponentTransform()` in Code classes of ActorComponent. |
| [`tween2dOpacity`](class/tween-2d-opacity.md)`(target: ActorComponent, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tween2dOpacity()` in Code classes of ActorComponent. |
| [`tween2dTint`](class/tween-2d-tint.md)`(target: ActorComponent, a?: Color, b?: Color, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tween2dTint()` in Code classes of ActorComponent. |
| [`tweenAnchorOffset`](class/tween-anchor-offset.md)`(target: 2DAnchorComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. |
| [`tweenScrollOffset`](class/tween-scroll-offset.md)`(target: 2DScrollBoxComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. |
| [`tweenLayoutSize`](class/tween-layout-size.md)`(target: ActorComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenLayoutSize()` in Code classes of ActorComponent. |
| [`tweenTextFontSize`](class/tween-text-font-size.md)`(target: ActorComponent, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenTextFontSize()` in Code classes of ActorComponent. |
| [`tweenTextColor`](class/tween-text-color.md)`(target: ActorComponent, a?: Color, b?: Color, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenTextColor()` in Code classes of ActorComponent. |
| [`tweenTextOutline`](class/tween-text-outline.md)`(target: ActorComponent, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenTextOutline()` in Code classes of ActorComponent. |
| [`tweenTextOutlineColor`](class/tween-text-outline-color.md)`(target: ActorComponent, a?: Color, b?: Color, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenTextOutlineColor()` in Code classes of ActorComponent. |
| [`tweenTextWrapSize`](class/tween-text-wrap-size.md)`(target: ActorComponent, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenTextWrapSize()` in Code classes of ActorComponent. |
| [`tweenRenderTransformTranslation`](class/tween-render-transform-translation.md)`(target?: Object, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenRenderTransformTranslation()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenRenderTransformRotation`](class/tween-render-transform-rotation.md)`(target?: Object, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenRenderTransformRotation()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenRenderTransformScale`](class/tween-render-transform-scale.md)`(target?: Object, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenRenderTransformScale()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenRenderTransformShear`](class/tween-render-transform-shear.md)`(target?: Object, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. Also `this.tweenRenderTransformShear()` in Code classes of SceneLayerActor, SceneLayerActorSwitcher and ActorComponent. |
| [`tweenLayerCameraLocation`](class/tween-layer-camera-location.md)`(target: LayerCamera, a?: Vector2, b?: Vector2, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. |
| [`tweenLayerCameraRotation`](class/tween-layer-camera-rotation.md)`(target: LayerCamera, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. |
| [`tweenLayerCameraZoom`](class/tween-layer-camera-zoom.md)`(target: LayerCamera, a?: Float, b?: Float, duration?: Float, curve?: EasingCurve)` | `Promise<void>` | Interpolates the target property from A to B over Duration seconds. Completed runs only after reaching B. Waits: use `await`. |

## Vector

| Function | Returns | Description |
| --- | --- | --- |
| [`dotVector3`](class/dot-vector3.md)`(a: Vector3, b: Vector3)` | `Float` | Dot product. |
| [`crossVector3`](class/cross-vector3.md)`(a: Vector3, b: Vector3)` | `Vector3` | Cross product: a vector at right angles to both. |
| [`lengthVector3`](class/length-vector3.md)`(v: Vector3)` | `Float` | Returns the length of a vector. |
| [`lengthSquaredVector3`](class/length-squared-vector3.md)`(v: Vector3)` | `Float` | Length without the square root. Cheaper to compare. |
| [`normalizeVector3`](class/normalize-vector3.md)`(v: Vector3)` | `Vector3` | Same direction, length 1. Zero stays zero. |
| [`distanceVector3`](class/distance-vector3.md)`(a: Vector3, b: Vector3)` | `Float` | Returns the distance between two points. |
| [`lerpVector3`](class/lerp-vector3.md)`(a: Vector3, b: Vector3, alpha: Float)` | `Vector3` | Blends between two vectors using a factor from 0 to 1. |
| [`dotVector2`](class/dot-vector2.md)`(a: Vector2, b: Vector2)` | `Float` | Dot product. |
| [`lengthVector2`](class/length-vector2.md)`(v: Vector2)` | `Float` | Returns the length of a vector. |
| [`lengthSquaredVector2`](class/length-squared-vector2.md)`(v: Vector2)` | `Float` | Length without the square root. Cheaper to compare. |
| [`normalizeVector2`](class/normalize-vector2.md)`(v: Vector2)` | `Vector2` | Same direction, length 1. Zero stays zero. |
| [`distanceVector2`](class/distance-vector2.md)`(a: Vector2, b: Vector2)` | `Float` | Returns the distance between two points. |
| [`lerpVector2`](class/lerp-vector2.md)`(a: Vector2, b: Vector2, alpha: Float)` | `Vector2` | Blends between two vectors using a factor from 0 to 1. |
| [`dotVector4`](class/dot-vector4.md)`(a: Vector4, b: Vector4)` | `Float` | Dot product. |
| [`lengthVector4`](class/length-vector4.md)`(v: Vector4)` | `Float` | Returns the length of a vector. |
| [`lengthSquaredVector4`](class/length-squared-vector4.md)`(v: Vector4)` | `Float` | Length without the square root. Cheaper to compare. |
| [`normalizeVector4`](class/normalize-vector4.md)`(v: Vector4)` | `Vector4` | Same direction, length 1. Zero stays zero. |
| [`distanceVector4`](class/distance-vector4.md)`(a: Vector4, b: Vector4)` | `Float` | Returns the distance between two Vector4 values. |
| [`lerpVector4`](class/lerp-vector4.md)`(a: Vector4, b: Vector4, alpha: Float)` | `Vector4` | Blends between two vectors using a factor from 0 to 1. |
| [`interpToVector3`](class/interp-to-vector3.md)`(current: Vector3, target: Vector3, deltaTime: Float, interpSpeed?: Float)` | `Vector3` | Moves Current toward Target by a share of the remaining distance each call, so it slows as it arrives. Interp Speed 0 jumps to Target. |
| [`interpToConstantVector3`](class/interp-to-constant-vector3.md)`(current: Vector3, target: Vector3, deltaTime: Float, interpSpeed?: Float)` | `Vector3` | Moves Current straight toward Target by at most Interp Speed units per second. Interp Speed 0 jumps to Target. |
| [`getUnitDirection`](class/get-unit-direction.md)`(from: Vector3, to: Vector3)` | `Vector3` | The direction from From to To, one unit long. Zero when they are the same point. |
| [`angleBetweenVector3`](class/angle-between-vector3.md)`(a: Vector3, b: Vector3)` | `Float` | The angle between A and B in degrees, from 0 to 180. 0 when either is zero. |
| [`projectVector3OnToVector3`](class/project-vector3-on-to-vector3.md)`(vector: Vector3, target: Vector3)` | `Vector3` | The part of Vector that points along Target. Zero when Target is zero. |
| [`projectVector3OnToPlane`](class/project-vector3-on-to-plane.md)`(vector: Vector3, planeNormal: Vector3)` | `Vector3` | Vector with the part along Plane Normal removed, so it lies flat in the plane. Plane Normal need not be one unit long. |
| [`mirrorVector3ByNormal`](class/mirror-vector3-by-normal.md)`(vector: Vector3, normal: Vector3)` | `Vector3` | Vector bounced off a surface facing Normal, as a ball's velocity bounces off a wall. |
| [`clampVector3Size`](class/clamp-vector3-size.md)`(vector: Vector3, min?: Float, max?: Float)` | `Vector3` | Vector in the same direction, with its length kept between Min and Max. A zero vector stays zero. |
| [`nearlyEqualVector3`](class/nearly-equal-vector3.md)`(a: Vector3, b: Vector3, tolerance?: Float)` | `Bool` | True when every axis of A and B differs by no more than Tolerance. |
| [`nearlyEqualVector2`](class/nearly-equal-vector2.md)`(a: Vector2, b: Vector2, tolerance?: Float)` | `Bool` | True when every axis of A and B differs by no more than Tolerance. |
| [`interpToVector2`](class/interp-to-vector2.md)`(current: Vector2, target: Vector2, deltaTime: Float, interpSpeed?: Float)` | `Vector2` | Moves Current toward Target by a share of the remaining distance each call, so it slows as it arrives. Interp Speed 0 jumps to Target. |
| [`nearlyEqualVector4`](class/nearly-equal-vector4.md)`(a: Vector4, b: Vector4, tolerance?: Float)` | `Bool` | True when every axis of A and B differs by no more than Tolerance. |
| [`interpToVector4`](class/interp-to-vector4.md)`(current: Vector4, target: Vector4, deltaTime: Float, interpSpeed?: Float)` | `Vector4` | Moves Current toward Target by a share of the remaining distance each call, so it slows as it arrives. Interp Speed 0 jumps to Target. |
