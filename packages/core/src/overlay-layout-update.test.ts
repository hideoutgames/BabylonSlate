import { describe, expect, it } from "vitest";
import { keepOverlayLayout, overlayLayoutTraits, overlayTextMeasuresAlike, resolveOverlayLayout, OVERLAY_LAYOUT_REVEALED_KEY, type KeptOverlayLayout, type OverlayLayoutOptions } from "./overlay-layout";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import type { Text2DFontSource } from "./text2d-layout";

const component = (id: string, classId: string, properties: Record<string, unknown> = {}, parentId: string | null = null): SerializedComponent => ({ id, classId, properties, parentId, transform: identitySerializedTransform() });
function actor(id: string, components: SerializedComponent[], parentId: string | null = null): SerializedActor {
  return { ...createActor("SceneLayerActor", id), id, parentId, components };
}
/** Digits and letters of different widths, so words of one length measure differently. */
const source: Text2DFontSource = {
  glyph: (_stack, ch) => ({ width: ch === " " ? 40 : 30 + (ch.charCodeAt(0) % 7) * 9, ascent: 70, descent: 20 }),
  pixelGlyph: () => null,
  pixelLine: () => null,
};

const SEEDS = Number(process.env.HAPTIC_LAYOUT_SEEDS) || 150;

/** A small seeded generator (mulberry32). */
function seeded(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (count: number) => Math.floor(next() * count);
  return { next, int, chance: (share: number) => next() < share, pick: <T>(list: readonly T[]): T => list[int(list.length)]! };
}
type Random = ReturnType<typeof seeded>;

const BOXES = ["2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent", "2DScrollBoxComponent", "2DSafeAreaComponent", "2DMaskPanelComponent", "2DSizeBoxComponent",
  "2DScaleBoxComponent", "2DWrapBoxComponent", "2DUniformGridComponent", "2DGridPanelComponent", "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DNamedSlotComponent"];
const LEAVES = ["2DTextComponent", "2DTextComponent", "2DTextComponent", "2DRichTextComponent", "2DTextureComponent", "2DPanelComponent", "2DMaterialComponent", "2DButtonComponent", "2DSliderComponent",
  "2DProgressBarComponent", "2DJoystickComponent", "2DPainterComponent", "2DSpacerComponent", "2DFocusTargetComponent", "2DBackgroundBlurComponent", "SpriteComponent", "MeshComponent"];

const words = (random: Random) => Array.from({ length: 1 + random.int(3) }, () => String(random.int(10 ** (1 + random.int(5))))).join(random.chance(0.2) ? "\n" : " ");
const maybe = (random: Random, share: number, value: () => unknown) => random.chance(share) ? value() : undefined;
const defined = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

function slot(random: Random) {
  return defined({
    horizontalAlignment: maybe(random, 0.5, () => random.pick(["left", "center", "right", "fill"])), verticalAlignment: maybe(random, 0.5, () => random.pick(["top", "center", "bottom", "fill"])),
    paddingLeft: maybe(random, 0.2, () => random.int(20)), paddingTop: maybe(random, 0.2, () => random.int(20)), size: maybe(random, 0.3, () => "fill"), fillWeight: maybe(random, 0.2, () => 1 + random.int(3)),
    fillEmptySpace: maybe(random, 0.2, () => true), row: maybe(random, 0.4, () => random.int(3)), column: maybe(random, 0.4, () => random.int(3)), rowSpan: maybe(random, 0.1, () => 2), columnSpan: maybe(random, 0.1, () => 2),
  });
}
const limits = (random: Random) => defined({ minWidth: maybe(random, 0.4, () => random.int(120)), maxWidth: maybe(random, 0.3, () => 60 + random.int(200)), minHeight: maybe(random, 0.4, () => random.int(80)), maxHeight: maybe(random, 0.3, () => 40 + random.int(200)) });
const container = (random: Random) => defined({ paddingLeft: maybe(random, 0.4, () => random.int(30)), paddingBottom: maybe(random, 0.4, () => random.int(30)), sizeToContent: maybe(random, 0.4, () => true), clipping: maybe(random, 0.4, () => random.pick(["clip", "overflow"])) });
/** The values a class's layout reads, some of them set. */
function values(random: Random, classId: string): Record<string, unknown> {
  const shared = {
    enabled: maybe(random, 0.04, () => false), visibility: maybe(random, 0.08, () => random.pick(["hidden", "collapsed", "hitTestInvisible", "selfHitTestInvisible"])),
    layoutSlot: maybe(random, 0.5, () => slot(random)), layoutSize: maybe(random, 0.15, () => limits(random)), layoutContainer: maybe(random, 0.2, () => container(random)),
  };
  if (classId.includes("Text")) return defined({ ...shared, text: words(random), size: 12 + random.int(30), wrapWidth: maybe(random, 0.3, () => 40 + random.int(200)), wrapHeight: maybe(random, 0.1, () => 20 + random.int(100)),
    autoWrap: maybe(random, 0.3, () => random.chance(0.5)), overflowPolicy: maybe(random, 0.3, () => random.pick(["clip", "ellipsis", "overflow"])), minDesiredWidth: maybe(random, 0.1, () => random.int(150)),
    ...(classId === "2DRichTextComponent" ? { [OVERLAY_LAYOUT_REVEALED_KEY]: maybe(random, 0.2, () => random.int(8)) } : {}) });
  if (BOXES.includes(classId)) return defined({ ...shared, width: 40 + random.int(500), height: 40 + random.int(400), widthMode: random.pick(["fixed", "content"]), heightMode: random.pick(["fixed", "content"]),
    gap: random.int(12), paddingLeft: random.int(16), paddingTop: random.int(16), scrollX: maybe(random, 0.4, () => random.int(80)), scrollY: maybe(random, 0.4, () => random.int(80)), scrollAxis: random.pick(["vertical", "horizontal", "both"]),
    useSafeArea: random.chance(0.5), insetLeft: random.int(10), orientation: random.pick(["horizontal", "vertical"]), lineGap: random.int(8), wrapSize: maybe(random, 0.3, () => 60 + random.int(200)), stretch: random.pick(["none", "fill", "scaleToFit", "scaleToFill"]),
    minDesiredSlotWidth: random.int(40), columnFill: random.pick([[], [1], [0, 1, 2]]), rowFill: random.pick([[], [1]]), widthOverride: maybe(random, 0.3, () => random.int(200)), minDesiredWidth: maybe(random, 0.3, () => random.int(100)),
    itemWidth: 30 + random.int(60), itemHeight: 20 + random.int(40), itemCount: random.int(20), columns: 1 + random.int(3), overscan: random.int(2), slotName: classId === "2DNamedSlotComponent" ? "Content" : undefined });
  if (classId === "2DJoystickComponent") return defined({ ...shared, radius: 20 + random.int(60) });
  return defined({ ...shared, width: 20 + random.int(200), height: 10 + random.int(100), textureGuid: random.pick(["small", "wide"]) });
}
function pose(random: Random) {
  const angle = random.chance(0.15) ? random.next() * 3 : 0;
  return { position: [random.int(400) - 200, random.int(400) - 200, 0] as [number, number, number], rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)] as [number, number, number, number],
    scale: [random.chance(0.4) ? 0.25 + random.int(12) / 4 : 1, random.chance(0.3) ? 0.25 + random.int(8) / 4 : 1, 1] as [number, number, number] };
}
const actorBlocks = (random: Random) => defined({ layoutSlot: maybe(random, 0.6, () => slot(random)), layoutSize: maybe(random, 0.15, () => limits(random)), layoutContainer: maybe(random, 0.2, () => container(random)),
  visibility: maybe(random, 0.08, () => random.pick(["hidden", "collapsed", "hitTestInvisible"])), canvasSlot: maybe(random, 0.2, () => ({ anchorMinX: 0, anchorMaxX: random.pick([0, 1]), anchorMinY: 1, anchorMaxY: 1 })) }) as Partial<SerializedActor>;

function element(random: Random, id: string, parent: SerializedActor | null): SerializedActor {
  const components: SerializedComponent[] = [];
  // A lone button is a click area on what its parent draws until it holds an element of its own.
  const button = random.chance(0.12);
  if (button) components.push(component("button", "2DButtonComponent"));
  else if (random.chance(0.45)) components.push(component("box", random.pick(BOXES)));
  for (let extra = button ? 0 : random.int(3); extra > 0 || !components.length; extra--)
    components.push(component(`part-${components.length}`, random.pick(LEAVES), {}, components.length && random.chance(0.5) ? random.pick(components).id : null));
  for (const part of components) { part.properties = values(random, part.classId); part.transform = pose(random); }
  const named = parent?.components.some(({ classId }) => classId === "2DNamedSlotComponent") && random.chance(0.5);
  const list = parent?.components.find(({ classId }) => classId.startsWith("2DVirtualized")), item = list && random.chance(0.6);
  const blocks = actorBlocks(random);
  return { ...actor(id, components, parent?.id ?? null), transform: pose(random), ...blocks, ...(named ? { layoutSlot: { ...blocks.layoutSlot as object, slotName: "Content" } } : {}),
    ...(item ? { properties: { itemIndex: random.int(12), virtualizedContainerId: list.id } } : {}) } as SerializedActor;
}
function tree(random: Random, size: number): SerializedActor[] {
  const actors: SerializedActor[] = [];
  // Mostly deep: under one of the last few, as a HUD nests.
  for (let index = 0; index < size; index++)
    actors.push(element(random, `actor-${index}`, index === 0 ? null : actors[Math.max(0, index - 1 - random.int(random.chance(0.3) ? index : 4))]!));
  return actors;
}
/** `actors` after one left with all under it, or some joined, each at any place in the document. */
function moved(random: Random, actors: readonly SerializedActor[], name: () => string): SerializedActor[] {
  const next = [...actors];
  if (random.chance(0.5) && next.length > 2) {
    const gone = new Set([next[1 + random.int(next.length - 1)]!.id]);
    for (let found = true; found;) {
      found = false;
      for (const { id, parentId } of next) if (parentId && gone.has(parentId) && !gone.has(id)) { gone.add(id); found = true; }
    }
    return next.filter(({ id }) => !gone.has(id));
  }
  for (let count = 1 + random.int(3); count > 0; count--) {
    const lone = next.filter(({ components }) => components.length === 1 && components[0]!.id === "button");
    next.splice(1 + random.int(next.length), 0, element(random, name(), random.pick(lone.length && random.chance(0.3) ? lone : next)));
  }
  return next;
}
/** An actor with some of its values written as a script would: words, sizes, poses, slots, visibility. */
function written(random: Random, before: SerializedActor): SerializedActor {
  const next = structuredClone(before);
  if (random.chance(0.3)) next.transform = pose(random);
  if (random.chance(0.15)) {
    const { layoutSlot, layoutSize, visibility } = actorBlocks(random), slotName = (before.layoutSlot as { slotName?: string } | undefined)?.slotName;
    Object.assign(next, { layoutSlot: slotName ? { ...layoutSlot as object, slotName } : layoutSlot, layoutSize, visibility });
  }
  for (const part of next.components) {
    // Shown and enabled again as often as not.
    if (random.chance(0.15)) part.properties.enabled = random.chance(0.5);
    if (random.chance(0.15)) part.properties.visibility = random.pick(["visible", "hidden", "collapsed"]);
    if (random.chance(0.4)) continue;
    const drawn = values(random, part.classId);
    if (random.chance(0.5) && "text" in drawn) part.properties.text = drawn.text;
    else for (const key of Object.keys(drawn)) if (key !== "slotName" && random.chance(0.3)) part.properties[key] = drawn[key];
    if (random.chance(0.2)) part.transform = pose(random);
  }
  return next;
}

const options: OverlayLayoutOptions = { includeUnmanagedBounds: true, text: { source }, safeAreaInsets: { left: 12, top: 30 }, textureSize: (guid) => guid === "wide" ? { width: 200, height: 50 } : { width: 64, height: 64 },
  canvas: { design: { center: [0, 0], width: 1920, height: 1080 }, view: { center: [0, 0], width: 1600, height: 1200 } } };

/** Lays `changes` out through a kept layout and whole, and compares them; returns how many updates a kept layout took and how many actors those laid out again. */
function follow(random: Random, size: number, changes: number) {
  let actors = tree(random, size), names = size;
  const traits = resolveTraits(actors);
  let kept: KeptOverlayLayout = keepOverlayLayout(actors, { ...options, traits }), updates = 0, laidAgain = 0, structural = 0;
  const laid = new Map(kept.result.actors.map((entry) => [entry.id, entry]));
  for (let change = 0; change < changes; change++) {
    const changed = new Map<string, SerializedActor>();
    for (let count = 1 + random.int(3); count > 0; count--) {
      const index = random.int(actors.length);
      actors[index] = written(random, actors[index]!);
      changed.set(actors[index]!.id, actors[index]!);
    }
    // Some of what was written joins or leaves at once, as a tick's scripts do.
    const before = actors, restructured = random.chance(0.35);
    if (restructured) actors = moved(random, actors, () => `actor-${names++}`);
    for (const { id } of before) if (!actors.some((entry) => entry.id === id)) { changed.delete(id); laid.delete(id); }
    const now = resolveTraits(actors), whole = resolveOverlayLayout(actors, { ...options, traits: now });
    const again = now.layout === traits.layout && now.canvas === traits.canvas ? kept.update(changed, restructured ? { source: actors } : undefined) : null;
    if (!again) {
      kept = keepOverlayLayout(actors, { ...options, traits: now });
      Object.assign(traits, now);
      laid.clear();
      for (const entry of kept.result.actors) laid.set(entry.id, entry);
    } else {
      updates++; laidAgain += again.size; structural += restructured ? 1 : 0;
      for (const [id, entry] of again) laid.set(id, entry);
    }
    expect([...kept.result.entries.keys()].sort()).toEqual([...whole.entries.keys()].sort());
    for (const [key, entry] of whole.entries) expect(kept.result.entries.get(key), `change ${change}, ${key}`).toEqual(entry);
    for (const entry of whole.actors) expect(laid.get(entry.id), `change ${change}, ${entry.id}`).toEqual(entry);
    // Every wrap the whole layout asked for, unless so many were that none is compared any more.
    for (const [key, wraps] of whole.textWraps) for (const wrap of wraps)
      expect(kept.result.textWraps.get(key)!.size > 16 || kept.result.textWraps.get(key)!.has(wrap), `change ${change}, wrap ${wrap} of ${key}`).toBe(true);
    expect([...kept.result.contentSized].sort()).toEqual([...whole.contentSized].sort());
    // The scrolling boxes stay in the order a whole layout arranges them in, which tells overlapping ones apart.
    const scrolling = (entries: typeof whole.entries) => [...entries].filter(([, { scroll }]) => scroll).map(([key]) => key);
    expect(scrolling(kept.result.entries)).toEqual(scrolling(whole.entries));
  }
  return { updates, laidAgain, structural };
}
function resolveTraits(actors: readonly SerializedActor[]) {
  return { ...overlayLayoutTraits(actors, options.canvas) };
}

describe("a kept Scene Layer layout", () => {
  it("remembers a bounded number of widths of what a box whose width animates holds", () => {
    const fill = { layoutSlot: { horizontalAlignment: "fill" } };
    const label = (text: string) => actor("label", [component("text", "2DTextComponent", { text, size: 20, ...fill })], "row");
    const root = (width: number) => actor("root", [component("box", "2DVerticalBoxComponent", { width, height: 300 })]);
    const actors = [root(400), actor("row", [component("box", "2DVerticalBoxComponent", { width: 100, height: 40, heightMode: "content", ...fill })], "root"), label("120")];
    actors[1]!.layoutSlot = actors[2]!.layoutSlot = { horizontalAlignment: "fill" };
    const kept = keepOverlayLayout(actors, options), wraps = () => kept.result.textWraps.get("label/text")!;
    const same = () => {
      const whole = resolveOverlayLayout(actors, options);
      for (const [key, entry] of whole.entries) expect(kept.result.entries.get(key), key).toEqual(entry);
    };
    for (let frame = 0; frame < 500; frame++) {
      actors[0] = root(200 + frame / 3);
      expect(kept.update(new Map([["root", actors[0]]]))).not.toBeNull();
      expect(wraps().size).toBeLessThanOrEqual(17);
    }
    same();
    // The next words are laid out instead of compared at them all, and what is noted starts over.
    expect(overlayTextMeasuresAlike({ text: "120", size: 20 }, { text: "120", size: 20 }, "2DTextComponent", wraps(), options)).toBe(false);
    const words = { ...label("121"), layoutSlot: { horizontalAlignment: "fill" as const } };
    actors[2] = words;
    expect(kept.update(new Map([["label", words]]))).not.toBeNull();
    expect(wraps().size).toBeLessThan(5);
    expect(overlayTextMeasuresAlike({ text: "120", size: 20 }, { text: "120", size: 20 }, "2DTextComponent", wraps(), options)).toBe(true);
    same();
  });

  it("lays random trees out in part as whole, whatever a script writes", () => {
    let updates = 0, laidAgain = 0, structural = 0, changes = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = seeded(seed), size = 2 + random.int(30);
      let followed: ReturnType<typeof follow>;
      try {
        followed = follow(random, size, 12);
      } catch (error) {
        (error as Error).message = `seed ${seed}: ${(error as Error).message}`;
        throw error;
      }
      updates += followed.updates; laidAgain += followed.laidAgain; structural += followed.structural; changes += 12;
    }
    // Most writes keep the shape a kept layout follows, or this compared whole layouts with themselves.
    expect(updates).toBeGreaterThan(changes * 0.5);
    expect(structural).toBeGreaterThan(changes * 0.1);
    expect(laidAgain).toBeGreaterThan(updates);
    // Thousands of whole layouts to compare with: seconds, and more under coverage.
  }, 60_000 + SEEDS * 100);
});
