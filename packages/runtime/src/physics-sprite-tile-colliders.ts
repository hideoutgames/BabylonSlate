import {
  collision2DLightOutlines,
  collision2DPhysicsGeometry,
  flipCollision2D,
  resolveSpritePayload,
  spriteAnimationFrameAt,
  spriteCollision2DFrame,
  tilemapLightOutlines,
  tilemapPhysicsInsides,
  tilemapPhysicsShapes,
  tilemapTilesetGuids,
  TilemapOutlineCache,
  type Collision2D,
  type Collision2DGeometry,
  type SpriteAnimationPayload,
  type SpritePayload,
  type SpritePayloadSources,
  type TilemapInside,
  type TilemapPayload,
  type TilesetPayload,
} from "@haptic/assets";
import { collision2DBlocksLight, DEFAULT_PIXELS_PER_UNIT, resolvePixelsPerUnit, type CollisionFilter, type Transform } from "@haptic/core";
import {
  bakeColliderLocal,
  colliderHasVolume,
  colliderShapeOutline2D,
  placedShape2DCollider,
  transformOutlines2D,
  type ColliderDesc,
  type Occluder2DShape,
  type parseColliderProperties,
  type Vec3,
} from "@haptic/physics";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { componentActorTransform } from "./component-actor-transform";
import { componentColliderPhysicsId } from "./physics-collider-id";
import { componentTilemap, tilemapCellsCopy } from "./runtime-tilemap-cells";
import {
  componentAssetGuid,
  toMap,
  type DescriptorScratch,
  type PreparedColliderGeometry,
} from "./physics-preparation";

/**
 * What a Tilemap component's shapes were last built for. Set Tile replaces `cells`, and the outline cache then rebuilds
 * only the chunks it wrote.
 */
interface PreparedTilemap<T> {
  assetGuid: string | null;
  cells: TilemapPayload | undefined;
  cache: TilemapOutlineCache<T>;
}

interface PreparedTilemapLight extends PreparedTilemap<Occluder2DShape> {
  outlines: Occluder2DShape[];
}

interface PreparedTilemapColliders extends PreparedTilemap<Collision2DGeometry> {
  /** Each shape's collider and the number in its id: a shape that outlives an edit keeps both, so its body does too. */
  byShape: Map<Collision2DGeometry, { number: number; collider: ColliderDesc }>;
  /** The colliders of the insides that the outlines leave hollow, one per chunk, named after it. */
  insides: Map<TilemapInside, ColliderDesc>;
}

/** Every collider of a Tilemap blocks every layer, on the first one. */
const TILE_TUNING = { friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff } as const;

/** What `SpriteTileColliders` uses of the collider sets that own it. */
export interface SpriteTileCollidersHost {
  geometry(component: ActorComponent, id: string): PreparedColliderGeometry;
  ordinaryCollider(component: ActorComponent): ReturnType<typeof parseColliderProperties>;
  collisionFilter(own: CollisionFilter, presetRef: unknown): CollisionFilter;
  /** `PhysicsColliderSets.bakePlaced`. */
  bakePlaced<T>(component: ActorComponent, local: Transform, scale: Vec3, bake: (local: Transform, scale: Vec3) => T): T;
}

/** The installed tilemaps and tilesets (`PhysicsWorldSync.setTileContent`). */
export type TileContent = {
  tilemaps:
    | ReadonlyMap<string, TilemapPayload>
    | Readonly<Record<string, TilemapPayload>>;
  tilesets:
    | ReadonlyMap<string, TilesetPayload>
    | Readonly<Record<string, TilesetPayload>>;
  pixelsPerUnit?: number;
  /** A Scene Layer's world: one layer unit (design pixel) per tile or sprite pixel, whatever any Pixels per Unit. */
  layerSpace?: boolean;
};

/** The installed sprites and Sprite Animations (`PhysicsWorldSync.setSpriteContent`). */
export type SpriteContent = {
  sprites:
    | ReadonlyMap<string, SpritePayload>
    | Readonly<Record<string, SpritePayload>>;
  spriteAnimations:
    | ReadonlyMap<string, SpriteAnimationPayload>
    | Readonly<Record<string, SpriteAnimationPayload>>;
  /** Texture pixel sizes, which size a texture-backed Sprite (Convert to Sprite) as Create Sprite would. */
  textureSizes?:
    | ReadonlyMap<string, { width: number; height: number }>
    | Readonly<Record<string, { width: number; height: number }>>;
  pixelsPerUnit?: number;
  /** A Scene Layer's world: one layer unit (design pixel) per tile or sprite pixel, whatever any Pixels per Unit. */
  layerSpace?: boolean;
};

/** The sprite clip an actor plays, whose current frame gives its Sprite Collision shapes. */
export type SpriteClipPlayback = {
  assetGuid: string;
  clipName: string;
  normalisedTime: number;
  /** Flip Frame mirrors the frame, and its collider with it. */
  flipX?: boolean;
  flipY?: boolean;
};

/**
 * Installed sprites and tilemaps, and the 2D collision they supply: Sprite
 * Collision Colliders' frame shapes, tilemap shapes and every 2D light caster.
 * Both scale by the installation's pixels per unit, so a sprite installation
 * that changes it also rebuilds tilemap shapes.
 */
export class SpriteTileColliders {
  private readonly host: SpriteTileCollidersHost;
  private spriteInstallation = 0;
  private tileInstallation = 0;
  private tilemaps = new Map<string, TilemapPayload>();
  private tilesets = new Map<string, TilesetPayload>();
  private sprites = new Map<string, SpritePayload>();
  private textureSizes: ReadonlyMap<string, { width: number; height: number }> = new Map();
  /** What a Sprite value resolves against (`resolveSpritePayload`); kept current, so lookups allocate nothing. */
  private readonly spriteSources: SpritePayloadSources = {
    spritePayloads: this.sprites,
    textureSize: (guid) => this.textureSizes.get(guid),
  };
  private spriteAnimations = new Map<string, SpriteAnimationPayload>();
  private spriteClipByActor = new WeakMap<Actor, SpriteClipPlayback>();
  /** Tilemap light outlines per component, with Enable Collision on and off; a destroyed component's entry goes with it. */
  private tilemapLightByComponent = new WeakMap<ActorComponent, { on?: PreparedTilemapLight; off?: PreparedTilemapLight }>();
  /** Tilemap chains per component; a destroyed component's entry goes with it. */
  private tilemapCollidersByComponent = new WeakMap<ActorComponent, PreparedTilemapColliders>();
  /** Each Tilemap's outlines for physics; they start over by themselves when what they were made from changes. */
  private readonly physicsOutlines = new WeakMap<ActorComponent, TilemapOutlineCache<Collision2DGeometry>>();
  private pixelsPerUnit = DEFAULT_PIXELS_PER_UNIT;
  /** A Scene Layer's world (`TileContent.layerSpace`): every pixel is one unit. */
  private layerSpace = false;

  constructor(host: SpriteTileCollidersHost) {
    this.host = host;
  }

  setTileContent(options: TileContent): void {
    const tilemaps = ownedContentMap(options.tilemaps);
    const tilesets = ownedContentMap(options.tilesets);
    this.tileInstallation++;
    this.tilemaps = tilemaps;
    this.tilesets = tilesets;
    this.tilemapCollidersByComponent = new WeakMap();
    this.tilemapLightByComponent = new WeakMap();
    this.layerSpace = options.layerSpace === true;
    if (options.pixelsPerUnit && options.pixelsPerUnit > 0) {
      this.pixelsPerUnit = options.pixelsPerUnit;
      this.spriteSources.pixelsPerUnit = options.pixelsPerUnit;
    }
  }

  /** Units per tile or sprite pixel: 1 in a Scene Layer's world, else the Sprite's own or the installation's. */
  private unitPixels(own?: number): number {
    if (this.layerSpace) return 1;
    return resolvePixelsPerUnit(own && own > 0 ? own : this.pixelsPerUnit);
  }

  setSpriteContent(options: SpriteContent): void {
    const sprites = ownedContentMap(options.sprites);
    const spriteAnimations = ownedContentMap(options.spriteAnimations);
    this.spriteInstallation++;
    this.sprites = sprites;
    this.textureSizes = options.textureSizes ? toMap(options.textureSizes) : new Map();
    this.spriteSources.spritePayloads = sprites;
    this.spriteAnimations = spriteAnimations;
    this.layerSpace = options.layerSpace === true;
    if (options.pixelsPerUnit && options.pixelsPerUnit > 0) {
      if (this.pixelsPerUnit !== options.pixelsPerUnit) {
        this.tileInstallation++;
        this.tilemapCollidersByComponent = new WeakMap();
        this.tilemapLightByComponent = new WeakMap();
      }
      this.pixelsPerUnit = options.pixelsPerUnit;
    }
    this.spriteSources.pixelsPerUnit = this.pixelsPerUnit;
  }

  /** Returns whether what `pushSpriteDescriptor` covers changed: the clip's time alone moves no shape. */
  setActorSpriteClip(actor: Actor, clip: SpriteClipPlayback | null): boolean {
    const sprite = ownComponent(actor, "SpriteComponent");
    const before = sprite && this.shownSpriteSource(actor, sprite);
    if (clip) this.spriteClipByActor.set(actor, { ...clip });
    else this.spriteClipByActor.delete(actor);
    const after = sprite && this.shownSpriteSource(actor, sprite);
    return before?.source !== after?.source || (before?.flipX === true) !== (after?.flipX === true) ||
      (before?.flipY === true) !== (after?.flipY === true);
  }

  /** A retired body's actor plays no clip. */
  forgetSpriteClip(actor: Actor): void {
    this.spriteClipByActor.delete(actor);
  }

  /**
   * What `PhysicsWorldSync.dispose` releases: the installed content, prepared
   * chains and sprite clips. Pixels per unit and the installation counts stay.
   */
  clear(): void {
    this.tilemapCollidersByComponent = new WeakMap();
    this.tilemapLightByComponent = new WeakMap();
    this.spriteClipByActor = new WeakMap();
    this.tilemaps.clear();
    this.tilesets.clear();
    this.sprites.clear();
    this.spriteAnimations.clear();
  }

  /** The tile installation a TilemapComponent's collision descriptor covers, and its Set Tile cells. */
  pushTilemapDescriptor(descriptor: DescriptorScratch, component: ActorComponent): void {
    descriptor.push(this.tileInstallation);
    descriptor.push(tilemapCellsCopy(component, componentAssetGuid(component)));
  }

  /**
   * The installation and current frame a SpriteComponent's collision descriptor covers: installed payloads never
   * change, so the shown frame (or Sprite) and its flips name its shapes.
   */
  pushSpriteDescriptor(descriptor: DescriptorScratch, actor: Actor, component: ActorComponent): void {
    const shown = this.shownSpriteSource(actor, component);
    descriptor.push(this.spriteInstallation);
    descriptor.push(this.unitPixels());
    descriptor.push(shown?.source);
    descriptor.push(shown?.flipX === true);
    descriptor.push(shown?.flipY === true);
  }

  /** The chains of each of the actor's TilemapComponents, built once per component, tilemap asset and tile installation. */
  collectTilemaps(
    actor: Actor,
    bodyId: string,
    scale: Vec3,
    colliders: Map<string, ColliderDesc>,
  ): void {
    for (const tilemap of ownComponents(actor, "TilemapComponent")) {
      const placed = componentActorTransform(tilemap);
      if (!colliderHasVolume("chain", placed.scale)) continue;
      const assetGuid = componentAssetGuid(tilemap);
      const cells = tilemapCellsCopy(tilemap, assetGuid);
      let prepared = this.tilemapCollidersByComponent.get(tilemap);
      if (prepared?.assetGuid !== assetGuid || prepared.cells !== cells) {
        const kept = prepared?.assetGuid === assetGuid ? prepared : undefined;
        const cache = this.outlinesOf(tilemap);
        prepared = { assetGuid, cells, cache, ...this.tilemapColliders(actor, bodyId, tilemap, cache, kept) };
        this.tilemapCollidersByComponent.set(tilemap, prepared);
      }
      // Chains follow the component's place on the actor and the actor's scale,
      // as the tilemap's visual does.
      for (const collider of [...[...prepared.byShape.values()].map((entry) => entry.collider), ...prepared.insides.values()]) {
        // A circle tile shape keeps its map-local centre as its translation until the component transform moves it.
        const baked = this.host.bakePlaced(tilemap, placed, scale, (place, actorScale) => {
          const local = collider.shape.kind === "circle" && collider.translation
            ? placedShape2DCollider({ kind: "circle", center: collider.translation, radius: 0 }, place).local
            : place;
          return this.host.geometry(tilemap, collider.id).prepare(collider.shape, local, actorScale);
        });
        colliders.set(collider.id, { ...collider, bodyId, ...baked });
      }
    }
  }

  /**
   * A Sprite Collision Collider's shapes: every physics shape of the actor's current Sprite or Sprite Animation
   * frame (flipped as Flip Frame shows it) at `placement`, the Collider's place on the actor, one collider each, all with
   * its tuning and filter. None
   * without a SpriteComponent or a resolved Sprite.
   */
  collectSpriteCollider(
    actor: Actor,
    component: ActorComponent,
    placement: Transform,
    collider: ReturnType<typeof parseColliderProperties>,
    bodyId: string,
    scale: Vec3,
    colliders: Map<string, ColliderDesc>,
  ): void {
    const sprite = ownComponent(actor, "SpriteComponent");
    const shown = sprite ? this.shownSprite(actor, sprite) : null;
    if (!shown) return;
    const filter = this.host.collisionFilter(collider, component.getVariable("collisionPreset"));
    collision2DPhysicsGeometry(shown.collision, shown.frame).forEach((placed, index) => {
      const baked = this.host.bakePlaced(component, placement, scale, (place, actorScale) => {
        const { shape, local } = placedShape2DCollider(placed, place);
        return bakeColliderLocal(shape, local, actorScale);
      });
      const id = componentColliderPhysicsId(actor.guid, component.guid, `sprite:${index}`);
      colliders.set(id, {
        id,
        bodyId,
        shape: baked.shape,
        friction: collider.friction,
        restitution: collider.restitution,
        isTrigger: collider.isTrigger,
        ...filter,
        translation: baked.translation,
        rotation: baked.rotation,
      });
    });
  }

  /**
   * The shapes that block physics of a Tilemap, or of a Sprite Collision Collider's Sprite, in the component's own frame:
   * a 2D Dynamic NavMesh walks around them. A Tilemap's shape that no edit touched is the same object again, and what
   * physics has outlined already is not outlined twice.
   */
  solidShapes(actor: Actor, component: ActorComponent): Collision2DGeometry[] {
    if (component.classId === "TilemapComponent") {
      const tilemap = componentTilemap(component, componentAssetGuid(component), this.tilemaps), ppu = this.unitPixels();
      return tilemap ? tilemapPhysicsShapes(tilemap, this.tilesets, tilemap.tileWidth / ppu, tilemap.tileHeight / ppu, this.outlinesOf(component)).map(({ geometry }) => geometry) : [];
    }
    const sprite = ownComponent(actor, "SpriteComponent"), shown = sprite ? this.shownSprite(actor, sprite) : null;
    return shown ? collision2DPhysicsGeometry(shown.collision, shown.frame) : [];
  }

  /**
   * The actor's 2D light shadow casters, in its own frame before its world scale (the renderer applies its world
   * pose): each solid Collider's outline that blocks light, the light shapes of its Sprite's current frame and of
   * its Tilemaps' Blocks Light layers. A Sprite's Light Only shapes cast on their own; its Physics and Light shapes
   * cast only while a non-trigger Sprite Collision Collider makes them collide. None of it needs a body. While
   * `collisionOn` is false (Set Actor Enable Collision) only Light Only shapes cast. `colliders2D` is false in a 3D
   * world, whose Collider shapes are 3D.
   */
  lightOutlines(actor: Actor, collisionOn: boolean, colliders2D: boolean): Occluder2DShape[] {
    const outlines: Occluder2DShape[] = [];
    const casts = (blocks: Parameters<typeof collision2DBlocksLight>[0]) =>
      blocks === "light" || (collisionOn && collision2DBlocksLight(blocks));
    let spriteCollider = false;
    for (const component of actor.components) {
      if (component.destroyed || component.owner !== actor) continue;
      if (component.classId === "ColliderComponent" && colliders2D) {
        let collider: ReturnType<typeof parseColliderProperties>;
        try { collider = this.host.ordinaryCollider(component); } catch { continue; }
        if (collider.isTrigger) continue;
        if (collider.shape.kind === "sprite") { spriteCollider = true; continue; }
        if (!casts(collider.blocks)) continue;
        const outline = colliderShapeOutline2D(collider.shape);
        if (outline) outlines.push(...transformOutlines2D([outline], componentActorTransform(component)));
      }
    }
    const sprite = ownComponent(actor, "SpriteComponent");
    const shown = sprite ? this.shownSprite(actor, sprite) : null;
    if (sprite && shown) {
      const shapes = shown.collision.filter((shape) => shape.blocks === "light" || (spriteCollider && casts(shape.blocks)));
      outlines.push(...transformOutlines2D(collision2DLightOutlines(shapes, shown.frame), componentActorTransform(sprite)));
    }
    for (const tilemap of ownComponents(actor, "TilemapComponent")) outlines.push(...transformOutlines2D(this.tilemapLight(tilemap, collisionOn), componentActorTransform(tilemap)));
    return outlines;
  }

  /**
   * A token that changes when `lightOutlines` may: the shown Sprite or frame and its flips. The installed content and
   * component variables are covered by whoever reinstalls or edits them.
   */
  spriteLightKey(actor: Actor): unknown {
    const sprite = ownComponent(actor, "SpriteComponent");
    const shown = sprite ? this.shownSpriteSource(actor, sprite) : null;
    return shown ? `${this.spriteInstallation}:${shown.flipX === true}:${shown.flipY === true}:${this.sourceId(shown.source)}` : null;
  }

  private readonly sourceIds = new WeakMap<object, number>();
  private nextSourceId = 1;
  private sourceId(source: object): number {
    let id = this.sourceIds.get(source);
    if (id === undefined) this.sourceIds.set(source, id = this.nextSourceId++);
    return id;
  }

  private tilemapLight(component: ActorComponent, collisionOn: boolean): Occluder2DShape[] {
    const assetGuid = componentAssetGuid(component);
    const cells = tilemapCellsCopy(component, assetGuid);
    const key = collisionOn ? "on" : "off";
    const both = this.tilemapLightByComponent.get(component);
    const prepared = both?.[key];
    if (prepared?.assetGuid === assetGuid && prepared.cells === cells) return prepared.outlines;
    const cache = (prepared?.assetGuid === assetGuid ? prepared?.cache : undefined) ?? new TilemapOutlineCache<Occluder2DShape>();
    const tilemap = componentTilemap(component, assetGuid, this.tilemaps);
    let outlines: Occluder2DShape[] = [];
    if (tilemap && tilemapTilesetGuids(tilemap).length > 0) {
      const ppu = this.unitPixels();
      outlines = tilemapLightOutlines(tilemap, this.tilesets, tilemap.tileWidth / ppu, tilemap.tileHeight / ppu, { lightOnly: !collisionOn, cache });
    }
    this.tilemapLightByComponent.set(component, { ...both, [key]: { assetGuid, cells, cache, outlines } });
    return outlines;
  }

  /** The Sprite or frame object the actor shows (installed, so its identity names its content) and its flips. */
  private shownSpriteSource(actor: Actor, sprite: ActorComponent): { source: object; flipX?: boolean; flipY?: boolean } | null {
    const playback = this.spritePlayback(actor);
    const animation = playback ? this.spriteAnimations.get(playback.assetGuid) : undefined;
    if (animation && playback) {
      const frame = spriteAnimationFrameAt(animation, playback.normalisedTime);
      if (frame) return { source: frame, flipX: playback.flipX, flipY: playback.flipY };
    }
    const payload = resolveSpritePayload(componentAssetGuid(sprite), this.spriteSources);
    return payload ? { source: payload } : null;
  }

  /** The shown Sprite or frame's shapes, flipped, and its image rect with its pivot on the sprite's origin. */
  private shownSprite(actor: Actor, sprite: ActorComponent): { collision: Collision2D; frame: ReturnType<typeof spriteCollision2DFrame> } | null {
    const shown = this.shownSpriteSource(actor, sprite);
    if (!shown) return null;
    const source = shown.source as { collision: Collision2D; pivot: { x: number; y: number }; width?: number; height?: number };
    const spritePayload = resolveSpritePayload(componentAssetGuid(sprite), this.spriteSources);
    const ppu = this.unitPixels(spritePayload?.pixelsPerUnit);
    const pivot = {
      x: shown.flipX ? 1 - source.pivot.x : source.pivot.x,
      y: shown.flipY ? 1 - source.pivot.y : source.pivot.y,
    };
    return {
      collision: flipCollision2D(source.collision, shown.flipX, shown.flipY),
      frame: spriteCollision2DFrame({ pivot, pixelWidth: source.width ?? 100, pixelHeight: source.height ?? 100, pixelsPerUnit: ppu }),
    };
  }

  private outlinesOf(component: ActorComponent): TilemapOutlineCache<Collision2DGeometry> {
    let cache = this.physicsOutlines.get(component);
    if (!cache) this.physicsOutlines.set(component, cache = new TilemapOutlineCache());
    return cache;
  }

  private spritePlayback(actor: Actor) {
    return this.spriteClipByActor.get(actor);
  }

  /** The Tilemap's colliders by shape; a shape already in `previous` keeps its collider, a new one takes a free number. */
  private tilemapColliders(
    actor: Actor,
    bodyId: string,
    component: ActorComponent,
    cache: TilemapOutlineCache<Collision2DGeometry>,
    kept?: PreparedTilemapColliders,
  ): Pick<PreparedTilemapColliders, "byShape" | "insides"> {
    const byShape: PreparedTilemapColliders["byShape"] = new Map(), insides: PreparedTilemapColliders["insides"] = new Map();
    const previous = kept?.byShape;
    const tilemap = componentTilemap(component, componentAssetGuid(component), this.tilemaps);
    if (!tilemap || tilemapTilesetGuids(tilemap).length === 0) return { byShape, insides };
    const ppu = this.unitPixels(), width = tilemap.tileWidth / ppu, height = tilemap.tileHeight / ppu;
    // One outline per layer: solid tiles merge across chunk borders, so no
    // chain edge sits at a border for a body to catch on.
    // In Tilemap-local space with the map's pivot at the origin, as the chunk meshes draw it.
    const shapes = tilemapPhysicsShapes(tilemap, this.tilesets, width, height, cache);
    const taken = new Set<number>();
    for (const { geometry } of shapes) {
      const kept = previous?.get(geometry);
      if (kept) taken.add(kept.number);
    }
    const identity = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
    let free = 0;
    for (const { layerId, geometry } of shapes) {
      const kept = previous?.get(geometry);
      if (kept) {
        byShape.set(geometry, kept);
        continue;
      }
      while (taken.has(free)) free++;
      const number = free++;
      const { shape, local } = placedShape2DCollider(geometry, identity);
      byShape.set(geometry, { number, collider: {
        id: componentColliderPhysicsId(actor.guid, component.guid, `tilemap:${layerId}:${number}`),
        bodyId,
        // Tilemap-local; the caller bakes the component transform and scale.
        shape,
        ...TILE_TUNING,
        ...(shape.kind === "circle" ? { translation: { ...local.position } } : {}),
      } });
    }
    for (const { layerId, inside } of tilemapPhysicsInsides(tilemap, this.tilesets, width, height, cache)) {
      insides.set(inside, kept?.insides.get(inside) ?? {
        id: componentColliderPhysicsId(actor.guid, component.guid, `tilemap:${layerId}:inside:${inside.cx}:${inside.cy}`),
        bodyId,
        shape: { kind: "inside", rects: inside.rects },
        ...TILE_TUNING,
      });
    }
    return { byShape, insides };
  }
}

function ownComponents(actor: Actor, classId: string): ActorComponent[] {
  return actor.components.filter((component) => component.classId === classId && !component.destroyed && component.owner === actor);
}

const ownComponent = (actor: Actor, classId: string): ActorComponent | undefined => ownComponents(actor, classId)[0];

/** Installation owns immutable collision content; each call is a new source generation. */
function ownedContentMap<T>(
  value: ReadonlyMap<string, T> | Readonly<Record<string, T>>,
): Map<string, T> {
  return new Map(
    [...toMap(value)].map(([guid, content]) => [
      guid,
      structuredClone(content),
    ]),
  );
}
