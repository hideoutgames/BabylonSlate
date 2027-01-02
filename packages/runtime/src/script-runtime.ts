import type { UserCommandDef } from "@haptic/debugger";
import { CODE_COMPONENT_CLASS_ID, resolveGameInstanceDefaults } from "@haptic/core";
import {
  GAME_SUBSYSTEM_CLASS_ID,
  SCENE_SUBSYSTEM_CLASS_ID,
  embeddedScriptParentOf,
  TICKABLE_OBJECT_INTERFACE_GUID,
  instantiableSubsystemClassIds,
  isCreatableObjectChain,
  isLockedEngineClassId,
  hydrateClassVariableValue,
  variableKey,
  type Actor,
  type EngineObject,
  type ClassKind,
  type GameSubsystemHooks,
  type LifecycleHooks,
  type SceneSubsystem,
  type SceneSubsystemHooks,
  type Subsystem,
  type TickContext,
  type World,
} from "@haptic/object-model";
import type { LogSeverity } from "./log-ring";
import { COMPILED_MODULE_LINE_OFFSET } from "./module-loader";
import type { OwnerAdmission } from "./owner-admission";
import { shouldSpawnScriptedActor } from "./play-load";
import type { SceneStreams } from "./scene-streams";
import { compiledScriptKey, compiledScriptSourceLabel, type CompiledScript, type ScriptHost } from "./script-host";
import type { AnchorEntry } from "./stack-map";
import { bakeCustomEasingCurves, EVALUATE_EXPORT } from "./custom-easing-curves";
import { loadRichTextDecorators, type RichTextDecorator } from "./rich-text-decorators";
import { worldComponentIndex } from "./world-component-index";

/** Whether a component of this class can hold a user's object reference (`ScriptRuntime.liveObjects`). */
const holdsUserReferences = (componentClassId: string): boolean =>
  !isLockedEngineClassId(componentClassId) || componentClassId === "AnimationGraphComponent" || componentClassId === CODE_COMPONENT_CLASS_ID;

interface ScriptRuntimeOptions {
  /** Class id for the session Game Instance singleton. */
  gameInstanceClass: string;
  /** Catalog identity only; registering an available class never reads its source. */
  classAssetGuids: Readonly<Record<string, string>>;
}

interface ScriptRuntimeHost {
  world(): World;
  stopped(): boolean;
  scriptHost(): Pick<ScriptHost, "replaceScripts" | "hooksFor" | "classTicks" | "objectTicks" | "invokeEvent" | "invokeGameShutdownEvent" | "bindInterfaceHandlers" | "scriptsFor" | "invokeEngineFunction" | "releaseObject" | "refreshPhysicsTickOwners">;
  /** The custom easing curves baked from the loaded Classes, by Class id: every load, empty when there are none. */
  customEasingCurvesBaked(curves: Record<string, number[]>): void;
  /** The Rich Text Decorators of the loaded Classes, by tag: every load, empty when there are none. */
  richTextDecoratorsLoaded(decorators: ReadonlyMap<string, RichTextDecorator>): void;
  /** Live streamed Scenes, whose classes keep their sources on replacement. */
  streams(): Pick<SceneStreams, "scenes">;
  registerAnchors(label: string, anchors: readonly AnchorEntry[]): void;
  deleteAnchors(label: string): void;
  bindUserCommand(def: Omit<UserCommandDef, "run"> & { classId: string }): void;
  reportLog(message: string, severity: LogSeverity, category: string): void;
}

/** Hooks both `GameInstanceHooks` and `GameSubsystemHooks` accept. */
type GameLifecycleHooks = {
  onCreation: (self: EngineObject) => void;
  onTick: (self: EngineObject, ctx: TickContext) => void;
  onGameEnd: (self: EngineObject) => void;
  onSceneStartLoading: (self: EngineObject, sceneName: string) => void;
  onSceneFinishLoading: (self: EngineObject, sceneName: string) => void;
  onFirstSceneLoaded: (self: EngineObject, sceneName: string) => void;
  onSceneExit: (self: EngineObject, sceneName: string) => void;
};

/**
 * The driver side of compiled scripts: the loaded script sources (serialized
 * load and replacement, Class registration parent-first, source anchors,
 * user command bindings), Class asset guids, spawnable Class lookup, the
 * session Game Instance and its lifecycle hooks, GameSubsystem installation
 * and SceneSubsystem hooks with their silent main Scene teardown, and the
 * `Get <Subsystem>` cache. `ScriptHost` loads and runs the modules; every
 * hook goes through `OwnerAdmission`. The driver keeps the anchor table and
 * calls `unregisterClasses()` explicitly in Stop, after the World ends and
 * ScriptHost is disposed and before Scene sources release. It is not a
 * registered subsystem.
 */
export class ScriptRuntime {
  private readonly classGuids = new Map<string, string>();
  private readonly scriptSources = new Map<string, CompiledScript>();
  /** `liveObjects` refills this list on each call instead of allocating one. */
  private readonly liveObjectScratch: EngineObject[] = [];
  private scriptSourceWork: Promise<void> = Promise.resolve();
  private readonly gameInstanceClass: string;
  private gameInstanceBound = false;
  /**
   * Actors each SceneSubsystem heard enter play (Scene Actor Spawned); only
   * these report Scene Actor Destroyed to it.
   */
  private readonly sceneSubsystemActors = new WeakMap<SceneSubsystem, WeakSet<Actor>>();
  /**
   * Nonzero while the main Scene's own teardown removes its streams, layers
   * and actors: its SceneSubsystems hear none of those notifications.
   */
  private sceneTeardownDepth = 0;
  /** `Get <Subsystem>` matches by class id; cleared when live subsystems change. */
  private readonly subsystemMatches = new Map<string, readonly Subsystem[]>();
  private readonly ambiguousSubsystemWarnings = new Set<string>();
  /** Reused scratch TickContext for `tickEmbeddedScripts` to avoid per-tick allocations. */
  private readonly embeddedTickCtx: { dt: number; tickIndex: number; world: World | null } = { dt: 0, tickIndex: 0, world: null };
  private readonly admission: OwnerAdmission;
  private readonly host: ScriptRuntimeHost;
  /** This load's Rich Text Decorators, whose instances live until the next load or Stop. */
  private richTextDecorators: ReadonlyMap<string, RichTextDecorator> = new Map();

  constructor(admission: OwnerAdmission, options: ScriptRuntimeOptions, host: ScriptRuntimeHost) {
    for (const [classId, guid] of Object.entries(options.classAssetGuids)) this.classGuids.set(classId, guid);
    this.gameInstanceClass = options.gameInstanceClass;
    this.admission = admission;
    this.host = host;
  }

  /** Class id → asset guid, for on-demand Class asset preparation. */
  get classAssetGuids(): ReadonlyMap<string, string> { return this.classGuids; }

  /** Classes that the game did not hold as it started (`GameClasses.ofScene`). */
  admitClasses(classes: ReadonlyArray<readonly [classId: string, guid: string]>): void {
    for (const [classId, guid] of classes) this.classGuids.set(classId, guid);
  }

  classAssetGuid(classId: string): string | undefined {
    return this.classGuids.get(classId);
  }

  setClassAssetGuid(classId: string, assetGuid: string): void {
    this.classGuids.set(classId, assetGuid);
  }

  /**
   * Load (`replace` false) or replace script sources, serialized after any
   * earlier update. A replacement keeps the sources of classes still live and
   * those `retain` names (by `compiledScriptKey`), so a host sends only what changed.
   */
  updateSources(scripts: readonly CompiledScript[], replace: boolean, retain: readonly string[] = []): Promise<void> {
    const work = this.scriptSourceWork.catch(() => {}).then(async () => {
      if (this.host.stopped()) throw new Error("The runtime stopped during script preparation.");
      const world = this.host.world();
      const requested = new Map(scripts.map((script) => [compiledScriptKey(script), script]));
      const retained = new Set(retain);
      const liveClasses = new Set(this.liveScriptOwners()
        .flatMap((owner) => world.classRegistry.ancestry(owner.classId)));
      for (const [key, script] of this.scriptSources)
        if ((!replace || retained.has(key) || liveClasses.has(script.classId)) && !requested.has(key)) requested.set(key, script);
      const ordered = parentFirstScriptOrder([...requested.values()]);
      await this.host.scriptHost().replaceScripts(ordered);
      if (this.host.stopped()) throw new Error("The runtime stopped during script preparation.");
      this.unregisterScriptClasses();
      for (const previous of this.scriptSources.values()) {
        this.host.deleteAnchors(compiledScriptSourceLabel(previous));
        this.host.deleteAnchors(previous.assetGuid);
      }
      this.scriptSources.clear();
      const ownerAnchors = new Map<string, AnchorEntry[]>();
      for (const script of ordered) {
        this.classGuids.set(script.classId, script.assetGuid);
        this.registerScriptClass(script);
        this.scriptSources.set(compiledScriptKey(script), script);
        if (script.anchors.length > 0) {
          this.host.registerAnchors(compiledScriptSourceLabel(script), script.anchors.map((anchor) => ({
            ...anchor, line: anchor.line + COMPILED_MODULE_LINE_OFFSET,
          })));
          const anchors = ownerAnchors.get(script.assetGuid) ?? [];
          anchors.push(...script.anchors);
          ownerAnchors.set(script.assetGuid, anchors);
        }
        if (script.command) {
          this.host.bindUserCommand({
            ...script.command,
            classId: script.classId,
          });
        }
      }
      for (const [guid, anchors] of ownerAnchors)
        this.host.registerAnchors(guid, anchors.sort((a, b) => a.line - b.line || a.column - b.column));
      this.applyGameInstanceClassDefaults();
      this.installSubsystems();
      this.bakeCustomEasingCurves();
      this.loadRichTextDecorators();
      // Read the owners again: objects created while the modules loaded must bind the new handlers too.
      const owners = this.liveScriptOwners();
      for (const owner of owners) this.host.scriptHost().bindInterfaceHandlers(owner);
      // A load can add or remove Event Physics Tick: the created owners register again from their new lineage.
      this.host.scriptHost().refreshPhysicsTickOwners(owners.filter((owner) => this.admission.isCreated(owner)));
    });
    this.scriptSourceWork = work;
    return work;
  }

  /**
   * Owned objects alive now that can hold user references, in a fixed order: the collector's roots.
   * Locked engine components other than `AnimationGraphComponent` and a Code Component (whose Code
   * class keeps its fields in the component's variables) hold only engine scalar/data properties
   * and never user object references, so skipping them cuts GC root counts by ~4x.
   * The list is reused by the next call, so a caller reads it at once and keeps nothing.
   */
  liveObjects(): readonly EngineObject[] {
    return this.fillLiveScriptOwners(this.liveObjectScratch, true);
  }

  /** Every live object that can own script handlers, in a fresh list. */
  private liveScriptOwners(): EngineObject[] {
    return this.fillLiveScriptOwners([], false);
  }

  private fillLiveScriptOwners(out: EngineObject[], skipLockedEngineComponents: boolean): EngineObject[] {
    out.length = 0;
    const world = this.host.world();
    const actors = world.getActors();
    const add = (owner: EngineObject | null | undefined) => { if (owner && !owner.destroyed) out.push(owner); };
    add(world.gameInstance);
    add(world.currentScene);
    for (const actor of actors) add(actor);
    // Few actors of a large World own a component that can hold a reference: the index names them.
    const index = worldComponentIndex(world);
    const owners = skipLockedEngineComponents
      ? index.ownersOfAny("collector roots", [...index.classIds()].filter(holdsUserReferences)) : actors;
    for (const actor of owners) {
      for (const component of actor.components) {
        if (!skipLockedEngineComponents || holdsUserReferences(component.classId)) add(component);
      }
    }
    for (const layer of world.getSceneLayers()) add(layer);
    for (const subsystem of world.getGameSubsystems()) add(subsystem);
    for (const subsystem of world.getSceneSubsystems()) add(subsystem);
    for (const scene of this.host.streams().scenes()) add(scene);
    return out;
  }

  /** Stop: unregister the script classes (children first) and forget their sources. */
  unregisterClasses(): void {
    this.releaseRichTextDecorators();
    this.unregisterScriptClasses();
    this.scriptSources.clear();
    this.liveObjectScratch.length = 0;
  }

  /**
   * Unregister the loaded script classes, children first. A Scene or Scene
   * Layer asset class stays registered without its script's members: its
   * Scene and layer objects exist whether or not a script runs on them.
   */
  private unregisterScriptClasses(): void {
    const classes = this.host.world().classRegistry;
    for (const classId of [...new Set([...this.scriptSources.values()].map((script) => script.classId))]
      .sort((a, b) => classes.ancestry(b).length - classes.ancestry(a).length)) {
      const parentClassId = embeddedScriptParentOf(classId);
      if (!classes.unregister(classId) || !parentClassId) continue;
      classes.ensure({ id: classId, parentClassId, kind: "object", variables: [], implementedInterfaces: [] });
    }
  }

  /**
   * Lifecycle of a SceneScript or SceneLayerScript: the main or a streamed
   * Scene, or a Scene Layer instance, runs the script of its asset class
   * (`Scene:<guid>`, `SceneLayer:<guid>`). Scripts resolve lazily, so objects
   * built before `loadScripts` still run them; Begin Play waits until the
   * owner is ready, and On Destroyed runs only after Begin Play did.
   */
  embeddedScriptHooks(): LifecycleHooks {
    const scripts = () => this.host.scriptHost();
    return {
      onCreation: (self) => {
        this.applyClassDefaults(self);
        this.admission.runCreation(self, () => scripts().hooksFor(self.classId)?.onCreation?.(self));
      },
      onTick: (self, ctx) => this.admission.guardTick(scripts().hooksFor(self.classId), self, ctx),
      ticks: (self) => scripts().objectTicks(self, self.classId),
      onDestroyed: (self) => this.admission.runDestroyed(self, () => scripts().hooksFor(self.classId)?.onDestroyed?.(self)),
    };
  }

  /** Tick the main Scene's script and each ready Scene Layer's, once their Begin Play has run. */
  /** While the game is paused, only the SceneLayerScripts of layers with Tick on Pause tick. */
  tickEmbeddedScripts(dt: number): void {
    const world = this.host.world();
    const ctx = this.embeddedTickCtx;
    ctx.dt = dt;
    ctx.tickIndex = world.clock.tickIndex;
    ctx.world = world;
    const tickCtx = ctx as TickContext, { gamePaused } = world;
    // As the World does for its own: what the pause stops hears its input let go as the pause begins.
    const rest = !gamePaused ? tickCtx : world.pauseBegins ? { ...tickCtx, inputOnly: true } : null;
    if (rest) {
      const scene = world.currentScene;
      if (scene && !scene.destroyed && scene.ticks && this.admission.isCreated(scene) && this.admission.canRun(scene)) {
        scene.callOnTick(rest);
      }
    }
    // A copy: a Tick may remove its layer.
    for (const layer of [...world.getSceneLayers()]) {
      const own = layer.tickOnPause ? tickCtx : rest;
      if (!own) continue;
      if (!layer.destroyed && layer.ticks && this.admission.isCreated(layer) && this.admission.canRun(layer)) {
        layer.callOnTick(own);
      }
    }
  }

  /**
   * Whether a script spawn may create an actor of this class: a Scene Layer Actor class spawns only into a Scene Layer
   * (`sceneLayer`), any other actor class only into the world.
   */
  canSpawnActorClass(classId: string, sceneLayer = false): boolean {
    if (!shouldSpawnScriptedActor(classId)) return false;
    const classes = this.host.world().classRegistry;
    if (classes.isA(classId, "SceneLayerActor") !== sceneLayer) return false;
    // Registration copies the parent's kind; a repaired parent (see
    // registerScriptClass) can change it, so read it from the engine base.
    const engineBase = classes.ancestry(classId).find(isLockedEngineClassId);
    const kind = classes.get(engineBase ?? classId)?.kind;
    return kind !== "object" && kind !== "gameInstance";
  }

  /**
   * Create Object: an instance of a plain Object class with its class
   * defaults, then `values` (Create Object's Expose on Spawn inputs, by
   * variable name), and interface handlers, handed to `register` (the
   * collector) before its On Init runs. A class implementing Tickable Object ticks in the
   * World's Objects phase from the next tick. Null, with an error, for a
   * class that is not registered or not a plain Object class.
   */
  createObject(classId: string, register: (object: EngineObject) => void, values?: Readonly<Record<string, unknown>>): EngineObject | null {
    const world = this.host.world();
    const classes = world.classRegistry;
    if (!classes.get(classId)) {
      this.host.reportLog(
        `Create Object: the Class ${classId} is not loaded. Pick it on the node, or set the reference that holds it to Load With Owner.`,
        "error", "Script");
      return null;
    }
    if (!isCreatableObjectChain(classes.ancestry(classId))) {
      this.host.reportLog(`Create Object cannot create ${classId}: choose a Class whose parent is Object.`, "error", "Script");
      return null;
    }
    const scripts = () => this.host.scriptHost();
    const object = world.createObject({
      classId,
      // Resolved per call, like a Scene script's, so replaced sources apply.
      hooks: {
        onCreation: (self) => this.admission.runCreation(self, () => scripts().hooksFor(self.classId)?.onCreation?.(self)),
        onTick: (self, ctx) => this.admission.guardTick(scripts().hooksFor(self.classId), self, ctx),
      },
    });
    for (const [name, value] of Object.entries(values ?? {})) object.setVariable(name, value);
    scripts().bindInterfaceHandlers(object);
    register(object);
    if (object.implementedInterfaces.includes(TICKABLE_OBJECT_INTERFACE_GUID)) world.addTickingObject(object);
    object.callOnCreation();
    return object;
  }

  /**
   * Instantiate the leaf subsystem classes the registry now knows. Real hosts
   * load scripts once, before `World.start()`, so GameSubsystems' On Init can
   * precede the Game Instance's. Scripts loaded after the World started (only
   * a headless caller can do that) cannot honour that order: the installed
   * GameSubsystems stay and new ones are reported, never started late.
   * SceneSubsystem classes apply to every later main Scene.
   */
  private installSubsystems(): void {
    const world = this.host.world();
    const classes = world.classRegistry;
    const classIds = classes.classIds();
    this.subsystemMatches.clear();
    world.setSceneSubsystemClasses(
      instantiableSubsystemClassIds(classes, classIds, SCENE_SUBSYSTEM_CLASS_ID),
    );
    const gameClassIds = instantiableSubsystemClassIds(classes, classIds, GAME_SUBSYSTEM_CLASS_ID);
    const subsystems = gameClassIds.map((classId) =>
      world.createGameSubsystem({ classId, hooks: this.gameSubsystemHooks(classId) }));
    try {
      world.setGameSubsystems(subsystems);
    } catch {
      const installed = world.getGameSubsystems().map((subsystem) => subsystem.classId);
      const missing = gameClassIds.filter((classId) => !installed.includes(classId));
      if (missing.length > 0) {
        this.host.reportLog(`GameSubsystems loaded after Play started are not created: ${missing.join(", ")}`, "warning", "subsystem");
      }
      return;
    }
    for (const subsystem of subsystems) this.host.scriptHost().bindInterfaceHandlers(subsystem);
  }

  /**
   * Bake every loaded custom easing curve (`bakeCustomEasingCurves`) and hand the tables on. Runs with
   * `installSubsystems`, after the classes registered and before any Begin Play on a first load, and again on every
   * replacement; the only time Evaluate runs.
   */
  private bakeCustomEasingCurves(): void {
    const world = this.host.world();
    const scripts = this.host.scriptHost();
    this.host.customEasingCurvesBaked(bakeCustomEasingCurves({
      classes: () => world.classRegistry,
      createInstance: (classId) => world.createObject({ classId }),
      evaluate: (self, args) => scripts.invokeEngineFunction(self, EVALUATE_EXPORT, args),
      release: (self) => {
        self.destroyed = true;
        scripts.releaseObject(self);
      },
    }));
  }

  /**
   * Load the Rich Text Decorators (`loadRichTextDecorators`) after releasing the previous load's instances, and hand
   * them on, which expands every live 2D Rich Text again. Runs with the easing curve bake, the only time Get Tag runs.
   */
  private loadRichTextDecorators(): void {
    const world = this.host.world();
    const scripts = this.host.scriptHost();
    this.releaseRichTextDecorators();
    this.richTextDecorators = loadRichTextDecorators({
      classes: () => world.classRegistry,
      createInstance: (classId) => world.createObject({ classId }),
      call: (self, exportName, args) => scripts.invokeEngineFunction(self, exportName, args),
      release: (self) => this.releaseInstance(self),
      warn: (message) => this.host.reportLog(message, "warning", "Script"),
    });
    this.host.richTextDecoratorsLoaded(this.richTextDecorators);
  }

  private releaseRichTextDecorators(): void {
    for (const decorator of this.richTextDecorators.values()) this.releaseInstance(decorator.self);
    this.richTextDecorators = new Map();
  }

  private releaseInstance(self: EngineObject): void {
    self.destroyed = true;
    this.host.scriptHost().releaseObject(self);
  }

  /**
   * The Game Instance is created before scripts register its class, so apply
   * its class variable defaults, inherited interfaces and interface handlers
   * once they are known (before `World.start()` fires On Init). Values already
   * on the instance win, as with `World.createGameInstance`.
   */
  private applyGameInstanceClassDefaults(): void {
    const world = this.host.world();
    const gameInstance = world.gameInstance;
    if (!gameInstance) return;
    this.applyClassDefaults(gameInstance);
    const scripts = this.host.scriptHost();
    gameInstance.tickOnPause = resolveGameInstanceDefaults(
      world.classRegistry.ancestry(gameInstance.classId).map((classId) => scripts.scriptsFor(classId)[0]?.gameInstanceDefaults),
    ).tickOnPause;
  }

  /**
   * Class variable defaults, inherited interfaces and interface handlers for
   * an object created before (or without) its class's script defaults: the
   * Game Instance, a Scene, a Scene Layer. Values already on it win.
   */
  private applyClassDefaults(owner: EngineObject): void {
    const classes = this.host.world().classRegistry;
    for (const variable of classes.inheritedVariables(owner.classId)) {
      const key = variableKey(variable);
      if (owner.variables.has(key)) continue;
      const value = hydrateClassVariableValue(variable);
      if (value !== undefined) owner.setVariable(key, value);
    }
    const interfaces = new Set(owner.implementedInterfaces);
    for (const iface of classes.inheritedInterfaces(owner.classId)) {
      interfaces.add(iface);
    }
    owner.implementedInterfaces = [...interfaces];
    this.host.scriptHost().bindInterfaceHandlers(owner);
  }

  private registerScriptClass(script: CompiledScript): void {
    const classes = this.host.world().classRegistry;
    const requestedParent =
      script.parentClassId?.trim() || "Actor";
    const parentClassId = classes.has(requestedParent)
      ? requestedParent
      : "Actor";
    const kind: ClassKind =
      classes.get(parentClassId)?.kind ?? "actor";
    const existingParent = classes.get(script.classId)?.parentClassId;
    // `ensure` keeps an existing class's parent. Repair a class registered
    // before this script (an earlier load naming another parent) to the
    // registered parent the script names; `reparent` refuses cycles, keeping the old one.
    if (existingParent !== undefined && parentClassId === requestedParent &&
      existingParent !== requestedParent && !isLockedEngineClassId(script.classId)) {
      classes.reparent(script.classId, requestedParent);
    }
    // Its own defaults for inherited variables: the inherited declaration (found by member id) with this default.
    const inherited = classes.inheritedVariables(parentClassId);
    const classDefaults = Object.entries(script.classDefaults ?? {}).flatMap(([id, defaultValue]) => {
      const declared = inherited.find((variable) => variable.id === id);
      return declared ? [{ ...declared, defaultValue }] : [];
    });
    classes.ensure({
      id: script.classId,
      parentClassId,
      kind,
      variables: [
        ...Object.entries(script.actorDefaults?.properties ?? {}).map(([name, defaultValue]) => ({ name, engineOwned: true as const, type: "unknown", defaultValue })),
        ...classDefaults,
        ...(script.variables ?? []).map((variable) => ({
        ...(variable.id ? { id: variable.id } : {}),
        name: variable.name,
        type: variable.type,
        ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
        defaultValue: variable.defaultValue,
        ...(variable.container === "array" || variable.container === "map"
          ? { container: variable.container }
          : {}),
        ...(variable.keyTypeId ? { keyTypeId: variable.keyTypeId } : {}),
        ...(variable.keyTypeClassId
          ? { keyTypeClassId: variable.keyTypeClassId }
          : {}),
        // A Code field without a default is computed by its initialiser when its instance is made.
        ...(script.code && !Object.hasOwn(variable, "defaultValue") ? { instanceDefault: true as const } : {}),
      })),
      ],
      implementedInterfaces: [...(script.implementedInterfaces ?? [])],
    });
  }

  /** Create the session Game Instance once; scripts bind to it lazily. */
  bindGameInstance(): void {
    if (this.gameInstanceBound) return;
    this.gameInstanceBound = true;
    const classId = this.gameInstanceClass;
    const hooks = this.gameLifecycleHooks(classId);
    const world = this.host.world();
    world.setGameInstance(
      world.createGameInstance({
        classId,
        guid: "runtime-gi",
        variables: { ticks: 0 },
        hooks: {
          ...hooks,
          onTick: (self, ctx) => {
            self.setVariable(
              "ticks",
              Number(self.getVariable("ticks")) + 1,
            );
            hooks.onTick(self, ctx);
          },
        },
      }),
    );
  }

  /**
   * Script binding shared by the Game Instance and GameSubsystems (full
   * parity). Scripts resolve lazily, so objects built before `loadScripts`
   * still run them. On End, and On Scene Exit once Play stops, are the final
   * lifecycle.
   */
  private gameLifecycleHooks(classId: string): GameLifecycleHooks {
    const sceneEvent = (event: string) => (self: EngineObject, sceneName: string) => {
      this.admission.run(self, () => this.admission.guard(() => this.host.scriptHost().invokeEvent(classId, event, self, { sceneName })));
    };
    return {
      onCreation: (self) => {
        const hooks = this.host.scriptHost().hooksFor(classId);
        this.admission.runCreation(self, () => hooks?.onCreation?.(self));
      },
      onTick: (self, ctx) => this.admission.guardTick(this.host.scriptHost().hooksFor(classId), self, ctx),
      onGameEnd: (self) => {
        this.admission.guard(() =>
          this.host.scriptHost().invokeGameShutdownEvent(classId, "onEnd", self),
        );
      },
      onSceneStartLoading: sceneEvent("onSceneStartLoading"),
      onSceneFinishLoading: sceneEvent("onSceneFinishLoading"),
      onFirstSceneLoaded: sceneEvent("onFirstSceneLoaded"),
      onSceneExit: (self, sceneName) => {
        this.admission.guard(() => {
          if (this.host.stopped()) {
            this.host.scriptHost().invokeGameShutdownEvent(classId, "onSceneExit", self, { sceneName });
          } else {
            this.admission.run(self, () => this.host.scriptHost().invokeEvent(classId, "onSceneExit", self, { sceneName }));
          }
        });
      },
    };
  }

  private gameSubsystemHooks(classId: string): GameSubsystemHooks {
    const hooks = this.gameLifecycleHooks(classId);
    return {
      ...hooks,
      onGameEnd: (self) => {
        this.subsystemMatches.clear();
        hooks.onGameEnd(self);
      },
    };
  }

  /**
   * Script binding for a SceneSubsystem the World creates with the main Scene.
   * Interface handlers bind at creation, so it is callable while the Scene
   * prepares. On Init and every notification wait in its owner queue until
   * the Scene may run, preserving the World's order (On Init first). On End
   * is final and always runs, dropping anything still queued.
   */
  sceneSubsystemHooks(classId: string): SceneSubsystemHooks {
    const notify = (self: SceneSubsystem, event: string, args: Record<string, unknown>) => {
      if (!this.sceneSubsystemNotificationsMuted()) this.runSceneSubsystemEvent(self, classId, event, args);
    };
    return {
      onCreation: (self) => {
        this.subsystemMatches.clear();
        this.host.scriptHost().bindInterfaceHandlers(self);
        this.admission.runCreation(self, () => this.host.scriptHost().hooksFor(classId)?.onCreation?.(self));
      },
      onTick: (self, ctx) => this.admission.guardTick(this.host.scriptHost().hooksFor(classId), self, ctx),
      onEnd: (self) => {
        this.subsystemMatches.clear();
        this.admission.drop(self);
        this.admission.guard(() => this.host.scriptHost().invokeGameShutdownEvent(classId, "onEnd", self));
      },
      onSceneLoaded: (self, sceneName) => notify(self, "onSceneLoaded", { sceneName }),
      onStreamedSceneLoaded: (self, streamingActor, scene) =>
        notify(self, "onStreamedSceneLoaded", { streamingActor, scene }),
      onStreamedSceneUnloaded: (self, streamingActor, scene) =>
        notify(self, "onStreamedSceneUnloaded", { streamingActor, scene }),
      onSceneLayerAdded: (self, sceneLayer) => notify(self, "onSceneLayerAdded", { sceneLayer }),
      onSceneLayerRemoved: (self, sceneLayer) => notify(self, "onSceneLayerRemoved", { sceneLayer }),
      onSceneActorSpawned: (self, actor) => {
        if (this.sceneSubsystemNotificationsMuted()) return;
        // The World announces at spawn commit; the actor enters play when its
        // own queue runs, so Spawned waits there, right before its Begin Play.
        this.admission.runBeforeCreation(actor, () => {
          if (self.ended) return;
          let entered = this.sceneSubsystemActors.get(self);
          if (!entered) this.sceneSubsystemActors.set(self, entered = new WeakSet());
          entered.add(actor);
          this.runSceneSubsystemEvent(self, classId, "onSceneActorSpawned", { actor });
        });
      },
      onSceneActorDestroyed: (self, actor) => {
        if (this.sceneSubsystemActors.get(self)?.delete(actor)) notify(self, "onSceneActorDestroyed", { actor });
      },
    };
  }

  /**
   * The main Scene's own teardown is silent for its SceneSubsystems: Stop
   * (streams, layers, the cancelled realization), Change Scene's stream
   * retirement and a failed realization's cleanup.
   */
  private sceneSubsystemNotificationsMuted(): boolean {
    return this.host.stopped() || this.sceneTeardownDepth > 0;
  }

  duringSceneTeardown(teardown: () => void): void {
    this.sceneTeardownDepth++;
    try {
      teardown();
    } finally {
      this.sceneTeardownDepth--;
    }
  }

  /** Dispatch after On Init and any earlier queued notification, in order. */
  private runSceneSubsystemEvent(
    subsystem: SceneSubsystem,
    classId: string,
    event: string,
    args: Record<string, unknown>,
  ): void {
    this.admission.runAfterQueued(subsystem, () =>
      this.admission.guard(() => this.host.scriptHost().invokeEvent(classId, event, subsystem, args)));
  }

  /**
   * `Get <Subsystem>`: compiled graphs evaluate it at every use, so matches
   * are cached until the live subsystems change. More than one match takes
   * the first (class-id order) and warns once per class id.
   */
  findSubsystem(classId: string): Subsystem | null {
    let matches = this.subsystemMatches.get(classId);
    if (!matches) {
      matches = this.host.world().findSubsystems(classId);
      this.subsystemMatches.set(classId, matches);
      if (matches.length > 1 && !this.ambiguousSubsystemWarnings.has(classId)) {
        this.ambiguousSubsystemWarnings.add(classId);
        this.host.reportLog(
          `Get ${classId} matches ${matches.length} subsystems (${matches.map((match) => match.classId).join(", ")}); using ${matches[0]!.classId}.`,
          "warning",
          "subsystem",
        );
      }
    }
    return matches[0] ?? null;
  }
}

/**
 * Order scripts so a user parent class registers before its children; the
 * incoming order is kept otherwise. A parent registered by an earlier load counts
 * too: every script class is registered again. A parent that is missing, or reached again
 * through a parent cycle, falls back to `Actor` like any unknown parent.
 */
function parentFirstScriptOrder(scripts: readonly CompiledScript[]): CompiledScript[] {
  const indicesByClassId = new Map<string, number[]>();
  scripts.forEach((script, index) => {
    const indices = indicesByClassId.get(script.classId) ?? [];
    indices.push(index);
    indicesByClassId.set(script.classId, indices);
  });
  const visited = new Set<number>();
  const ordered: CompiledScript[] = [];
  const visit = (index: number): void => {
    if (visited.has(index)) return;
    visited.add(index);
    const script = scripts[index]!;
    const parentClassId = script.parentClassId?.trim();
    if (parentClassId && parentClassId !== script.classId) {
      for (const parentIndex of indicesByClassId.get(parentClassId) ?? []) visit(parentIndex);
    }
    ordered.push(script);
  };
  scripts.forEach((_, index) => visit(index));
  return ordered;
}
