import {
  pin,
  pinDefaultPropertyKey,
  pinTypeForVariable,
  structRef,
  structFieldKey,
  type CodegenContext,
  type NodeDefinition,
  type StructField,
  COLOR,
  FLOAT,
  ROTATOR,
  TRANSFORM,
  VEC3,
} from "@haptic/scripting";
import { carriesLoadingPolicy, isSoftLoading } from "@haptic/core";
import { outputPinType, shareIfContainerType } from "./cow-helpers";
import { memberArgPinId, objectLiteralKey } from "./member-pins";
import { titleCaseEnumMember } from "./enum";
import { ownMember } from "./hoisted-helper";
import { missingValue } from "./type-default";
import { bindUnboxedComponents, withSetup } from "./unboxed-helpers";

function structGuidOf(properties: Record<string, unknown>): string {
  return typeof properties.structGuid === "string" &&
    properties.structGuid.trim()
    ? properties.structGuid.trim()
    : "";
}

/**
 * A Make or Break Structure node's pins: the fields' shapes and whether each is Soft. `key` is the field's pin id
 * source (`structFieldKey`: its id, or an engine Structure field's name), so wires and typed values follow a renamed
 * field; codegen keys the value by `name`, as the game reads it.
 */
type StructPinField = Omit<StructField, "id" | "loading"> & { key: string; soft?: boolean };

function structFieldsOf(
  properties: Record<string, unknown>,
): StructPinField[] {
  if (!Array.isArray(properties.fields)) return [];
  return properties.fields.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const field = row as StructField;
    if (typeof field.name !== "string" || !field.name) return [];
    return [
      {
        key: structFieldKey(field),
        name: field.name,
        typeId: typeof field.typeId === "string" ? field.typeId : "float",
        ...(typeof field.typeClassId === "string" && field.typeClassId.trim()
          ? { typeClassId: field.typeClassId.trim() }
          : {}),
        ...(field.defaultValue !== undefined
          ? { defaultValue: field.defaultValue }
          : {}),
        ...(field.container ? { container: field.container } : {}),
        ...(field.keyTypeId ? { keyTypeId: field.keyTypeId } : {}),
        ...(field.keyTypeClassId ? { keyTypeClassId: field.keyTypeClassId } : {}),
        ...(isSoftLoading(field) && carriesLoadingPolicy(field) ? { soft: true } : {}),
      },
    ];
  });
}

/** A field named like the node's own struct pin gets a suffixed pin id (`memberArgPinId`). */
const MAKE_PIN_IDS: ReadonlySet<string> = new Set(["out"]);
const BREAK_PIN_IDS: ReadonlySet<string> = new Set(["in"]);

function fieldPins(fields: readonly StructPinField[], direction: "in" | "out") {
  const fixedIds = direction === "in" ? MAKE_PIN_IDS : BREAK_PIN_IDS;
  return fields.map((field) => {
    const fieldPin = pin(
      memberArgPinId(field.key, fixedIds),
      titleCaseEnumMember(field.name),
      direction,
      pinTypeForVariable(field),
      "data",
      direction === "in" && field.defaultValue !== undefined,
      direction === "in" ? field.defaultValue : undefined,
    );
    return field.soft ? { ...fieldPin, soft: true } : fieldPin;
  });
}

function makeStructLiteral(
  fields: readonly StructPinField[],
  input: (field: StructPinField) => string,
): string {
  if (fields.length === 0) return "{}";
  const parts = fields.map(
    (field) => `${objectLiteralKey(field.name)}: ${input(field)}`,
  );
  return `{ ${parts.join(", ")} }`;
}

/** A field the value lacks, such as one added to the Structure after the value was made, reads as the field's default. */
function breakFieldRead(ctx: CodegenContext, value: string, field: StructPinField): string {
  const read = ownMember(ctx, value, field.name);
  const fallback = ctx.fieldDefaultLiteral?.(structGuidOf(ctx.node.properties), field.name) ?? missingValue(ctx, pinTypeForVariable(field));
  return fallback === "null" ? `(${read} ?? null)` : `(${read} ?? ${fallback})`;
}

/** Set Structure Members' pins: the value in and out, so fields named In or Out get suffixed pin ids. */
const SET_PIN_IDS: ReadonlySet<string> = new Set(["in", "out"]);

/**
 * Set Structure Members: a copy of the value with each field whose input is wired or holds a typed value
 * replaced; a field whose input is unwired and has no typed value (no `default:<pin>` property) keeps the
 * value's own. The copy holds the Structure's current fields, so a field the value lacks reads as its default.
 */
function setMembersCodegen(ctx: CodegenContext): Record<string, string> {
  const parts = structFieldsOf(ctx.node.properties).map((field) => {
    const pinId = memberArgPinId(field.key, SET_PIN_IDS);
    const set = ctx.isWired(pinId) || ctx.node.properties[pinDefaultPropertyKey(pinId)] !== undefined;
    const value = set ? ctx.input(pinId) : shareIfContainerType(ctx, pinTypeForVariable(field), breakFieldRead(ctx, "__value", field));
    return `${objectLiteralKey(field.name)}: ${value}`;
  });
  return { out: `((__value) => ({ ${parts.join(", ")} }))(${ctx.input("in")})` };
}

export const structNodes: NodeDefinition[] = [
  {
    id: "struct.make",
    title: "Make Structure",
    category: "struct",
    pure: true,
    pins: (properties) => [
      ...fieldPins(structFieldsOf(properties), "in"),
      pin("out", "Out", "out", structRef(structGuidOf(properties))),
    ],
    codegen: (ctx) => ({
      out: makeStructLiteral(structFieldsOf(ctx.node.properties), (field) =>
        ctx.input(memberArgPinId(field.key, MAKE_PIN_IDS)),
      ),
    }),
  },
  {
    id: "struct.break",
    title: "Break Structure",
    category: "struct",
    pure: true,
    pins: (properties) => [
      pin("in", "In", "in", structRef(structGuidOf(properties))),
      ...fieldPins(structFieldsOf(properties), "out"),
    ],
    codegen: (ctx) => {
      const value = ctx.input("in");
      const out: Record<string, string> = {};
      for (const field of structFieldsOf(ctx.node.properties)) {
        const pinId = memberArgPinId(field.key, BREAK_PIN_IDS);
        out[pinId] =
          structGuidOf(ctx.node.properties) === "engine:InputType" &&
          field.name === "Name"
            ? `((v) => ctx.getInputState?.(v)?.input.Name ?? v?.Name ?? "")(${value})`
            : shareIfContainerType(ctx, outputPinType(ctx, pinId), breakFieldRead(ctx, value, field));
      }
      return out;
    },
  },
  {
    id: "struct.setMembers",
    title: "Set Structure Members",
    category: "struct",
    pure: true,
    pins: (properties) => {
      const type = structRef(structGuidOf(properties));
      return [
        pin("in", "In", "in", type),
        ...structFieldsOf(properties).map((field) => {
          const fieldPin = pin(memberArgPinId(field.key, SET_PIN_IDS), titleCaseEnumMember(field.name), "in", pinTypeForVariable(field), "data", true);
          return field.soft ? { ...fieldPin, soft: true } : fieldPin;
        }),
        pin("out", "Out", "out", type),
      ];
    },
    codegen: setMembersCodegen,
  },
  {
    id: "struct.makeRotator",
    title: "Make Rotator",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("pitch", "Pitch", "in", FLOAT),
      pin("yaw", "Yaw", "in", FLOAT),
      pin("roll", "Roll", "in", FLOAT),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `{ pitch: ${ctx.input("pitch")}, yaw: ${ctx.input("yaw")}, roll: ${ctx.input("roll")} }`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) {
        return { out: { kind: "rotator", pitch: ctx.input("pitch"), yaw: ctx.input("yaw"), roll: ctx.input("roll") } };
      }
      return {
        out: bindUnboxedComponents(ctx, "rotator", [ctx.input("pitch"), ctx.input("yaw"), ctx.input("roll")]),
      };
    },
  },
  {
    id: "struct.breakRotator",
    title: "Break Rotator",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("in", "In", "in", ROTATOR),
      pin("pitch", "Pitch", "out", FLOAT),
      pin("yaw", "Yaw", "out", FLOAT),
      pin("roll", "Roll", "out", FLOAT),
    ],
    codegen: (ctx) => {
      const u = ctx.inputUnboxed?.("in");
      if (u && u.kind === "rotator") {
        return {
          pitch: withSetup(u.setup, u.pitch),
          yaw: withSetup(u.setup, u.yaw),
          roll: withSetup(u.setup, u.roll),
        };
      }
      const v = ctx.input("in");
      return {
        pitch: `(${v}).pitch`,
        yaw: `(${v}).yaw`,
        roll: `(${v}).roll`,
      };
    },
  },
  {
    id: "struct.makeColor",
    title: "Make Color",
    category: "color",
    pure: true,
    pins: () => [
      pin("r", "R", "in", FLOAT),
      pin("g", "G", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("a", "A", "in", FLOAT, "data", true, 1),
      pin("out", "Out", "out", COLOR),
    ],
    codegen: (ctx) => ({
      out: `{ x: ${ctx.input("r")}, y: ${ctx.input("g")}, z: ${ctx.input("b")}, w: ${ctx.input("a")} }`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) {
        return { out: { kind: "color", x: ctx.input("r"), y: ctx.input("g"), z: ctx.input("b"), w: ctx.input("a") } };
      }
      return {
        out: bindUnboxedComponents(ctx, "color", [ctx.input("r"), ctx.input("g"), ctx.input("b"), ctx.input("a")]),
      };
    },
  },
  {
    id: "struct.breakColor",
    title: "Break Color",
    category: "color",
    pure: true,
    pins: () => [
      pin("in", "In", "in", COLOR),
      pin("r", "R", "out", FLOAT),
      pin("g", "G", "out", FLOAT),
      pin("b", "B", "out", FLOAT),
      pin("a", "A", "out", FLOAT),
    ],
    codegen: (ctx) => {
      const u = ctx.inputUnboxed?.("in");
      if (u && u.kind === "color") {
        return {
          r: withSetup(u.setup, u.x),
          g: withSetup(u.setup, u.y),
          b: withSetup(u.setup, u.z),
          a: withSetup(u.setup, u.w),
        };
      }
      const v = ctx.input("in");
      return {
        r: `(${v}).x`,
        g: `(${v}).y`,
        b: `(${v}).z`,
        a: `(${v}).w`,
      };
    },
  },
  {
    id: "struct.makeTransform",
    title: "Make Transform",
    category: "transform",
    pure: true,
    pins: () => [
      pin("location", "Location", "in", VEC3),
      pin("rotation", "Rotation", "in", ROTATOR),
      pin("scale", "Scale", "in", VEC3, "data", true, { x: 1, y: 1, z: 1 }),
      pin("out", "Out", "out", TRANSFORM),
    ],
    codegen: (ctx) => ({
      out: `{ position: ${ctx.input("location")}, rotation: ctx.rotatorToQuat(${ctx.input("rotation")}), scale: ${ctx.input("scale")} }`,
    }),
  },
  {
    id: "struct.breakTransform",
    title: "Break Transform",
    category: "transform",
    pure: true,
    pins: () => [
      pin("in", "In", "in", TRANSFORM),
      pin("location", "Location", "out", VEC3),
      pin("rotation", "Rotation", "out", ROTATOR),
      pin("scale", "Scale", "out", VEC3),
    ],
    codegen: (ctx) => {
      const t = ctx.input("in");
      return {
        location: `((${t})?.position ?? { x: 0, y: 0, z: 0 })`,
        rotation: `ctx.quatToRotator((${t})?.rotation)`,
        scale: `((${t})?.scale ?? { x: 1, y: 1, z: 1 })`,
      };
    },
  },
];
