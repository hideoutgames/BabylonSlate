import {
  pin,
  type NodeDefinition,
  BOOL,
  COLOR,
  EXEC,
  INT,
  STRING,
  VEC3,
  assetRef,
} from "@haptic/scripting";
import { withPick } from "./picked-input";
import { componentTargetPin } from "./self-pin";

const execPins = () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
/** A Sprite component, or the Sprite Actor hosting one. */
const spriteTarget = () => componentTargetPin("target", "Target", "SpriteComponent");
/** A Tilemap component, or the Tilemap Actor hosting one. */
const tilemapTarget = () => componentTargetPin("target", "Target", "TilemapComponent");
/** A layer by its name in the Tilemap's Layers list; empty is the first layer. */
const layerPin = () => pin("layer", "Layer", "in", STRING, "data", true, "");
const cellPins = () => [pin("x", "X", "in", INT), pin("y", "Y", "in", INT)];

/**
 * Sprite and Tilemap nodes: a Sprite component's Tint and flips (the Inspector's Tint, Flip X and Flip Y), and a
 * Tilemap actor's cells. Category Render, beside Convert To Sprite.
 */
export const spriteTilemapNodes: NodeDefinition[] = [
  {
    id: "sprite.setTint",
    title: "Set Sprite Tint",
    category: "render",
    searchAliases: ["sprite color", "sprite colour", "tint sprite"],
    pins: () => [...execPins(), spriteTarget(), pin("tint", "Tint", "in", COLOR, "data", true, { x: 1, y: 1, z: 1, w: 1 })],
    codegen: (ctx) => {
      ctx.emit(`ctx.setSpriteTint(${ctx.input("target")}, ${ctx.input("tint")});`);
    },
  },
  {
    id: "sprite.getTint",
    title: "Get Sprite Tint",
    category: "render",
    searchAliases: ["sprite color", "sprite colour"],
    pure: true,
    pins: () => [spriteTarget(), pin("tint", "Tint", "out", COLOR)],
    codegen: (ctx) => ({ tint: `ctx.getSpriteTint(${ctx.input("target")})` }),
  },
  {
    id: "sprite.setFlip",
    title: "Set Sprite Flip",
    category: "render",
    searchAliases: ["flip sprite", "mirror sprite", "flip x", "flip y"],
    pins: () => [
      ...execPins(),
      spriteTarget(),
      pin("flipX", "Flip X", "in", BOOL, "data", true, false),
      pin("flipY", "Flip Y", "in", BOOL, "data", true, false),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setSpriteFlip(${ctx.input("target")}, ${ctx.input("flipX")}, ${ctx.input("flipY")});`);
    },
  },
  {
    id: "sprite.getFlip",
    title: "Get Sprite Flip",
    category: "render",
    searchAliases: ["flip sprite", "mirror sprite"],
    pure: true,
    pins: () => [spriteTarget(), pin("flipX", "Flip X", "out", BOOL), pin("flipY", "Flip Y", "out", BOOL)],
    codegen: (ctx) => {
      const call = `ctx.getSpriteFlip(${ctx.input("target")})`;
      const flip = ctx.shared?.(call) ?? call;
      return { flipX: `(${flip}).flipX`, flipY: `(${flip}).flipY` };
    },
  },
  {
    id: "tilemap.worldToTile",
    title: "World To Tile",
    category: "render",
    searchAliases: ["tile at location", "location to tile", "world to cell"],
    pure: true,
    pins: () => [
      tilemapTarget(),
      pin("location", "Location", "in", VEC3),
      pin("x", "X", "out", INT),
      pin("y", "Y", "out", INT),
      pin("inBounds", "In Bounds", "out", BOOL),
    ],
    codegen: (ctx) => {
      const call = `ctx.worldToTile(${ctx.input("target")}, ${ctx.input("location")})`;
      const cell = ctx.shared?.(call) ?? call;
      return { x: `(${cell}).x`, y: `(${cell}).y`, inBounds: `(${cell}).inBounds` };
    },
  },
  {
    id: "tilemap.tileToWorld",
    title: "Tile To World",
    category: "render",
    searchAliases: ["tile location", "cell to world", "tile centre"],
    pure: true,
    pins: () => [tilemapTarget(), ...cellPins(), pin("location", "Location", "out", VEC3), pin("inBounds", "In Bounds", "out", BOOL)],
    codegen: (ctx) => {
      const call = `ctx.tileToWorld(${ctx.input("target")}, ${ctx.input("x")}, ${ctx.input("y")})`;
      const result = ctx.shared?.(call) ?? call;
      return { location: `(${result}).location`, inBounds: `(${result}).inBounds` };
    },
  },
  {
    id: "tilemap.getTile",
    title: "Get Tile",
    category: "render",
    searchAliases: ["tile at", "read tile", "get cell"],
    pure: true,
    pins: () => [
      tilemapTarget(),
      layerPin(),
      ...cellPins(),
      pin("tileset", "Tileset", "out", assetRef("Tileset")),
      pin("tileId", "Tile ID", "out", INT),
      pin("hasTile", "Has Tile", "out", BOOL),
    ],
    codegen: (ctx) => {
      const call = `ctx.getTile(${ctx.input("target")}, ${ctx.input("layer")}, ${ctx.input("x")}, ${ctx.input("y")})`;
      const tile = ctx.shared?.(call) ?? call;
      return { tileset: `(${tile}).tileset`, tileId: `(${tile}).tileId`, hasTile: `(${tile}).hasTile` };
    },
  },
  {
    id: "tilemap.setTile",
    title: "Set Tile",
    category: "render",
    searchAliases: ["place tile", "paint tile", "set cell"],
    pins: () => [
      ...execPins(),
      tilemapTarget(),
      layerPin(),
      ...cellPins(),
      // With no Tileset the node changes nothing (Clear Tile empties a cell).
      { ...pin("tileset", "Tileset", "in", assetRef("Tileset")), whenEmpty: "changes nothing" },
      pin("tileId", "Tile ID", "in", INT, "data", true, 1),
      pin("success", "Success", "out", BOOL),
    ],
    codegen: (ctx) => {
      const success = ctx.output("success");
      ctx.emit(withPick(ctx, "tileset", "changed nothing", (tileset) =>
        `${success} = ctx.setTile(${ctx.input("target")}, ${ctx.input("layer")}, ${ctx.input("x")}, ${ctx.input("y")}, ${tileset}, ${ctx.input("tileId")});`,
      { name: success, label: "Success", value: "false" }));
    },
  },
  {
    id: "tilemap.clearTile",
    title: "Clear Tile",
    category: "render",
    searchAliases: ["erase tile", "remove tile", "clear cell"],
    pins: () => [...execPins(), tilemapTarget(), layerPin(), ...cellPins(), pin("success", "Success", "out", BOOL)],
    codegen: (ctx) => {
      ctx.emit(`${ctx.output("success")} = ctx.setTile(${ctx.input("target")}, ${ctx.input("layer")}, ${ctx.input("x")}, ${ctx.input("y")}, null, 0);`);
    },
  },
];
