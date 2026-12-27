# Behaviour Tree

Behaviour Tree and Blackboard documents, the deterministic evaluator, runtime task hosts, live editor state and the tree editor.

## Ownership

| Area | Source |
| --- | --- |
| Tree + Blackboard documents, parse/normalize, evaluator, abort matrix, validation, catalog, edit ops | [`packages/behaviour-tree/src/`](../../../packages/behaviour-tree/src/) (`evaluate.ts`, `validate.ts`, `builtins.ts`, `catalog.ts`, `edit.ts`, `serialize.ts`) |
| Structural validation fixtures | [`packages/behaviour-tree/fixtures/`](../../../packages/behaviour-tree/fixtures/) |
| Runtime host, task hosts, `btState`, debug trace | [`packages/runtime/src/behaviour-tree-runtime.ts`](../../../packages/runtime/src/behaviour-tree-runtime.ts), [`bt-blackboard.ts`](../../../packages/runtime/src/bt-blackboard.ts) |
| Editor selection and live state | [`apps/editor/src/context/behaviour-tree-editing-context.tsx`](../../../apps/editor/src/context/behaviour-tree-editing-context.tsx), [`apps/editor/src/services/graph-debug-store.ts`](../../../apps/editor/src/services/graph-debug-store.ts) |

## Boundaries

- `@haptic/behaviour-tree` imports only `@haptic/core`, `@haptic/scripting` (pin types, `Diagnostic`) and `d3-hierarchy`. No React, Babylon or Capacitor; the evaluator runs in the game worker.
- BT diagnostics come from `validateBehaviourTree`, called by the editor's live check and by every compile for canvas badges and Compiler Results ([when they show](scripting.md)), and by `behaviourTreePlayDiagnostics` (`apps/editor/src/services/`): over the closure's trees at every Play acquisition (`checkPlayContent`, outside the compiled scripts' cache, which a tree edit keeps; [content checks](scripting.md)) and over every tree for a whole-project compile (`collectPlayPreviewScripts` without `requiredGuids`), so a tree error blocks Play as a content error does. `exportProjectGameArtifact` (Packaging and Preview Build) runs it over the trees the game includes: an error fails the export, a warning joins its warnings. They do not run through the scripting `validateGraphs` hook. Rows carry the tree's asset path as `assetGuid` and its document id as `graphId`, and name nodes by `titleForBtClassId`. `bt.missing_key` (warning) names each empty `blackboardKey` field of a node, decorator or service.
- Undo goes through `applyAssetDocumentChange`.

## Tree IR

- Parent–child edges, not exec wires; sibling order is `children[]`. Decorators and services are attached rows on a node, not tree positions.
- Each node has one parent: the evaluator uses the first parent a depth-first walk reaches and drops back-references (`bt.multiple_parents`, `bt.cycle` diagnostics).
- Kinds: `selector`, `sequence`, `parallel`, `task`. Custom `BTComposite` subclasses are data: `kind` comes from ancestry (`kindForCatalogClassId`; bare `BTComposite` → sequence). There is no scripted composite VM.
- Default document: selector root → sequence → `bt.task.succeed`; a new Blackboard has no keys (an unparseable Blackboard payload opens as one, as an unparseable tree opens as the default tree). Files: `.bt.hasset`, `.blackboard.hasset`.
- `editorPositions` is optional editor data; runtime ignores it. A finished move writes positions and re-sorts siblings by X. Format (`GraphEditor.formatLayout` = `formatTreeLayout` with the document's `rootId` and stored child order) writes positions in `children[]` order, so the re-sort by X keeps `children[]` unchanged; with nothing or the root selected it lays out the whole tree, else the selected subtrees. Each finished move is its own undo step (no shared merge key).

## Evaluator rules

- Pure `(tree, previous, dtSeconds, options?) → BtEvalState` with an explicit `{ nodeId, childIndex }` stack (no recursion). Walk-derived indexes are cached per document object; replace documents instead of mutating them.
- Aborts follow Unreal: `self` fails an active branch when its condition is false; `lowerPriority` aborts a later selector child only when the observed result changes false → true and the higher branch is eligible. Observed results live in `nodeMemory` (`__obs:<decoratorId>`); a selector resumed under a Parallel passes its failed children again and keeps what it recorded, so a key set earlier in the same tick still aborts.
- A new execution gets fresh instance memory except `__cd:` cooldown keys. An empty stack at the start of an evaluate restarts from root. A node its own Loop restarts stays active, so it also keeps its `__loop:` counts and `__svc:` service timers; its descendants start fresh.
- Loop restarts with `dt = 0` inside the tick; an infinite Loop restarts at most once per tick. The node then waits on the stack as an unopened frame (under a Parallel, as a `running` result): a `lowerPriority` observer counts that frame as its selector's running lower branch, and aborting it notifies no task, since none is running. Cooldown counts from the next tick and survives restarts. TimeLimit fails a running node past `durationMs`.
- Blackboard Is Set reads undefined, null, false and a destroyed engine object (a non-plain object whose `destroyed` is true) as unset; the collector does not clear Blackboard values, so the evaluator reads the flag live. Plain data is set whatever its fields.
- Set Blackboard (task and service) writes a copy of an authored array or plain object, as Blackboard defaults are copied, so in-place edits stay in one evaluation.
- Parallel ticks every child each step, those after a nested Parallel that is still running included; nodes with `lastResults === "running"` stay active for TimeLimit, services, self-abort and task abort even off the stack.
- Services tick while their owner is active, at most once per tick; missed intervals are dropped. Random deviation uses `options.seed`. Missing `intervalMs` reads as 250 ms.
- Custom tasks go through `BtTaskHost.tick` / `abort`; unknown decorators through `BtDecoratorHost.evaluate` (no host → true); services through `BtServiceHost.tick`. Without a host, `HOST_TASKS` (move, rotate, play animation, play sound) stub-succeed so package tests stay Babylon-free.
- Abort and slot release (`releaseSlot`) end a running custom Task's Global Event registration, which holds its actor.
- Completion after abort or teardown is ignored, so a stale continuation cannot finish a restarted task.

## Runtime hosts

- `BehaviourTreeComponent` (`treeGuid`, `blackboardGuid` override). `BehaviourTreeRuntime.tick` visits only owners from the shared component owner index ([object-model.md](object-model.md)). Changing tree or blackboard aborts running tasks and restarts with fresh defaults; each evaluation copies array/object defaults. Missing tree → `bt.missing_tree` error, not while the actor's own Class load may still bring it (`RuntimeAssetPreloads.loading`), once per actor and reason (no tree, or the unloaded tree's guid); the message names the actor by display name and `assetGuid` is the asset holding the actor (Scene Layer, streamed Scene, or the main Scene for actors with scene provenance, else the spawning Class; `actorSourceAsset` in `runtime-composition-systems.ts`), which groups and opens the Session Report entry. `RuntimeDiagnostic` has no actor id, so opening it does not select the actor; a running tree switched to no tree or an unloaded one aborts its tasks the same way. A tree the source catalog already dropped has no nodes left to abort (no `stopNavAgent` or `onAbort`), but its Play Sound voices still stop and its evaluation and Play Animation ownership clear.
- Each slot's source record (component, tree and Blackboard guids) holds the evaluator options and task, decorator and service hosts its ticks reuse; `tickActor` writes the tick's actor and step into it before evaluating, so an abort reports the aborting tick's step. The evaluator keeps neither options nor hosts past a call. Service and task script calls still get fresh Blackboard accessors, which a latent script may keep.
- Get / Set Blackboard Value (`bt.component.*`, Class and Scene graphs; ctx `getBlackboardValue` / `hasBlackboardKey` / `setBlackboardValue` → `ScriptHostServices.behaviourTrees` → `BehaviourTreeRuntime.blackboardValue` / `setBlackboardValue`) read and write the slot's evaluation Blackboard in place, so the next tick's decorators, services and observer aborts see the value as if a task wrote it. Before the first tick Set creates the slot's evaluation from the Blackboard defaults (`tickActor` then adopts it), so Begin Play values reach the first tick; a source change still resets to defaults. Only the actor's evaluated (first) component counts. Found = the component's effective Blackboard declares the key; Value is None otherwise. Get's Value is a resolving wildcard typed by the pin it feeds (key types are known only at run time; Get Blackboard and Get Anim Graph Variable are boxed and cannot feed typed pins); Set's Value is boxed. Set checks the key exists and `blackboardValueFits` its type; a failure, no tree, an unloaded tree or no Blackboard writes nothing and records `bt.blackboard_value` (warning) once per actor, key and reason, with `actorSourceAsset` like `bt.missing_tree`. An empty Key is the compile warning `bt.blackboard_value_key`.
- Move to / Move to Blackboard Key drive the navigation crowd; abort calls `stopTask`, which leaves a walk that replaced the task's alone.
- Rotate to Face writes yaw only and teleports the physics body like script transform writes.
- Play Animation emits `animState` (`stateId: "bt.playAnimation"`) and suppresses the Animation Graph for that slot while owned; abort or slot release ends ownership.
- A built-in node's `asset` fields (`propertyFieldsForClassId`: Play Animation's `clipAssetGuid`, Play Sound's `audioAssetGuid`) are required dependencies of the tree (`collectAssetDependencyMetadata`), so they ship and load with it: the task reads its clip from the session's clip catalog the moment it runs. So are the Classes and assets that the values of its Set and Compare Blackboard nodes name (`holdsBlackboardValue`) and, of the Blackboard, those its defaults name: a key has no Loading to choose. A value is typed by its key, which the Blackboard's header lists (`headerMetaForSave`: name and type) for the dependency walk, Class renames, Enum member resets and the packaging checks. A tree saved before the Blackboard that gained the key counts any text that is a project Class or asset.
- Play Sound uses the shared `playSound` path with stable `voiceId` `bt:${actor.guid}:${node.id}` and omits `loop` (the Audio asset decides). The tree owns its voices; abort and actor removal stop them.
- Trace frames record stack, blackboard, results, node memory, `playAnimationOwned` and `playSoundVoiceIds` ([debugger.md](debugger.md#trace-recorder)).

## Live editor state

- The BT editor's live view belongs to the Simulation's graph debugger ([debugger.md](debugger.md#simulation-graph-debugging)): one followed `BehaviourTreeComponent`, chosen by the toolbar's **Debug Instance**. Nothing else shows live tree state, so a canvas cannot disagree with the Blackboard watch or with another instance.
- `btState` (with the component's `instanceId`) is the followed tree's status source and Blackboard watch. The runtime publishes it only for that component, once as the follow starts and then when the state changed, so exported players and unobserved sessions do no sanitizing or sending. The editor derives each node's status from it with `btNodeStatuses` (running for the stack, the running leaf and any `running` result, else the last result) and draws it through a per-node subscription, not a canvas rebuild.
- The same component reports each evaluation's touched nodes and links through the evaluation's `trace` option, which the canvas flashes. The two come from one `stepBehaviourTree` call per tick, so they cannot contradict.
- `stepBehaviourTree(tree, state, dt, options)` advances a state in place (stack, results, node memory, Blackboard, status, running leaf); `BehaviourTreeRuntime` keeps one state per slot and steps it each tick, starting from `initialBehaviourTreeState(defaults)`. `evaluateBehaviourTree` is the pure form: it copies the previous state (and `options.blackboard` in place of its Blackboard) and steps the copy. What the runtime publishes (`btState`, traces, the inspector) is a copy.
- Change detection compares a raw Blackboard copy (`copyBlackboard` / `sameBlackboard`): plain data by content, actors/components by identity. Traces read evaluation state directly, not `btState`.
- Console `behaviourtreedebug` is a separate debug-tier inspector with its own 5 Hz snapshots. All transported values are sanitized with the inspect formatter.

## Editor

- DockView kind `behaviour-tree`: Graph (primary, created first), Blackboard, Inspector, Compiler Results; Focus keeps Graph only.
- Root (`__protected`) has no parent pin and cannot be duplicated or deleted; Wrap in Sequence moves `__protected` to the wrapper.
- Inspector value rows follow the selected Blackboard key's `PinType`; changing the key writes that type's default. Blackboard keys are edited only in the Blackboard document.
