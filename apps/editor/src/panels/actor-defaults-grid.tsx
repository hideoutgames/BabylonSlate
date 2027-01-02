import { useEffect, useMemo, useRef, useState } from "react";
import { DocumentationOwnerContext, PropertyGrid, walkAncestry, type PropertyRow } from "@haptic/editor-kit";
import {
  ACTOR_TAGS_PROPERTY,
  MAX_ACTOR_TICK_INTERVAL_SECONDS,
  normalizeActorTickInterval,
  normalizeTagContainer,
  resolveActorDefaults,
  resolveActorTags,
  resolveGameInstanceDefaults,
  type ActorDefaults,
  type GameInstanceDefaults,
  type SerializedGraph,
  type TagContainer,
} from "@haptic/core";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import { classIdFromClassAsset, classParentLookup } from "../lib/content-browser-helpers";
import { followingRows, withoutOverride } from "../lib/override-row";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { GUIDE_OWNERS } from "../lib/documentation-targets";

/** Open Class tabs override saved ancestor Actor Defaults. */
const CLASS_KINDS = ["graph"] as const;

type ActorDefaultFlag = "generateHitEvents" | "generateOverlapEvents" | "tickOnPause" | "beginPlayOnLoad";

/** The defaults a Class document carries for its instances. */
type ClassDefaults = Pick<SerializedGraph, "actorDefaults" | "gameInstanceDefaults">;

/**
 * Each listed Class's ancestors, nearest first, and the defaults each ancestor Class
 * authors. Open Class tabs override saved ancestors.
 */
function useClassAncestorDefaults(classIds: readonly string[]): { ancestry: ReadonlyMap<string, string[]>; defaultsOf: Record<string, ClassDefaults | undefined> } {
  const { loadGraphDocument } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const classDocuments = useOpenDocumentsOfKinds(CLASS_KINDS);
  const assets = useMemo(() => { void registryEpoch; return assetRegistry?.list() ?? []; }, [assetRegistry, registryEpoch]);
  // Keyed by the ids, not the array, so callers may pass a fresh list each render.
  const classKey = [...new Set(classIds)].join("\n");
  const ancestry = useMemo(() => {
    const parentOf = classParentLookup(assets);
    return new Map(classKey.split("\n").filter(Boolean).map(id => [id, walkAncestry(id, parentOf)] as const));
  }, [assets, classKey]);
  const ancestorAssets = useMemo(() => {
    const ids = new Set([...ancestry.values()].flat());
    return assets.filter(asset => asset.header.type === "Class" && ids.has(classIdFromClassAsset(asset)));
  }, [ancestry, assets]);
  // Closed ancestors are read from disk only when that set changes, not on every edit to an open Class.
  const closedAncestorPaths = ancestorAssets
    .filter(asset => !classDocuments.some(doc => doc.ref.path === asset.path))
    .map(asset => asset.path)
    .join("\n");
  const [savedDefaults, setSavedDefaults] = useState<Record<string, ClassDefaults | undefined>>({});
  useEffect(() => {
    let active = true;
    const closed = new Set(closedAncestorPaths.split("\n"));
    void Promise.all(ancestorAssets.filter(asset => closed.has(asset.path)).map(async asset => {
      const graph = await loadGraphDocument(asset.path).catch(() => null);
      return [classIdFromClassAsset(asset), classDefaultsOf(graph)] as const;
    })).then(entries => {
      // Nothing loaded keeps the same state, so a Class without saved ancestors never re-renders its host.
      if (active) setSavedDefaults(previous => entries.length === 0 && Object.keys(previous).length === 0 ? previous : Object.fromEntries(entries));
    });
    return () => { active = false; };
  }, [ancestorAssets, closedAncestorPaths, loadGraphDocument]);
  const openDefaults = useMemo(() => Object.fromEntries(ancestorAssets.flatMap(asset => {
    const doc = classDocuments.find(entry => entry.ref.path === asset.path);
    return doc ? [[classIdFromClassAsset(asset), classDefaultsOf(doc.content as SerializedGraph | null)] as const] : [];
  })), [ancestorAssets, classDocuments]);
  // A Class whose tab closes keeps its last open values until the disk read of it lands.
  const lastOpenDefaults = useRef<Record<string, ClassDefaults | undefined>>({});
  useEffect(() => { Object.assign(lastOpenDefaults.current, openDefaults); }, [openDefaults]);
  const defaultsOf = useMemo(
    () => ({ ...lastOpenDefaults.current, ...savedDefaults, ...openDefaults }),
    [openDefaults, savedDefaults],
  );
  return { ancestry, defaultsOf };
}

/** The ancestors of `parentClass`, nearest first, and the defaults each ancestor Class authors. */
function useAncestorClassDefaults(parentClass: string): { ancestors: string[]; defaultsOf: Record<string, ClassDefaults | undefined> } {
  const { ancestry, defaultsOf } = useClassAncestorDefaults([parentClass]);
  return { ancestors: ancestry.get(parentClass) ?? [], defaultsOf };
}

/**
 * The Tags each listed Class gives its actors: its own Actor Defaults, else the nearest
 * ancestor's. Read a Class not in the list and it gives none.
 */
export function useInheritedActorTags(classIds: readonly string[]): (classId: string) => TagContainer {
  const { ancestry, defaultsOf } = useClassAncestorDefaults(classIds);
  return useMemo(() => {
    const tags = new Map([...ancestry].map(([id, ancestors]) =>
      [id, resolveActorTags(ancestors.map(ancestor => defaultsOf[ancestor]?.actorDefaults))] as const));
    const none = resolveActorTags([]);
    return (classId: string) => tags.get(classId) ?? none;
  }, [ancestry, defaultsOf]);
}

/** Two TagContainers hold the same Tags, in any order. */
export function sameActorTags(a: TagContainer, b: TagContainer): boolean {
  const left = new Set(normalizeTagContainer(a).Tags);
  const right = normalizeTagContainer(b).Tags;
  return left.size === right.length && right.every(tag => left.has(tag));
}

/**
 * `properties` with the Tags set, or without them when they equal the inherited ones, so the placed
 * actor or child Class keeps following its Class. Empty properties are dropped.
 */
export function withActorTags(
  properties: Record<string, unknown> | undefined,
  tags: TagContainer,
  inherited: TagContainer,
): Record<string, unknown> | undefined {
  const next = { ...properties };
  if (sameActorTags(tags, inherited)) delete next[ACTOR_TAGS_PROPERTY];
  else next[ACTOR_TAGS_PROPERTY] = normalizeTagContainer(tags);
  return Object.keys(next).length > 0 ? next : undefined;
}

function classDefaultsOf(graph: SerializedGraph | null | undefined): ClassDefaults | undefined {
  return graph ? { actorDefaults: graph.actorDefaults, gameInstanceDefaults: graph.gameInstanceDefaults } : undefined;
}

/** Actor Defaults authored on Prefab Root; omitted values inherit from the parent Class. */
export function ActorDefaultsGrid({
  parentClass,
  defaults,
  onChange,
}: {
  parentClass: string;
  defaults: ActorDefaults;
  onChange: (next: ActorDefaults) => void;
}) {
  const { ancestors, defaultsOf } = useAncestorClassDefaults(parentClass);
  const inherited = resolveActorDefaults(ancestors.map(id => defaultsOf[id]?.actorDefaults));
  const inheritedTags = resolveActorTags(ancestors.map(id => defaultsOf[id]?.actorDefaults));
  const ownTags = defaults.properties?.[ACTOR_TAGS_PROPERTY];

  const writeTags = (tags: TagContainer) => {
    const next = { ...defaults };
    const properties = withActorTags(defaults.properties, tags, inheritedTags);
    if (properties) next.properties = properties;
    else delete next.properties;
    onChange(next);
  };
  const writeFlag = (key: ActorDefaultFlag, value: boolean) => {
    const next = { ...defaults };
    if (value === inherited[key]) delete next[key];
    else next[key] = value;
    onChange(next);
  };
  /** Whether this Class sets the default itself, equal to its parent's or not, and Reset removing it. */
  const own = (key: Exclude<keyof ActorDefaults, "properties">) => ({
    overridden: defaults[key] !== undefined,
    onReset: () => onChange(withoutOverride(defaults, key)),
  });
  const flagRow = (key: ActorDefaultFlag, label: string): PropertyRow => ({
    ...own(key),
    id: key,
    kind: "boolean",
    label,
    value: defaults[key] ?? inherited[key],
    defaultValue: inherited[key],
    onChange: (value: boolean) => writeFlag(key, value),
  });
  const eventTick = defaults.eventTick ? defaults.eventTick === "enabled" : inherited.eventTick;
  const ownTickInterval = normalizeActorTickInterval(defaults.tickInterval);

  return (
    <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.classSettings}>
    <PropertyGrid
      title="Actor Defaults"
      data-testid="inspector-actor-defaults"
      rows={followingRows([
        flagRow("generateHitEvents", "Generate Hit Events"),
        flagRow("generateOverlapEvents", "Generate Overlap Events"),
        {
          ...flagRow("tickOnPause", "Tick on Pause"),
          description: "Keep ticking, with this actor's components, Delays and tweens, while the game is paused.",
        },
        // No save holds what is in a Scene Layer.
        ...(ancestors.includes("SceneLayerActor") ? [] : [{
          ...flagRow("beginPlayOnLoad", "Begin Play on Load"),
          description: "Run Event Begin Play on an actor that Load Game makes, before its saved values are put back.",
        }]),
        {
          id: "actorTags",
          kind: "tag-container",
          label: "Tags",
          value: ownTags === undefined ? inheritedTags : normalizeTagContainer(ownTags),
          defaultValue: inheritedTags,
          overridden: ownTags !== undefined,
          onReset: () => writeTags(inheritedTags),
          description: "Tags every actor of this Class starts with; a placed actor can change its own.",
          onChange: writeTags,
        },
        {
          ...own("eventTick"),
          id: "eventTick",
          kind: "boolean",
          label: "Event Tick",
          value: eventTick,
          defaultValue: inherited.eventTick,
          onChange: (value: boolean) => {
            const next = { ...defaults };
            if (value === inherited.eventTick) delete next.eventTick;
            else next.eventTick = value ? "enabled" : "disabled";
            onChange(next);
          },
        },
        {
          ...own("tickInterval"),
          id: "tickInterval",
          kind: "number",
          label: "Tick Interval",
          unit: "s",
          value: ownTickInterval ?? inherited.tickInterval,
          defaultValue: inherited.tickInterval,
          min: 0,
          max: MAX_ACTOR_TICK_INTERVAL_SECONDS,
          precision: 3,
          disabled: !eventTick,
          description: "Game time between this actor's Event Ticks (0 is every frame); input events still run every frame.",
          onChange: (value: number) => {
            const next = { ...defaults };
            const interval = normalizeActorTickInterval(value);
            if (interval === undefined || interval === inherited.tickInterval) delete next.tickInterval;
            else next.tickInterval = interval;
            onChange(next);
          },
        },
      ])}
    />
    </DocumentationOwnerContext.Provider>
  );
}

/** Game Instance class defaults; omitted values inherit from the parent Class. */
export function GameInstanceDefaultsGrid({
  parentClass,
  defaults,
  onChange,
}: {
  parentClass: string;
  defaults: GameInstanceDefaults;
  onChange: (next: GameInstanceDefaults) => void;
}) {
  const { ancestors, defaultsOf } = useAncestorClassDefaults(parentClass);
  const inherited = resolveGameInstanceDefaults(ancestors.map(id => defaultsOf[id]?.gameInstanceDefaults));
  return (
    <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.classSettings}>
    <PropertyGrid
      title="Game Instance Defaults"
      data-testid="inspector-game-instance-defaults"
      rows={followingRows([{
        id: "tickOnPause",
        kind: "boolean",
        label: "Tick on Pause",
        description: "Keep ticking, with the Game Instance's Delays and tweens, while the game is paused.",
        value: defaults.tickOnPause ?? inherited.tickOnPause,
        overridden: defaults.tickOnPause !== undefined,
        onReset: () => onChange(withoutOverride(defaults, "tickOnPause")),
        defaultValue: inherited.tickOnPause,
        onChange: (value: boolean) => {
          const next = { ...defaults };
          if (value === inherited.tickOnPause) delete next.tickOnPause;
          else next.tickOnPause = value;
          onChange(next);
        },
      }])}
    />
    </DocumentationOwnerContext.Provider>
  );
}
