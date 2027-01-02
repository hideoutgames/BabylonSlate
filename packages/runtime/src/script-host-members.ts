import { destroyedClassName, reportDestroyedAccess, reportNullAccess } from "./destroyed-access";
import {
  UNITS_PER_METRE,
  parseSpriteLook,
  addDaysToDate,
  daysBetweenDates,
  formatTimeSeconds,
  type CalendarDate,
  assetLoadStateName,
  clampToRange,
  cloneSaveGameValue,
  combineRotators,
  combineRotatorsScratch,
  curveTimeRange,
  createDefaultRenderTargetCaptureProperties,
  deltaRotator,
  deltaRotatorScratch,
  curveKindForAssetType,
  EULER_SCRATCH,
  eulerToQuatScratch,
  evaluateCurve,
  evaluateCurveAnyOrder,
  floatCurveValueRange,
  formatValue,
  inverseQuat,
  inverseQuatScratch,
  inverseRotator,
  inverseRotatorScratch,
  isInRange,
  lerpFloatRange,
  lerpRotator,
  lerpRotatorScratch,
  lookAtRotator,
  lookAtRotatorScratch,
  mapFloatRange,
  multiplyQuats,
  multiplyQuatsScratch,
  normalizeQuat,
  normalizeQuatScratch,
  quatRotateVecScratch,
  quatRotateVector,
  quatToEulerScratch,
  quatToRotator,
  randomInRange,
  drawRandom,
  drawSeeded,
  normalizeRandomSeed,
  rotatorAxisScratch,
  rotatorForward,
  rotatorRight,
  rotatorToQuat,
  rotatorUp,
  SaveGameError,
  slerpQuats,
  slerpQuatsScratch,
  DEFAULT_GAME_ENVIRONMENT,
  DEFAULT_INPUT_MODE,
  INPUT_MODE_LABELS,
  localCalendarDate,
  parseEasingCurve,
  sampleEasingCurve,
  localTimeOfDay,
  newGuid,
  findColorPaletteByName,
  paletteColorByName,
  paletteColorRgba,
  utcCalendarDate,
  utcTimeOfDay,
  type CurveAssetCatalogEntry,
  type CurveKind,
  type MaterialParameterValue,
  type RandomStream,
  type SaveGameValue,
  ANIMATION_TICK_MODE_LABELS,
  ANIMATION_TICK_MODE_PROPERTY,
  parseAnimationTickMode,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
  classVariableKey,
} from "@haptic/core";
import { Actor, ActorComponent, CurveObject, EngineObject, MaterialObject, PostProcessMaterialObject, Scene, SceneLayer, TimelineClipInstance, TimelineClipObject, TimelineObject } from "@haptic/object-model";
import { scriptLayoutBlock, setScriptLayoutBlock, type LayoutBlockName } from "./scene-layer-layout-script";

const layoutBlockName = (block: string): LayoutBlockName => block === "container" || block === "size" || block === "canvas" ? block : "slot";
import { timelineClipState } from "./timeline-runtime";
import { createObjectMembers } from "./script-object-members";
import { createPhysicsMembers } from "./script-physics-members";
import { isInfiniteLoopError } from "@haptic/debugger";
import { EMPTY_ASSET_CATALOG } from "./asset-catalog";
import { storedComponentWrite } from "./runtime-property-writes";
import { encodeTileGid, getTile, textureSpriteId, tileInBounds, tilemapPivot, tilemapTileIdentity } from "@haptic/assets";
import { componentWorldTransform } from "./tween-transforms";
import { copyPlainData } from "./plain-data";
import { captureActorReferences, captureComponent, captureProperties, setCaptureProperty } from "./render-targets";
import type { ScriptBreakpoints } from "./script-breakpoints";
import type { DispatcherBindings } from "./script-dispatchers";
import type { ComponentFunctionHost } from "./script-component-functions";
import type { HostContextMembers, Vec2, Vec4 } from "./script-context-types";
import type { Vec3 } from "@haptic/physics";
import {
  animationGraphComponentOf,
  behaviourTreeComponentOf,
  asActor,
  asActorComponent,
  cameraComponentOf,
  clamp01,
  componentsOfType,
  finiteVector,
  MIN_COLLIDER_EXTENT,
  lightComponentOf,
  spriteComponentOf,
  tilemapComponentOf,
  transformPoint,
  inverseTransformPoint,
  readActorLink,
  refuseParentCycle,
  requireSaveGameService,
  sceneLayerGuidOf,
  setActorLink,
  saveFieldReference,
} from "./script-host-helpers";
import { actorsOfClass as actorsOfClassIn } from "./script-class-queries";
import type { ScriptMaterialOwnership } from "./script-material-ownership";
import type { ScriptAssetLoads } from "./script-asset-loads";
import { scriptValuesEqual } from "./script-values-equal";
import type { LatentFrameRoots } from "./latent-frame-roots";

/** Get Locale: the JavaScript environment's default locale, which browsers take from the user's language. */
type VectorWidth = 2 | 3 | 4;
const VECTOR_KINDS = { 2: "vec2", 3: "vec3", 4: "vec4" } as const;

/** The first `width` components of a vector value, or null when one is not a finite number. */
function vectorComponents(value: unknown, width: VectorWidth): number[] | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { x?: unknown; y?: unknown; z?: unknown; w?: unknown };
  const x = v.x;
  const y = v.y;
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) return null;
  if (width === 2) return [x, y];
  const z = v.z;
  if (typeof z !== "number" || !Number.isFinite(z)) return null;
  if (width === 3) return [x, y, z];
  const w = v.w;
  if (typeof w !== "number" || !Number.isFinite(w)) return null;
  return [x, y, z, w];
}

/** `components` as a vector of `width`; a missing component is 0. */
function vectorOf<W extends VectorWidth>(components: readonly number[], width: W): W extends 2 ? Vec2 : W extends 3 ? Vec3 : Vec4 {
  if (width === 2) return { x: components[0] ?? 0, y: components[1] ?? 0 } as never;
  if (width === 3) return { x: components[0] ?? 0, y: components[1] ?? 0, z: components[2] ?? 0 } as never;
  return { x: components[0] ?? 0, y: components[1] ?? 0, z: components[2] ?? 0, w: components[3] ?? 0 } as never;
}

function scriptLocale(): { locale: string; language: string } {
  let locale = "en-US";
  try {
    locale = Intl.DateTimeFormat().resolvedOptions().locale || locale;
  } catch {
    // Keep the fallback where Intl is unavailable.
  }
  return { locale, language: locale.split("-")[0]!.toLowerCase() };
}

/** Open URL's address: an absolute http or https URL, or null. */
function webAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

import { saveFieldSlot, structureMapsForGame } from "./save-game-typed-values";
import type { CodeClassTable } from "./code-classes";

/** A failed Assert Equal compares exactly, so its message writes numbers in full. */
const EXACT_NUMBERS = { exactNumbers: true } as const;

/** What `createHostMembers` reads from its `ScriptHost`. */
export interface HostMembersHost extends ComponentFunctionHost {
  /** The global seed: the normal Random nodes draw from it in call order. */
  readonly rng: RandomStream;
  readonly dispatchers: DispatcherBindings;
  /** Locals of waiting latent frames, which keep objects alive. */
  readonly frames: Pick<LatentFrameRoots, "hold">;
  readonly materials: ScriptMaterialOwnership;
  readonly assetLoads: ScriptAssetLoads;
  /** Read on each call because `setBreakpoints` replaces them after construction. */
  breakpoints(): ScriptBreakpoints | null;
  /** `values`, by the names of Class `classId`'s variables, by their keys (`ScriptHost.variablesByKey`). */
  variablesByKey(classId: string, values: Readonly<Record<string, unknown>>): { values: Record<string, unknown> };
  /** The host's Code classes and their instances. */
  readonly code: Pick<CodeClassTable, "invoke" | "tick">;
  /**
   * The Delta Seconds of the event running now when it is not the frame's: an Event Tick of an actor with a Tick
   * Interval, or an Event Physics Tick (the physics step length). Null otherwise. Get Delta Seconds returns it, so it
   * agrees with that event's Delta Seconds.
   */
  eventDeltaSeconds(): number | null;
}

/**
 * The members every context inherits: the ones whose behavior depends only on the host (see
 * `HostContextKey`). Built once per host. Their closures must not capture a per-call value, which
 * `createScriptContextClass` owns; they live in their own module so that a reference to one is a compile error.
 */
/** What a script prints or logs, as text: Code can give any value, and a host draws it and a worker sends it only as text. */
function asText(value: unknown): string {
  return typeof value === "string" ? value : formatValue(value);
}

/** A handle structure's Id when it names one (a whole number from 1), else 0. */
function handleId(handle: unknown): number {
  const id = handle && typeof handle === "object" ? Number((handle as { Id?: unknown }).Id) : NaN;
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/** A Sound Handle's voice id, `script:<Id>`; null for Id 0 or a value that is no handle. */
function soundVoiceId(handle: unknown): string | null {
  const id = handle && typeof handle === "object" ? Number((handle as { Id?: unknown }).Id) : NaN;
  return Number.isInteger(id) && id > 0 ? `script:${id}` : null;
}

/** A volume pin's value clamped to 0..1, or `fallback` when not a finite number. */
function unitVolume(value: unknown, fallback: number): number {
  const volume = Number(value);
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : fallback;
}

export function createHostMembers(host: HostMembersHost): HostContextMembers {
  const services = host.services;
  const curveObjects = new CurveObjectCache(() => services.curves);
  /**
   * A load or unload no graph waits for. One that was cancelled (Play stopped, its actor went, another Scene opened)
   * ends quietly, as `ScriptHost.reportLatentError` ends one that is waited for.
   */
  const reportFailedLoad = (error: unknown) => {
    if (!(error instanceof Error && error.name === "AbortError")) services.reportError(error);
  };
  // What the Anim Graph Variable nodes refused of each component, reported once: a name its graph does not declare, a
  // value that is no member of the variable's Enum.
  const reportedAnimVariables = new WeakMap<ActorComponent, Set<string>>();
  const reportAnimVariable = (component: ActorComponent, key: string, message: (actor: string) => string) => {
    let reported = reportedAnimVariables.get(component);
    if (!reported) reportedAnimVariables.set(component, reported = new Set());
    if (reported.has(key)) return;
    reported.add(key);
    const owner = component.owner;
    const actorName = owner instanceof Actor ? owner.getVariable("name") : undefined;
    services.log("warning", "Script", message(typeof actorName === "string" && actorName.trim() ? actorName : owner?.classId ?? "an actor"));
  };
  /** Whether `node` named a variable the component's Animation Graph does not declare, which it reports. */
  const undeclaredAnimVariable = (node: string, component: ActorComponent, key: string): boolean => {
    const declared = services.animGraphs?.variableNames?.(component);
    if (!declared || declared.names.includes(key)) return false;
    reportAnimVariable(component, `${node}\0${key}`, (actor) => `${node}: the Animation Graph "${declared.graph}" of ${actor} has no variable "${key}".${
      declared.names.length > 0 ? ` Use one of: ${declared.names.join(", ")}.` : " It declares no variables."}`);
    return true;
  };
  const layoutWarnings = new Set<string>();
  // Vector parameters: one member per width, each reading and writing only the parameter kind of its width.
  const setGlobalVector = (collection: unknown, name: string, value: unknown, width: VectorWidth): void => {
    const components = vectorComponents(value, width);
    if (components) services.setGlobalParameter?.(collection, name, components, [VECTOR_KINDS[width]]);
  };
  const getGlobalVector = <W extends VectorWidth>(collection: unknown, name: string, width: W) => {
    const result = services.getGlobalParameter?.(collection, name, [VECTOR_KINDS[width]]) ?? { found: false, value: [] };
    return { found: result.found, value: vectorOf(result.value, width) };
  };
  const setMaterialVector = (material: unknown, name: string, value: unknown, width: VectorWidth): void => {
    const components = vectorComponents(value, width);
    if (components) host.materials.setMaterialParameter(material, name, { kind: VECTOR_KINDS[width], value: components } as MaterialParameterValue);
  };
  const getMaterialVector = <W extends VectorWidth>(material: unknown, name: string, width: W) => {
    const result = host.materials.getMaterialParameter(material, name, VECTOR_KINDS[width]);
    const found = result?.kind === VECTOR_KINDS[width];
    return { found, value: vectorOf(found ? (result as { value: readonly number[] }).value : [], width) };
  };
  // Map fields are saved as `{ key, value }` entries and read as a Map; Actor values are saved as persistent IDs.
  const readField = (value: SaveGameValue, type?: string, container?: string): unknown => {
    if (container === "array" && Array.isArray(value)) return value.map((entry) => readField(entry, type));
    if (container === "map" && Array.isArray(value)) {
      return new Map(value.map((entry) => {
        const pair = entry as { key: SaveGameValue; value: SaveGameValue };
        return [pair.key, readField(pair.value, type)];
      }));
    }
    return type === "actor" && typeof value === "string" ? (services.resolveSaveActor?.(value) ?? services.findActor?.(value) ?? null) : value;
  };
  const writeField = (value: unknown, type?: string, container?: string): SaveGameValue => {
    if (container === "array" && Array.isArray(value)) return value.map((entry) => writeField(entry, type));
    if (container === "map" && value instanceof Map) {
      return [...value].map(([key, entry]) => ({ key: cloneSaveGameValue(key), value: writeField(entry, type) }));
    }
    return cloneSaveGameValue(type === "actor" && value instanceof Actor ? services.getSaveActorId?.(value) ?? value.guid : saveFieldReference(value, type));
  };
  const breakpoints = () => {
    const current = host.breakpoints();
    return current === null || current.empty ? null : current;
  };
  const reportAssertion = (message: unknown, detail?: string) => {
    const summary = typeof message === "string" ? message.trim() : "";
    const text = `Assertion failed${summary ? `: ${summary}` : ""}${detail ? ` (${detail})` : ""}`;
    if (services.assertFailed) services.assertFailed(text);
    else services.log("error", "Assert", text);
  };
  /**
   * Writes a camera or light property and re-sends its actor to the renderer. A graph that sets the
   * value it already has, as one driven from Event Tick does, sends nothing.
   */
  /** Objects each node already reported as lacking its component, by node location. */
  const missingComponentReports = new WeakMap<object, Set<string>>();
  /**
   * A node got a live object without the component it acts on: a warning at the node, once per node and object.
   * An empty or destroyed reference is left to the null and destroyed access reports.
   */
  const reportMissingComponent = (target: unknown, sentence: string, code = "script.missing_component"): void => {
    if (!(target instanceof EngineObject) || target.destroyed) return;
    const location = services.locateScriptNode?.() ?? null;
    const key = location ? `${location.assetGuid}|${location.graphId}|${location.nodeId}|${sentence}` : sentence;
    let reported = missingComponentReports.get(target);
    if (!reported) missingComponentReports.set(target, reported = new Set());
    if (reported.has(key)) return;
    reported.add(key);
    const owner = target instanceof ActorComponent ? target.owner : target;
    const name = owner?.getVariable("name");
    const message = sentence.replace("{name}", typeof name === "string" && name.trim() ? name : (owner ?? target).classId);
    if (services.reportScriptDiagnostic) {
      services.reportScriptDiagnostic({ severity: "warning", code, category: "Script", message, location });
    } else services.log("warning", "Script", message);
  };
  /** Canvas to Drawn Location and back: an actor in no layer has one space, so its place is returned as given, reported. */
  const convertCanvasLocation = (node: string, target: unknown, location: unknown, drawn: boolean) => {
    const place = finiteVector(location as never, 0) ?? { x: 0, y: 0, z: 0 };
    const converted = services.convertCanvasLocation?.(target, place, drawn);
    if (!converted) reportMissingComponent(target, `${node} returns the location unchanged for "{name}": it is not an actor in a Scene Layer.`, "script.not_in_scene_layer");
    return converted ?? place;
  };
  /** A Tilemap component's cells and where they sit in the world, or null (reported) for a target without one. */
  const tilemapOf = (target: unknown, node: string) => {
    const component = tilemapComponentOf(target);
    if (!component) {
      reportMissingComponent(target, `${node} has no effect on "{name}": it has no Tilemap component.`);
      return null;
    }
    const cells = services.tilemapCells?.read(component);
    const world = componentWorldTransform(component, (id) => services.findActor?.(id));
    if (!cells || !world) return null;
    return { ...cells, component, world, pivot: tilemapPivot(cells.map) };
  };
  /** A Tilemap layer by its name as the Tilemap's Layers list shows it; an empty name is the first layer. */
  const tilemapLayer = (tiles: NonNullable<ReturnType<typeof tilemapOf>>, name: unknown, node: string) => {
    const wanted = String(name ?? "").trim();
    const layer = wanted ? tiles.map.layers.find((entry) => entry.name === wanted) : tiles.map.layers[0];
    if (!layer) reportMissingComponent(tiles.component, `${node} has no effect on "{name}": its Tilemap has no layer named "${wanted}".`, "script.tilemap_layer");
    return layer ?? null;
  };
  const writeIllumination = (target: unknown, component: ActorComponent | null | undefined, name: string, given: number | boolean | readonly number[], node: string): void => {
    if (!component) {
      reportMissingComponent(target, `${node} has no effect on "{name}": it has no ${node.includes("Light") ? "Light" : "Camera"} component.`);
      return;
    }
    // A value that is not a finite number keeps the current one.
    if (typeof given === "number" ? !Number.isFinite(given) : typeof given !== "boolean" && !given.every(Number.isFinite)) return;
    const value = storedComponentWrite(component, name, given);
    const current = component.getVariable(name);
    const unchanged = Array.isArray(value)
      ? Array.isArray(current) && current.length === value.length && value.every((entry, index) => current[index] === entry)
      : current === value;
    if (unchanged) return;
    component.setVariable(name, value);
    services.updateIllumination?.(target);
  };
  /**
   * The live world's actors of `classId` or a subclass, in world order: appended to `into`, or with
   * no list the first one. A host with a world answers from its class index (`actorsOfClassIn`), without
   * the actors of a Scene that is still loading. One that only lists actors is walked: neighbouring
   * actors are usually of one Class, so the answer for the last Class seen is reused instead of walking
   * its ancestry again.
   */
  const actorsOfClass = (classId: unknown, into: Actor[] | null): Actor | null => {
    const target = String(classId ?? "");
    if (!target) return null;
    const world = services.getWorld?.();
    if (world) {
      const loading = services.loadingActors?.();
      for (const actor of actorsOfClassIn(world, services.classRegistry, target)) {
        if (loading?.(actor)) continue;
        if (!into) return actor;
        into.push(actor);
      }
      return null;
    }
    const actors = services.getActors?.() ?? [];
    const classes = services.classRegistry;
    let lastId = "";
    let lastMatches = false;
    for (let index = 0; index < actors.length; index++) {
      const actor = actors[index]!;
      const id = actor.classId;
      if (!id) continue;
      if (id !== lastId) {
        lastId = id;
        lastMatches = id === target || (classes?.isA(id, target) ?? false);
      }
      if (!lastMatches) continue;
      if (!into) return actor;
      into.push(actor);
    }
    return null;
  };
  const members: HostContextMembers = {
    getSaveData: <TData extends object>() => requireSaveGameService(services).getSaveData() as TData,
    getSaveField: (id, type, container) => {
      const service = requireSaveGameService(services);
      const value = service.getField(id);
      // A Map in a Structure is stored as entries too. Only the definition names the Structure.
      const structs = type === "struct" || container === "map" ? services.savedValueSchemas?.().game?.structs : undefined;
      const field = structs && service.definition.fields.find((entry) => entry.id === id);
      return readField(field ? structureMapsForGame(saveFieldSlot(field), value, structs) as SaveGameValue : value, type, container);
    },
    // A value the field cannot hold is refused at the node that set it; the field keeps its value and the graph goes on.
    setSaveField: (id, value, type, container) => {
      const service = requireSaveGameService(services);
      // Only a value the field cannot hold is refused here; a field the Save Game does not have still ends the event.
      const known = service.definition.fields.some((entry) => entry.id === id);
      try {
        service.setField(id, writeField(value, type, container));
      } catch (error) {
        if (!known || !(error instanceof SaveGameError)) throw error;
        const message = `${error.message} The field keeps its value.`;
        if (services.reportScriptDiagnostic) {
          services.reportScriptDiagnostic({ severity: "error", code: "saveGame.invalid_value", category: "Save Game", message,
            location: services.locateScriptNode?.() ?? null });
        } else services.log("error", "Save Game", message);
      }
    },
    saveGameFieldNamed: (name) => {
      const field = typeof name === "string" ? requireSaveGameService(services).definition.fields.find((entry) => entry.name === name) : undefined;
      return field ? { id: field.id, type: field.type, container: field.container ?? "single" } : null;
    },
    registerSaveActor: (actor, persistentId) => {
      if (!(actor instanceof Actor) || actor.destroyed) throw new SaveGameError("invalid", "Register Save Actor requires a live actor.");
      if (!services.registerSaveActor) throw new SaveGameError("unavailable", "Actor persistence is not available in this host.");
      services.registerSaveActor(actor, persistentId);
    },
    // Read on use: an editor host may rebuild its catalog after a registry change.
    get assetRegistry() { return services.getAssetCatalog?.() ?? EMPTY_ASSET_CATALOG; },
    // Read by instrumented scripts as a run starts and, in one that can wait, at each node.
    get breakpoints() { return breakpoints(); },
    formatValue: (value) => formatValue(value),
    codeInvoke: (ctx, method, args, call) => host.code.invoke(ctx, method, args, call),
    codeTick: (ctx) => host.code.tick(ctx),
    checkInfiniteLoop: (location) => {
      try {
        services.checkInfiniteLoop?.();
      } catch (error) {
        if (isInfiniteLoopError(error) && location) error.scriptLocation = location;
        throw error;
      }
    },
    loopGuard: services.loopGuard,
    log: (severity, category, message) =>
      services.log(severity, asText(category), asText(message)),
    nullAccess: (location, message) => reportNullAccess(services, location
      ? { message, location: { assetGuid: location.assetGuid, graphId: location.graphId, nodeId: location.nodeId } }
      : { message }),
    destroyedAccess: (location, target) => {
      if (!(target instanceof EngineObject)) return;
      const { assetGuid, graphId, nodeId, kind, member } = location;
      reportDestroyedAccess(services, { kind, member, classId: target.classId,
        className: destroyedClassName(target, host.classDisplayName), location: { assetGuid, graphId, nodeId } });
    },
    eventDelegate: (object, name, kind, params) => host.dispatchers.delegate(object, name, kind, params),
    bindDispatcher: (owner, name, delegate) => host.dispatchers.bind(owner, name, delegate),
    unbindDispatcher: (owner, name, delegate) => host.dispatchers.unbind(owner, name, delegate),
    unbindAllDispatcher: (owner, name) => host.dispatchers.unbindAll(owner, name),
    holdFrame: (values) => host.frames.hold(values),
    createObject: (classId, values) => members.$createObject(classId, typeof classId === "string" && values && typeof values === "object" ? host.variablesByKey(classId, values).values : undefined),
    $createObject: (classId, values) => (typeof classId === "string" && classId
      ? services.createObject?.(classId, values && typeof values === "object" ? values : undefined) ?? null : null),
    collectGarbage: () => services.collectGarbage?.(),
    assertFailed: (message, detail) => reportAssertion(message, detail),
    // `text` gives what the report writes for a value that holds tags: their paths for their numbers.
    assertEqual: (actual, expected, message, text = (value) => value) => {
      if (scriptValuesEqual(actual, expected)) return;
      // Full digits: the values differ, so the text must show how (0.3 against 0.30000000000000004).
      reportAssertion(message, `expected ${formatValue(text(expected), EXACT_NUMBERS)}, got ${formatValue(text(actual), EXACT_NUMBERS)}`);
    },
    print: (message, key, duration, color) =>
      services.print(asText(message), asText(key ?? ""), duration, color),
    drawDebug: (payload) => {
      services.drawDebug?.(payload);
    },
    getPostProcessEntry: (owner, entryId) => {
      if (!(owner instanceof Scene || owner instanceof SceneLayer) || !host.canInvokeOwner(owner) || typeof entryId !== "string" || !entryId.trim()) return null;
      // Every Scene Layer shares one stack: a layer reference reads the Scene Layer post-processing.
      const stack = owner instanceof SceneLayer ? services.sceneLayerPostProcessing?.() : owner;
      return stack ? services.getPostProcessEntry?.(stack, entryId.trim()) ?? null : null;
    },
    setGlobalFloatParameter: (collection, name, value) => {
      if (typeof value === "number" && Number.isFinite(value)) services.setGlobalParameter?.(collection, name, [value], ["float"]);
    },
    setGlobalVector2Parameter: (collection, name, value) => setGlobalVector(collection, name, value, 2),
    setGlobalVector3Parameter: (collection, name, value) => setGlobalVector(collection, name, value, 3),
    setGlobalVector4Parameter: (collection, name, value) => setGlobalVector(collection, name, value, 4),
    setGlobalColorParameter: (collection, name, value) => {
      const rgba = value && typeof value === "object" ? [value.x, value.y, value.z, value.w] : [];
      if (rgba.length === 4 && rgba.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
        services.setGlobalParameter?.(collection, name, rgba, ["color"]);
      }
    },
    getGlobalFloatParameter: (collection, name) => {
      const result = services.getGlobalParameter?.(collection, name, ["float"]) ?? { found: false, value: [] };
      return { found: result.found, value: result.value[0] ?? 0 };
    },
    getGlobalVector2Parameter: (collection, name) => getGlobalVector(collection, name, 2),
    getGlobalVector3Parameter: (collection, name) => getGlobalVector(collection, name, 3),
    getGlobalVector4Parameter: (collection, name) => getGlobalVector(collection, name, 4),
    getGlobalColorParameter: (collection, name) => {
      const result = services.getGlobalParameter?.(collection, name, ["color"]) ?? { found: false, value: [] };
      const [x = 0, y = 0, z = 0, w = 1] = result.value;
      return { found: result.found, value: { x, y, z, w } };
    },
    getMaterialFloatParameter: (material, name) => {
      const result = host.materials.getMaterialParameter(material, name, "float");
      return { found: result?.kind === "float", value: result?.kind === "float" ? result.value : 0 };
    },
    getMaterialColorParameter: (material, name) => {
      const result = host.materials.getMaterialParameter(material, name, "color");
      const [x, y, z, w] = result?.kind === "color" ? result.value : [0, 0, 0, 1];
      return { found: result?.kind === "color", value: { x: x!, y: y!, z: z!, w: w! } };
    },
    getMaterialVector2Parameter: (material, name) => getMaterialVector(material, name, 2),
    getMaterialVector3Parameter: (material, name) => getMaterialVector(material, name, 3),
    getMaterialVector4Parameter: (material, name) => getMaterialVector(material, name, 4),
    getMaterialTextureParameter: (material, name) => {
      const result = host.materials.getMaterialParameter(material, name, "texture");
      return { found: result?.kind === "texture", value: result?.kind === "texture" ? result.textureAssetGuid : null };
    },
    resetMaterialFloatParameter: (material, name) => host.materials.resetMaterialParameter(material, name, "float"),
    resetMaterialColorParameter: (material, name) => host.materials.resetMaterialParameter(material, name, "color"),
    resetMaterialVector2Parameter: (material, name) => host.materials.resetMaterialParameter(material, name, "vec2"),
    resetMaterialVector3Parameter: (material, name) => host.materials.resetMaterialParameter(material, name, "vec3"),
    resetMaterialVector4Parameter: (material, name) => host.materials.resetMaterialParameter(material, name, "vec4"),
    resetMaterialTextureParameter: (material, name) => {
      const reset = host.materials.resetMaterialParameter(material, name, "texture");
      // The default texture needs no preload; one an earlier set acquired is released.
      if (reset && (material instanceof MaterialObject || material instanceof PostProcessMaterialObject)) {
        host.materials.retainMaterialPreload(material, `texture:${name.trim()}`, null);
      }
      return reset;
    },
    setMeshMaterial: (component, materialGuid) => {
      const target = asActorComponent(component);
      if (!target || (target.classId !== "MeshComponent" && target.classId !== "DynamicRuntimeMeshComponent") ||
        !host.canInvokeOwner(target)) return null;
      const guid = typeof materialGuid === "string" ? materialGuid.trim() : "";
      if (guid && services.prepareAssets && services.getAssetLoadState?.(guid) !== "ready") {
        throw new Error(`Material ${guid} is not prepared; use Set Material Instance (ctx.setMeshMaterialAsync), or load the Material first with Load Asset (Async)`);
      }
      host.materials.settleReplacement(host.materials.beginMaterialReplacement(target, "material"));
      // Re-applying the asset a preload holds keeps that preload; re-applying the current asset keeps its runtime parameter values.
      host.materials.releaseMaterialPreloadUnlessHolding(target, "material", guid);
      if (target.getVariable("materialGuid") !== guid) {
        const previous = target.getVariable("materialObject");
        if (previous instanceof MaterialObject) host.materials.releaseMaterialPreloads(previous);
        target.setVariable("materialGuid", guid);
        host.applyComponentVariable(target, "materialGuid", guid);
      }
      return (target.getVariable("materialObject") as MaterialObject | null) ?? null;
    },
    getMaterialAsset: (material) => {
      // A post-process pass's object is valid while its pass is there.
      if (material instanceof PostProcessMaterialObject) return material.isCurrent() ? material.materialAssetGuid : null;
      return material instanceof MaterialObject && !material.destroyed ? material.materialAssetGuid : null;
    },
    setMaterialFloatParameter: (material, name, value) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return;
      host.materials.setMaterialParameter(material, name, { kind: "float", value });
    },
    setMaterialColorParameter: (material, name, value) => {
      if (!value || typeof value !== "object") return;
      const rgba: [number, number, number, number] = [
        value.x,
        value.y,
        value.z,
        value.w,
      ];
      if (
        !rgba.every(
          (channel) =>
            typeof channel === "number" && Number.isFinite(channel),
        )
      )
        return;
      host.materials.setMaterialParameter(material, name, {
        kind: "color",
        value: rgba,
      });
    },
    setMaterialVector2Parameter: (material, name, value) => setMaterialVector(material, name, value, 2),
    setMaterialVector3Parameter: (material, name, value) => setMaterialVector(material, name, value, 3),
    setMaterialVector4Parameter: (material, name, value) => setMaterialVector(material, name, value, 4),
    setMaterialTextureParameter: (material, name, value) => {
      if (value !== null && typeof value !== "string") return;
      if (value && services.prepareAssets && services.getAssetLoadState?.(value.trim()) !== "ready") {
        throw new Error(`Texture ${value} is not prepared; use Set Material Texture Parameter (ctx.setMaterialTextureParameterAsync), or load the Texture first with Load Asset (Async)`);
      }
      const textureAssetGuid = value?.trim() || null;
      if (textureAssetGuid) host.materials.refuseWrongTextureKind(material, name, textureAssetGuid);
      if (material instanceof MaterialObject || material instanceof PostProcessMaterialObject) {
        const key = `texture:${name.trim()}`;
        host.materials.settleReplacement(host.materials.beginMaterialReplacement(material, key));
        // Binding the texture a preload holds keeps that preload.
        host.materials.releaseMaterialPreloadUnlessHolding(material, key, textureAssetGuid ?? "");
      }
      host.materials.setMaterialParameter(material, name, { kind: "texture", textureAssetGuid });
    },
    eulerScratch: EULER_SCRATCH,
    rotatorToQuat,
    rotatorToQuatScalar: eulerToQuatScratch,
    quatToRotator,
    quatToRotatorScalar: quatToEulerScratch,
    combineRotators,
    combineRotatorsScalar: combineRotatorsScratch,
    inverseRotator,
    inverseRotatorScalar: inverseRotatorScratch,
    deltaRotator,
    deltaRotatorScalar: deltaRotatorScratch,
    lerpRotator,
    lerpRotatorScalar: lerpRotatorScratch,
    rotatorForward,
    rotatorRight,
    rotatorUp,
    rotatorAxisScalar: rotatorAxisScratch,
    lookAtRotator,
    lookAtRotatorScalar: lookAtRotatorScratch,
    multiplyQuats,
    multiplyQuatsScalar: multiplyQuatsScratch,
    inverseQuat,
    inverseQuatScalar: inverseQuatScratch,
    slerpQuats,
    slerpQuatsScalar: slerpQuatsScratch,
    quatRotateVector,
    quatRotateVecScalar: quatRotateVecScratch,
    normalizeQuat,
    normalizeQuatScalar: normalizeQuatScratch,
    randomInRange: (kind, min, max) => randomInRange(kind, min, max, host.rng),
    randomDraw: (draw, a, b) => drawRandom(host.rng, draw, a, b),
    seededRandomDraw: (reference, seed, draw, a, b) => {
      // Read through the reference, so a draw earlier in the same expression has already moved it on.
      const drawn = drawSeeded(reference?.get ? reference.get() : seed, draw, a, b);
      reference?.set(drawn.seed);
      return drawn.value;
    },
    getGlobalRandomSeed: () => host.rng.snapshot(),
    setGlobalRandomSeed: (seed) => {
      const next = normalizeRandomSeed(seed);
      host.rng.reset(next.Seed, next.Step);
    },
    randomSeedStep: (seed) => normalizeRandomSeed(seed).Step,
    clampToRange,
    isInRange,
    lerpFloatRange,
    mapFloatRange,
    evaluateCurve: (kind, curve, time) => evaluateCurveAnyOrder(kind, curve, Number(time)),
    getCurveObject: (kind, asset) => curveObjects.get(kind, asset),
    curveObjectValue: (kind, target, time) =>
      evaluateCurve(kind, curveObjectOf(target)?.curve ?? EMPTY_CURVE, Number(time)),
    curveObjectTimeRange: (target) => curveTimeRange(curveObjectOf(target)?.curve ?? EMPTY_CURVE),
    curveObjectValueRange: (target) => floatCurveValueRange(curveObjectOf(target)?.curve ?? EMPTY_CURVE),
    curveObjectKeyCount: (target) => curveObjectOf(target)?.curve.Keys.length ?? 0,
    timelineClipControl: (target, action, args) => {
      if (target instanceof TimelineClipObject && !target.destroyed && host.canInvokeOwner(target.owner)) {
        services.timelineClipControl?.(target, String(action), args ?? {});
      }
    },
    timelineClipState: (target, field) =>
      target instanceof TimelineClipObject ? timelineClipState(target, String(field)) : field === "playing" || field === "reversed" ? false : 0,
    getTimeline: (asset) => services.timeline?.(asset) ?? null,
    getTimelineClip: (target, documentGuid, clipId) => target instanceof TimelineObject && !target.destroyed
      ? services.timelineClips?.(target, { documentGuid: String(documentGuid), clipId: String(clipId) })[0] ?? null
      : null,
    getLoadedTimelineClips: (target) => target instanceof TimelineObject && !target.destroyed ? services.timelineClips?.(target) ?? [] : [],
    timelineProxy: (target, action, proxyId, args) => {
      if (target instanceof TimelineClipInstance && !target.destroyed) services.timelineProxy?.(target, String(action), String(proxyId), args ?? {});
    },
    timelineProxyGet: (target, proxyId) => target instanceof TimelineClipInstance && !target.destroyed
      ? services.timelineProxyGet?.(target, String(proxyId)) ?? []
      : [],
    curveObjectCurve: (kind, target) => {
      const object = curveObjectOf(target);
      return structuredClone(object && object.kind === kind ? object.curve : EMPTY_CURVE);
    },
    curveTimeRange,
    floatCurveValueRange,
    getAllActorsOfClass: (classId) => {
      const found: Actor[] = [];
      actorsOfClass(classId, found);
      return found;
    },
    getActorOfClass: (classId) => actorsOfClass(classId, null),
    attachActor: (child, parent) => {
      const actor = asActor(child);
      const target = asActor(parent);
      // Refuse before the bone detach so a rejected link changes nothing. A
      // destroyed parent is a stale reference and is refused the same way.
      // Attaching an actor to itself keeps its documented Detach behavior.
      if (target?.destroyed) return;
      if (actor && !actor.destroyed && target && target.guid !== actor.guid &&
        refuseParentCycle(services, actor, target, "Attach Actor")) return;
      if (actor && !actor.destroyed) services.attachToBone?.(actor, null, "");
      setActorLink(child, "parentId", parent);
    },
    detachActor: (child) => {
      const actor = asActor(child);
      if (actor && !actor.destroyed) services.attachToBone?.(actor, null, "");
      setActorLink(child, "parentId", null);
    },
    getParent: (actor) => readActorLink(services, actor, "parentId"),
    getActorName: (actor) => {
      const name = asActor(actor)?.getVariable("name");
      return typeof name === "string" ? name : "";
    },
    setOwner: (actor, owner) => {
      setActorLink(actor, "ownerId", owner);
    },
    getOwner: (actor) => readActorLink(services, actor, "ownerId"),
    executeConsoleCommand: (command) =>
      services.executeConsoleCommand(command),
    getFirstComponentOfType: (classId) => componentsOfType(services, classId, null),
    getAllComponentsOfType: (classId) => {
      const found: ActorComponent[] = [];
      componentsOfType(services, classId, found);
      return found;
    },
    getSceneLoadingProgress: () =>
      clamp01(services.getSceneLoadingProgress?.() ?? 1),
    getTargetSceneName: (target) => services.getTargetSceneName?.(target) ?? "",
    releaseAssetLoad: (handle) => services.releaseAssetLoad?.(handle),
    getAssetLoadHandleState: (handle) => services.getAssetLoadHandleState?.(handle) ?? "Failed",
    getAssetLoadHandleProgress: (handle) => clamp01(services.getAssetLoadHandleProgress?.(handle) ?? 0),
    getAssetLoadState: (assetGuid) => assetLoadStateName(services.getAssetLoadState?.(assetGuid)),
    loadSceneAsync: (target) => { void services.loadScene?.(target, false).catch(reportFailedLoad); },
    unloadSceneAsync: (target) => { void services.unloadScene?.(target, false).catch(reportFailedLoad); },
    clearPersistentState: (target) => services.clearPersistentState?.(target),
    isSceneLoaded: (target) => services.isSceneLoaded?.(target) ?? false,
    getSceneLoadProgress: (target) => clamp01(services.getSceneLoadProgress?.(target) ?? 0),
    getSceneState: (target) => services.getSceneState?.(target) ?? "Unloaded",
    getProjectName: () => services.getProjectName?.() ?? "",
    getProjectVersion: () => services.getProjectVersion?.() ?? "",
    getBuildNumber: () => services.getBuildNumber?.() ?? 1,
    getDeltaSeconds: () => host.eventDeltaSeconds() ?? services.getDeltaSeconds?.() ?? 0,
    getFrameCount: () => services.getFrameCount?.() ?? 0,
    getTimeNow: () => utcTimeOfDay(Date.now()),
    getDateNow: () => utcCalendarDate(Date.now()),
    getTimeMs: () => Date.now(),
    getTimeDilation: () => services.getTimeDilation?.() ?? 1,
    setTimeDilation: (rate) => {
      const value = Number(rate);
      if (Number.isFinite(value)) services.setTimeDilation?.(value);
    },
    getGameTimeSeconds: () => services.getGameTimeSeconds?.() ?? 0,
    getRealTimeSeconds: () => services.getRealTimeSeconds?.() ?? 0,
    getFramesPerSecond: () => services.getFramesPerSecond?.() ?? 0,
    formatTime: (seconds) => formatTimeSeconds(Number(seconds)),
    addDaysToDate: (date, days) => addDaysToDate(date as Partial<CalendarDate> | null, Number(days)),
    daysBetweenDates: (from, to) => daysBetweenDates(from as Partial<CalendarDate> | null, to as Partial<CalendarDate> | null),
    getLocalTimeNow: () => localTimeOfDay(Date.now()),
    getLocalDateNow: () => localCalendarDate(Date.now()),
    setGamePaused: (paused) => services.setGamePaused?.(paused === true),
    isGamePaused: () => services.isGamePaused?.() ?? false,
    isLoading: () => services.isLoading?.() ?? false,
    setInputMode: (mode) => services.setInputMode?.(mode),
    getInputMode: () => services.getInputMode?.() ?? INPUT_MODE_LABELS[DEFAULT_INPUT_MODE],
    setMouseLock: (enabled) => services.setMouseLock?.(enabled === true),
    isMouseLocked: () => services.isMouseLocked?.() ?? false,
    quitGame: () => services.quitGame?.(),
    getPlatform: () => (services.environment ?? DEFAULT_GAME_ENVIRONMENT).platform,
    paletteColor: (value) => {
      const [x, y, z, w] = paletteColorRgba(services.colorPalettes ?? [], value).color;
      return { x, y, z, w };
    },
    isPaletteColorValid: (value) => paletteColorRgba(services.colorPalettes ?? [], value).valid,
    makePaletteColor: (paletteName, colorName) => paletteColorByName(services.colorPalettes ?? [], paletteName, colorName),
    paletteColorNames: (paletteName) =>
      findColorPaletteByName(services.colorPalettes ?? [], paletteName)?.swatches.map((swatch) => swatch.name) ?? [],
    paletteNames: () => (services.colorPalettes ?? []).map((palette) => palette.name),
    isTouchDevice: () => (services.environment ?? DEFAULT_GAME_ENVIRONMENT).touchDevice,
    isInEditor: () => (services.environment ?? DEFAULT_GAME_ENVIRONMENT).inEditor,
    isDevelopmentBuild: () => (services.environment ?? DEFAULT_GAME_ENVIRONMENT).developmentBuild,
    getViewportSize: () => {
      const size = services.getViewportSize?.();
      return { x: size?.width ?? 0, y: size?.height ?? 0 };
    },
    getLocale: scriptLocale,
    copyToClipboard: (text) => services.copyToClipboard?.(typeof text === "string" ? text : String(text ?? "")),
    openUrl: (url) => {
      const address = webAddress(url);
      if (address) services.openUrl?.(address);
      else services.log("warning", "Script", `Open URL opens only http and https addresses, not "${String(url ?? "")}".`);
    },
    newGuid: () => newGuid(),
    getSubsystem: (classId) => {
      const id = typeof classId === "string" ? classId.trim() : "";
      return id ? (services.getSubsystem?.(id) ?? null) : null;
    },
    getGameInstance: () => services.getGameInstance?.() ?? null,
    isA: (instance, classId) => {
      if (instance == null || typeof instance !== "object") return false;
      // A destroyed object is no longer any class: Cast fails and returns None.
      if ((instance as { destroyed?: unknown }).destroyed === true) return false;
      const id = (instance as { classId?: unknown }).classId;
      if (typeof id !== "string" || !id) return false;
      const target = String(classId ?? "");
      if (!target) return false;
      return services.classRegistry?.isA(id, target) ?? id === target;
    },
    getBlackboardValue: (target, key) => {
      const component = behaviourTreeComponentOf(target);
      // A key with no value, or none at all, reads as None rather than undefined.
      return (component ? services.behaviourTrees?.blackboardValue(component, String(key ?? "")).value : undefined) ?? null;
    },
    hasBlackboardKey: (target, key) => {
      const component = behaviourTreeComponentOf(target);
      return component ? services.behaviourTrees?.blackboardValue(component, String(key ?? "")).found ?? false : false;
    },
    setBlackboardValue: (target, key, value) => {
      const component = behaviourTreeComponentOf(target);
      if (component) services.behaviourTrees?.setBlackboardValue(component, String(key ?? ""), value);
    },
    getAnimGraphVariable: (target, name) => {
      const component = animationGraphComponentOf(target);
      if (!component) {
        reportMissingComponent(target, 'Get Anim Graph Variable reads nothing from "{name}": it is not an Animation Graph component.');
        return undefined;
      }
      const key = String(name ?? "");
      undeclaredAnimVariable("Get Anim Graph Variable", component, key);
      return services.animGraphs?.readVariable ? services.animGraphs.readVariable(component, key) : component.getVariable(classVariableKey(key));
    },
    setAnimGraphVariable: (target, name, value) => {
      const component = animationGraphComponentOf(target);
      if (!component) {
        reportMissingComponent(target, 'Set Anim Graph Variable has no effect on "{name}": it is not an Animation Graph component.');
        return;
      }
      const key = String(name ?? "");
      if (undeclaredAnimVariable("Set Anim Graph Variable", component, key)) return;
      const refused = services.animGraphs?.refusedEnumValue?.(component, key, value);
      if (refused) {
        const given = typeof value === "string" ? `"${value}"` : String(value);
        reportAnimVariable(component, `value\0${key}\0${given}`, (actor) => `Set Anim Graph Variable: ${given} is not a member of the Enum of the variable "${key}" in the Animation Graph "${refused.graph}" of ${actor}, so it keeps its value.${
          refused.members.length > 0 ? ` Use one of: ${refused.members.join(", ")}.` : " The Enum has no members."}`);
        return;
      }
      component.setVariable(classVariableKey(key), value);
    },
    getAnimGraphCurrentState: (target) =>
      services.animGraphs?.getCurrentState(target) ?? null,
    jumpAnimGraphState: (target, state) => {
      services.animGraphs?.jumpToState(target, String(state ?? ""));
    },
    playSlotAnimation: (target, animation, slotName, blendInTime, blendOutTime, playRate, loopCount, startTime) =>
      services.animGraphs?.playSlotAnimation(target, {
        animation: typeof animation === "string" ? animation : "",
        slot: String(slotName ?? ""),
        blendInSeconds: Number(blendInTime ?? 0.25),
        blendOutSeconds: Number(blendOutTime ?? 0.25),
        playRate: Number(playRate ?? 1),
        loopCount: Number(loopCount ?? 1),
        startSeconds: Number(startTime ?? 0),
      }, host.assetLoads) ?? 0,
    stopSlotAnimation: (target, slotName, blendOutTime) => {
      services.animGraphs?.stopSlotAnimation(target, String(slotName ?? ""), Number(blendOutTime ?? 0.25));
    },
    isSlotActive: (target, slotName) => services.animGraphs?.isSlotActive(target, String(slotName ?? "")) ?? false,
    getAnimGraphTickMode: (target) =>
      ANIMATION_TICK_MODE_LABELS[parseAnimationTickMode(animationGraphComponentOf(target)?.getVariable(ANIMATION_TICK_MODE_PROPERTY))],
    setAnimGraphTickMode: (target, tickMode) => {
      animationGraphComponentOf(target)?.setVariable(ANIMATION_TICK_MODE_PROPERTY, parseAnimationTickMode(tickMode));
    },
    setChannelVolume: (channelGuid, volume) => {
      services.setChannelVolume?.(
        String(channelGuid ?? ""),
        Number(volume ?? 1),
      );
    },
    setGlobalVolume: (volume) => {
      services.setGlobalVolume?.(Number(volume ?? 1));
    },
    changeScene: (scene) => {
      services.changeScene?.(scene);
    },
    createSceneLayer: (assetGuid, zOrder) =>
      services.createSceneLayer?.(String(assetGuid ?? ""), Number(zOrder) || 0) ??
      null,
    removeSceneLayer: (layer) => {
      const guid = sceneLayerGuidOf(layer);
      if (guid) services.removeSceneLayer?.(guid);
    },
    clearSceneLayers: () => {
      services.clearSceneLayers?.();
    },
    registerSceneLayerPostProcess: (materialGuid) => {
      const registered = services.registerSceneLayerPostProcess?.(String(materialGuid ?? ""));
      // The same Material Object Get Post-Process Entry returns for the new pass.
      return registered ? services.getPostProcessEntry?.(registered.owner, registered.entryId) ?? null : null;
    },
    unregisterSceneLayerPostProcess: (materialGuid) => {
      services.unregisterSceneLayerPostProcess?.(String(materialGuid ?? ""));
      host.materials.releaseRetiredPostProcessPreloads();
    },
    registerScenePostProcess: (materialGuid) => {
      const registered = services.registerScenePostProcess?.(String(materialGuid ?? ""));
      return registered ? services.getPostProcessEntry?.(registered.owner, registered.entryId) ?? null : null;
    },
    unregisterScenePostProcess: (materialGuid) => {
      services.unregisterScenePostProcess?.(String(materialGuid ?? ""));
      host.materials.releaseRetiredPostProcessPreloads();
    },
    getOwningSceneLayer: (target) => services.getOwningSceneLayer?.(target instanceof EngineObject ? target : null) ?? null,
    getSceneLayerZOrder: (layer) => layer instanceof SceneLayer && !layer.destroyed ? layer.zOrder : 0,
    setSceneLayerZOrder: (layer, zOrder) => {
      const guid = sceneLayerGuidOf(layer);
      const order = Number(zOrder);
      if (guid && Number.isFinite(order)) services.setSceneLayerZOrder?.(guid, order);
    },
    getLayoutBlock: (target, block) => scriptLayoutBlock(services.getWorld?.(), target, layoutBlockName(block)),
    getCanvasPosition: (target) => {
      const rect = services.sceneLayerLayoutRect?.(target);
      return rect ? { position: { x: rect.x, y: rect.y }, size: { x: rect.width, y: rect.height } }
        : { position: { x: 0, y: 0 }, size: { x: 0, y: 0 } };
    },
    canvasToDrawnLocation: (target, location) => convertCanvasLocation("Canvas to Drawn Location", target, location, true),
    drawnToCanvasLocation: (target, location) => convertCanvasLocation("Drawn to Canvas Location", target, location, false),
    setLayoutBlock: (target, block, fields) => setScriptLayoutBlock(target, layoutBlockName(block), fields ?? {}, (owner, name, value) => {
      if (owner instanceof ActorComponent) { host.writeComponentVariable(owner, name, value); return; }
      owner.setVariable(name, value);
      services.requestSceneLayerLayout?.(name === "layoutSlot" ? owner : undefined);
    }, services.getWorld?.(), (message) => {
      // A layout write in a loop would repeat its warning every frame: each is reported once.
      if (layoutWarnings.has(message)) return;
      layoutWarnings.add(message);
      services.log("warning", "Script", message);
    }),
    getScalability: () => services.getScalability?.() ?? null,
    requestScalability: (request) => services.requestScalability?.(request) ?? {
      revision: 0, status: "unsupported", message: "Scalability requires an active Play or player session.",
    },
    possessCamera: (target) => {
      services.possessCamera?.(target);
    },
    possessCameraWithBlend: (target, seconds, curve) => {
      services.possessCamera?.(target, { seconds: Number(seconds), curve: typeof curve === "string" ? curve : "linear" });
    },
    getSceneCameraManager: () => services.getSceneCameraManager?.() ?? null,
    getRenderTargetMode: (guid) => typeof guid === "string" ? services.getRenderTargetMode?.(guid) ?? "SceneColor" : "SceneColor",
    getRenderTargetTextureTarget: (guid) => typeof guid === "string" ? services.getRenderTargetTextureTarget?.(guid) ?? null : null,
    convertTextureToSprite: (guid) => {
      const texture = typeof guid === "string" ? guid.trim() : "";
      // A Render Target Texture is drawn by the renderer, never loaded as an image a Sprite can show.
      if (!texture || services.getAssetCatalog?.()?.getAssetData(texture)?.Type === "RenderTargetTexture") return "";
      return textureSpriteId(texture);
    },
    captureRenderTarget: (target) => {
      const component = captureComponent(target);
      if (!component?.owner) return;
      if (host.canInvokeOwner(component)) services.captureRenderTarget?.(component.owner);
      else services.runOnceSpawned?.(component, () => members.captureRenderTarget(target));
    },
    recaptureReflectionProbes: () => services.recaptureReflectionProbes?.(),
    getRenderTargetCaptureProperty: (target, key) => {
      const component = captureComponent(target);
      if (!component || !host.canInvokeOwner(component)) return createDefaultRenderTargetCaptureProperties()[key];
      if (key === "actorIds") return captureActorReferences(component, (id) => services.findActor?.(id));
      // A Render Target still loading reads back as set, as Set Variable's does.
      const pending = host.assetLoads.pendingValue(component, key);
      return pending ? pending.value : captureProperties(component)[key];
    },
    setRenderTargetCaptureProperty: (target, key, value) => {
      const component = captureComponent(target);
      if (!component) return;
      if (!host.canInvokeOwner(component)) {
        const given = copyPlainData(value);
        services.runOnceSpawned?.(component, () => members.setRenderTargetCaptureProperty(target, key, given));
        return;
      }
      const write = () => {
        if (setCaptureProperty(component, key, value, (id) => services.findActor?.(id))) host.applyComponentVariable(component, key, value);
      };
      if (!host.assetLoads.deferComponentWrite(component, key, value, null, write)) write();
    },
    getCameraFieldOfView: (target) =>
      Number(cameraComponentOf(target)?.getVariable("fieldOfView") ?? 60),
    setCameraFieldOfView: (target, fov) => writeIllumination(target, cameraComponentOf(target), "fieldOfView", Number(fov), "Set Field of View"),
    // The view's half-height as drawn: with pixel-matched cameras, the whole ratio the authored size picks.
    getCameraOrthographicSize: (target) => {
      const size = Number(cameraComponentOf(target)?.getVariable("orthographicSize") ?? DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE);
      return services.cameraViewHalfHeight?.(size) ?? size;
    },
    setCameraOrthographicSize: (target, size) =>
      writeIllumination(target, cameraComponentOf(target), "orthographicSize", Number(size), "Set Orthographic Size"),
    setSpriteTint: (target, tint) => {
      const sprite = spriteComponentOf(target);
      if (!sprite) {
        reportMissingComponent(target, 'Set Sprite Tint has no effect on "{name}": it has no Sprite component.');
        return;
      }
      const color = tint as { x?: unknown; y?: unknown; z?: unknown; w?: unknown } | null;
      const next = parseSpriteLook({ tint: [color?.x, color?.y, color?.z, color?.w] }).tint;
      const current = parseSpriteLook({ tint: sprite.getVariable("tint") }).tint;
      if (next.every((channel, index) => channel === current[index])) return;
      sprite.setVariable("tint", next);
      host.applyComponentVariable(sprite, "tint", next);
    },
    setSpriteFlip: (target, flipX, flipY) => {
      const sprite = spriteComponentOf(target);
      if (!sprite) {
        reportMissingComponent(target, 'Set Sprite Flip has no effect on "{name}": it has no Sprite component.');
        return;
      }
      for (const [key, value] of [["flipX", flipX === true], ["flipY", flipY === true]] as const) {
        if ((sprite.getVariable(key) === true) === value) continue;
        sprite.setVariable(key, value);
        host.applyComponentVariable(sprite, key, value);
      }
    },
    getSpriteTint: (target) => {
      const sprite = spriteComponentOf(target);
      if (!sprite) reportMissingComponent(target, 'Get Sprite Tint reads nothing from "{name}": it has no Sprite component.');
      const [x, y, z, w] = parseSpriteLook({ tint: sprite?.getVariable("tint") }).tint;
      return { x, y, z, w };
    },
    getSpriteFlip: (target) => {
      const sprite = spriteComponentOf(target);
      if (!sprite) reportMissingComponent(target, 'Get Sprite Flip reads nothing from "{name}": it has no Sprite component.');
      return { flipX: sprite?.getVariable("flipX") === true, flipY: sprite?.getVariable("flipY") === true };
    },
    worldToTile: (target, location) => {
      const tiles = tilemapOf(target, "World to Tile");
      const point = finiteVector(location as never, 0);
      if (!tiles || !point) return { x: 0, y: 0, inBounds: false };
      const local = inverseTransformPoint(tiles.world, point);
      const x = Math.floor(local.x / tiles.tileWidth + tiles.pivot.x);
      const y = Math.floor(local.y / tiles.tileHeight + tiles.pivot.y);
      return { x, y, inBounds: tileInBounds(tiles.map, x, y) };
    },
    tileToWorld: (target, x, y) => {
      const tiles = tilemapOf(target, "Tile to World");
      const gx = Math.trunc(Number(x)), gy = Math.trunc(Number(y));
      if (!tiles || !Number.isFinite(gx) || !Number.isFinite(gy)) return { location: { x: 0, y: 0, z: 0 }, inBounds: false };
      const centre = { x: (gx + 0.5 - tiles.pivot.x) * tiles.tileWidth, y: (gy + 0.5 - tiles.pivot.y) * tiles.tileHeight, z: 0 };
      return { location: transformPoint(tiles.world, centre), inBounds: tileInBounds(tiles.map, gx, gy) };
    },
    getTile: (target, layerName, x, y) => {
      const tiles = tilemapOf(target, "Get Tile");
      const layer = tiles ? tilemapLayer(tiles, layerName, "Get Tile") : null;
      const gx = Math.trunc(Number(x)), gy = Math.trunc(Number(y));
      if (!tiles || !layer || !Number.isFinite(gx) || !Number.isFinite(gy) || !tileInBounds(tiles.map, gx, gy)) return { tileset: "", tileId: 0, hasTile: false };
      const identity = tilemapTileIdentity(tiles.map, getTile(tiles.map, layer.id, gx, gy));
      return identity ? { tileset: identity.guid, tileId: identity.localId, hasTile: true } : { tileset: "", tileId: 0, hasTile: false };
    },
    setTile: (target, layerName, x, y, tileset, tileId) => {
      const node = tileId === 0 && tileset === null ? "Clear Tile" : "Set Tile";
      const tiles = tilemapOf(target, node);
      const layer = tiles ? tilemapLayer(tiles, layerName, node) : null;
      const gx = Math.trunc(Number(x)), gy = Math.trunc(Number(y));
      if (!tiles || !layer || !Number.isFinite(gx) || !Number.isFinite(gy) || !tileInBounds(tiles.map, gx, gy)) return false;
      let gid = 0;
      if (node === "Set Tile") {
        const ref = tiles.map.tilesets.find((entry) => entry.guid === String(tileset ?? ""));
        const id = Math.trunc(Number(tileId));
        if (!ref) {
          reportMissingComponent(tiles.component, `Set Tile has no effect on "{name}": its Tilemap does not use that Tileset.`, "script.tilemap_tileset");
          return false;
        }
        // Tile Id 0 empties the cell, as Clear Tile does.
        if (!Number.isFinite(id) || id < 0 || id > ref.tileCount) return false;
        gid = encodeTileGid(ref.firstGid, id);
      }
      services.tilemapCells?.write(tiles.component, layer.id, gx, gy, gid);
      return true;
    },
    setColliderShape: (target, kind, size) => {
      if (!(target instanceof ActorComponent) || target.classId !== "ColliderComponent" || !target.owner) {
        const node = kind === "box" ? "Set Collider Box Shape" : kind === "sphere" ? "Set Collider Sphere Shape" : "Set Collider Capsule Shape";
        reportMissingComponent(target, `${node} has no effect on "{name}": it is not a Collider component.`);
        return;
      }
      const twoD = services.physicsWorldKindOf?.(target.owner) === "2d";
      // The Inspector's smallest size; a negative size is its length.
      const extent = (value: unknown, fallback: number) => {
        const n = Number(value);
        return Number.isFinite(n) ? Math.max(MIN_COLLIDER_EXTENT, Math.abs(n)) : fallback;
      };
      const half = 0.5 * UNITS_PER_METRE;
      let shape: Record<string, unknown>;
      if (kind === "box") {
        const extents = (size.halfExtents ?? {}) as { x?: unknown; y?: unknown; z?: unknown };
        shape = twoD
          ? { kind: "box2d", halfExtents: { x: extent(extents.x, half), y: extent(extents.y, half) } }
          : { kind: "box", halfExtents: { x: extent(extents.x, half), y: extent(extents.y, half), z: extent(extents.z, half) } };
      } else if (kind === "sphere") {
        shape = { kind: twoD ? "circle" : "sphere", radius: extent(size.radius, half) };
      } else {
        // Half Height may be 0: a capsule that is a sphere.
        const halfHeight = Number(size.halfHeight);
        shape = { kind: twoD ? "capsule2d" : "capsule", radius: extent(size.radius, 0.5 * half),
          halfHeight: Number.isFinite(halfHeight) ? Math.abs(halfHeight) : half };
      }
      target.setVariable("shape", shape);
      host.applyComponentVariable(target, "shape", shape);
    },
    setLightEnabled: (target, enabled) => writeIllumination(target, lightComponentOf(target), "enabled", Boolean(enabled), "Set Light Enabled"),
    setLightColor: (target, color) => writeIllumination(target, lightComponentOf(target), "color", [
      Number(color?.x ?? 1),
      Number(color?.y ?? 1),
      Number(color?.z ?? 1),
    ], "Set Light Color"),
    setLightIntensity: (target, intensity) => writeIllumination(target, lightComponentOf(target), "intensity", Number(intensity), "Set Light Intensity"),
    isLightEnabled: (target) => {
      const light = lightComponentOf(target);
      return !!light && light.getVariable("enabled") !== false;
    },
    getLightColor: (target) => {
      // Authored as an array; Set Color on the component leaves a Color.
      const color = lightComponentOf(target)?.getVariable("color") as Readonly<Record<string, unknown>> | null | undefined;
      const channel = (index: number, axis: string) => {
        const value = Number(color?.[index] ?? color?.[axis]);
        return Number.isFinite(value) ? value : 1;
      };
      return { x: channel(0, "x"), y: channel(1, "y"), z: channel(2, "z"), w: 1 };
    },
    getLightIntensity: (target) => {
      const light = lightComponentOf(target);
      return light ? Number(light.getVariable("intensity") ?? 1) : 0;
    },
    findPathTo: (from, to) => services.findPathTo?.(from, to) ?? [],
    isPathValid: (from, to) => services.isPathValid?.(from, to) ?? false,
    isNavigationBeingBuilt: () => services.isNavigationBeingBuilt?.() ?? false,
    getClosestNavigablePoint: (point) =>
      services.getClosestNavigablePoint?.(point) ?? null,
    getRandomPointInRadius: (center, radius) =>
      services.getRandomPointInRadius?.(center, radius) ?? null,
    addObstacle: (kind, pose, size) =>
      services.addObstacle?.(kind, pose, size) ?? "",
    removeObstacle: (id) => {
      services.removeObstacle?.(id);
    },
    ...createObjectMembers(services),
    ...createPhysicsMembers(services),
    playCameraShake: (asset, scale) => ({ Id: services.cameraShakes?.play(asset, { scale: scale ?? 1 }) ?? 0 }),
    playCameraShakeOnSceneLayer: (layer, asset, scale) => {
      const guid = layer instanceof SceneLayer && !layer.destroyed ? layer.guid : null;
      return { Id: guid ? services.cameraShakes?.play(asset, { target: guid, scale: scale ?? 1 }) ?? 0 : 0 };
    },
    playWorldCameraShake: (asset, epicenter, innerRadius, outerRadius, falloff) => {
      const point = finiteVector(epicenter as never, 0);
      const inner = Number(innerRadius), outer = Number(outerRadius), exponent = Number(falloff);
      if (!point || ![inner, outer, exponent].every(Number.isFinite)) return { Id: 0 };
      return { Id: services.cameraShakes?.play(asset, { world: { epicenter: point, inner, outer, falloff: exponent } }) ?? 0 };
    },
    stopCameraShake: (handle, immediately) => {
      const id = handleId(handle);
      if (id) services.cameraShakes?.stop(id, immediately === true);
    },
    stopAllCameraShakes: (immediately) => services.cameraShakes?.stopAll(immediately === true),
    setCameraShakePaused: (handle, paused) => {
      const id = handleId(handle);
      if (id) services.cameraShakes?.setPaused(id, paused === true);
    },
    setCameraShakeScale: (handle, scale) => {
      const id = handleId(handle);
      if (id) services.cameraShakes?.setScale(id, scale);
    },
    isCameraShakePlaying: (handle) => {
      const id = handleId(handle);
      return id ? services.cameraShakes?.isPlaying(id) ?? false : false;
    },
    isCameraShakePaused: (handle) => {
      const id = handleId(handle);
      return id ? services.cameraShakes?.isPaused(id) ?? false : false;
    },
    stopSoundHandle: (handle) => {
      const voiceId = soundVoiceId(handle);
      if (voiceId && services.soundVoices?.isPlaying(voiceId)) services.stopSound?.(voiceId);
    },
    setSoundVolume: (handle, volume) => {
      const voiceId = soundVoiceId(handle);
      if (voiceId) services.soundVoices?.setVolume(voiceId, unitVolume(volume, 1));
    },
    setSoundPitch: (handle, pitch) => {
      const voiceId = soundVoiceId(handle);
      const value = Number(pitch);
      if (voiceId && Number.isFinite(value)) services.soundVoices?.setPitch(voiceId, value);
    },
    fadeInSound: (handle, seconds, volume) => {
      const voiceId = soundVoiceId(handle);
      if (voiceId) services.soundVoices?.fade(voiceId, Number(seconds), unitVolume(volume, 1), { from: 0 });
    },
    fadeOutSound: (handle, seconds) => {
      const voiceId = soundVoiceId(handle);
      if (voiceId) services.soundVoices?.fade(voiceId, Number(seconds), 0, { stopAtEnd: true });
    },
    isSoundPlaying: (handle) => {
      const voiceId = soundVoiceId(handle);
      return voiceId ? services.soundVoices?.isPlaying(voiceId) ?? false : false;
    },
    getSoundVolume: (handle) => {
      const voiceId = soundVoiceId(handle);
      return voiceId ? services.soundVoices?.volume(voiceId) ?? 0 : 0;
    },
    getSoundPitch: (handle) => {
      const voiceId = soundVoiceId(handle);
      return voiceId ? services.soundVoices?.pitch(voiceId) ?? 0 : 0;
    },
    pauseSound: (handle) => {
      const voiceId = soundVoiceId(handle);
      if (voiceId) services.soundVoices?.setPaused(voiceId, true);
    },
    resumeSound: (handle) => {
      const voiceId = soundVoiceId(handle);
      if (voiceId) services.soundVoices?.setPaused(voiceId, false);
    },
    isSoundPaused: (handle) => {
      const voiceId = soundVoiceId(handle);
      return voiceId ? services.soundVoices?.isPaused(voiceId) ?? false : false;
    },
    getChannelVolume: (channelGuid) => services.channelVolume?.(String(channelGuid ?? "")) ?? 1,
    getGlobalVolume: () => services.globalVolume?.() ?? 1,
    // The sampler clamps Alpha to 0..1 and reads a non-finite one as 0.
    easeAlpha: (curve, alpha) => sampleEasingCurve(parseEasingCurve(curve), Number(alpha)),
    clearTimer: (handle) => services.timers?.clear(timerId(handle)),
    setTimerPaused: (handle, paused) => services.timers?.setPaused(timerId(handle), paused === true),
    timerExists: (handle) => services.timers?.exists(timerId(handle)) ?? false,
    isTimerActive: (handle) => services.timers?.isActive(timerId(handle)) ?? false,
    isTimerPaused: (handle) => services.timers?.isPaused(timerId(handle)) ?? false,
    timerRemaining: (handle) => services.timers?.remaining(timerId(handle)) ?? -1,
    timerElapsed: (handle) => services.timers?.elapsed(timerId(handle)) ?? -1,
  };
  return members;
}

const EMPTY_CURVE = { Keys: [], Before: "constant", After: "constant" } as const;

function curveObjectOf(target: unknown): CurveObject | null {
  return target instanceof CurveObject ? target : null;
}

/**
 * One read-only Curve Object per curve asset for the host's session. Objects are never registered for
 * collection; a reloaded payload updates the existing object, so references stay valid.
 */
class CurveObjectCache {
  private readonly objects = new Map<string, { entry: CurveAssetCatalogEntry; object: CurveObject }>();
  private readonly catalog: () => ReadonlyMap<string, CurveAssetCatalogEntry> | undefined;

  constructor(catalog: () => ReadonlyMap<string, CurveAssetCatalogEntry> | undefined) {
    this.catalog = catalog;
  }

  get(kind: CurveKind, asset: unknown): CurveObject | null {
    const guid = typeof asset === "string" ? asset.trim() : "";
    const entry = guid ? this.catalog()?.get(guid) : undefined;
    if (!entry || curveKindForAssetType(entry.type) !== kind) return null;
    const cached = this.objects.get(guid);
    if (cached) {
      if (cached.entry !== entry) {
        cached.object.replaceCurve(entry.payload.curve);
        cached.entry = entry;
      }
      return cached.object;
    }
    const object = new CurveObject(kind, guid, entry.payload.curve);
    this.objects.set(guid, { entry, object });
    return object;
  }
}

/** A Timer Handle's id; anything else is 0, no timer. */
function timerId(handle: unknown): number {
  const id = Number((handle as { Id?: unknown } | null | undefined)?.Id);
  return Number.isInteger(id) && id > 0 ? id : 0;
}
