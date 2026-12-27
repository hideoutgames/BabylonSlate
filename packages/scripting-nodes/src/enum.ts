import { lowercaseShortPrepositions } from "@haptic/core";
import {
  pin,
  clampEnumValue,
  type EnumMember,
  type GraphPin,
  type NodeDefinition,
  BOOL,
  EXEC,
  INT,
  STRING,
  type CodegenContext,
  customEasingCurveEnumLabel,
  enumRef,
  enumSwitchCasePinId,
  enumMemberId,
  isEngineEnumGuid,
} from "@haptic/scripting";

export function enumGuidOf(properties: Record<string, unknown>): string {
  return typeof properties.enumGuid === "string" && properties.enumGuid.trim()
    ? properties.enumGuid.trim()
    : "";
}

export function enumMembersOf(
  properties: Record<string, unknown>,
): EnumMember[] {
  if (!Array.isArray(properties.members)) return [];
  return properties.members.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const member = row as { id?: unknown; name?: unknown; value?: unknown };
    if (typeof member.name !== "string" || !member.name) return [];
    return [
      {
        ...(typeof member.id === "string" && member.id ? { id: member.id } : {}),
        name: member.name,
        value: typeof member.value === "number" ? clampEnumValue(member.value) : 0,
      },
    ];
  });
}

/** Make Enum's stored value: a member id, else the first member's. */
export function enumValueOf(properties: Record<string, unknown>): string {
  if (typeof properties.value === "string" && properties.value) {
    return properties.value;
  }
  const first = enumMembersOf(properties)[0];
  return first ? enumMemberId(first) : "";
}

/**
 * The member name the game reads for a stored member id on an Enum-typed node (its `members`): a value no member has
 * is the first member's name, the default; an engine Enum's value (no member ids) is its name already.
 */
export function enumMemberNameForId(properties: Record<string, unknown>, id: string): string {
  const members = enumMembersOf(properties);
  const member = members.find((entry) => enumMemberId(entry) === id);
  if (member) return member.name;
  if (isEngineEnumGuid(enumGuidOf(properties))) return id;
  return members[0]?.name ?? id;
}

function typedEnum(properties: Record<string, unknown>) {
  return enumRef(enumGuidOf(properties));
}

/** The bound Enum's member names, then their values, in member order, as pooled module constants. */
function memberTables(ctx: CodegenContext): { names: string; values: string } {
  const members = enumMembersOf(ctx.node.properties);
  const pool = (literal: string) => ctx.poolConstant?.(literal) ?? literal;
  return {
    names: pool(JSON.stringify(members.map((member) => member.name))),
    values: pool(JSON.stringify(members.map((member) => member.value))),
  };
}

/**
 * Int to Enum and String to Enum: the member found by `key` in `table` (its values or its names),
 * else the first member (an empty value when there are none); Found says whether it matched.
 */
function enumLookupCodegen(ctx: CodegenContext, table: "names" | "values") {
  const { names, values } = memberTables(ctx);
  const key = ctx.input("in");
  const index = ctx.shared?.(`${table === "names" ? names : values}.indexOf(${key})`) ??
    `${table === "names" ? names : values}.indexOf(${key})`;
  return {
    out: `(${names}[Math.max(0, ${index})] ?? "")`,
    found: `(${index} >= 0)`,
  };
}

export {
  ENUM_SWITCH_CASE_PREFIX,
  enumSwitchCasePinId,
  enumSwitchMemberIdFromPinId,
} from "@haptic/scripting";

/** Display name for a Switch exec pin. Runtime values stay the member name. */
/** Names whose own spelling is already the display name (Platform members). */
const BRAND_SPELLINGS: ReadonlySet<string> = new Set(["iOS", "macOS"]);

export function titleCaseEnumMember(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return name;
  if (BRAND_SPELLINGS.has(trimmed)) return trimmed;
  return lowercaseShortPrepositions(trimmed
    .replace(/[._-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" "));
}

/**
 * A member's pin on Switch and Select: a project Enum's by the name as typed, an engine Enum's in Title Case
 * (`<Class> (Custom)` for a custom easing curve).
 */
export function enumMemberPin(enumGuid: string, name: string, memberPin: GraphPin): GraphPin {
  return isEngineEnumGuid(enumGuid)
    ? { ...memberPin, name: customEasingCurveEnumLabel(enumGuid, name) ?? titleCaseEnumMember(name) }
    : { ...memberPin, name, literalLabel: true };
}

export const enumNodes: NodeDefinition[] = [
  {
    id: "enum.make",
    title: "Make Enum",
    category: "enum",
    pure: true,
    pins: (properties) => [
      pin("out", "out", "out", typedEnum(properties)),
    ],
    codegen: (ctx) => ({
      out: JSON.stringify(enumMemberNameForId(ctx.node.properties, enumValueOf(ctx.node.properties))),
    }),
  },
  {
    id: "enum.equals",
    searchAliases: ["=", "==", "===", "a == b"],
    title: "Equal Enum",
    category: "enum",
    pure: true,
    pins: (properties) => {
      const type = typedEnum(properties);
      return [
        pin("a", "a", "in", type),
        pin("b", "b", "in", type),
        pin("out", "out", "out", BOOL),
      ];
    },
    codegen: (ctx) => ({
      out: `(${ctx.input("a")} === ${ctx.input("b")})`,
    }),
  },
  {
    id: "enum.notEquals",
    searchAliases: ["!=", "!==", "≠", "a != b"],
    title: "Not Equal Enum",
    category: "enum",
    pure: true,
    pins: (properties) => {
      const type = typedEnum(properties);
      return [
        pin("a", "a", "in", type),
        pin("b", "b", "in", type),
        pin("out", "out", "out", BOOL),
      ];
    },
    codegen: (ctx) => ({
      out: `(${ctx.input("a")} !== ${ctx.input("b")})`,
    }),
  },
  {
    id: "enum.toString",
    title: "To String (Enum)",
    category: "enum",
    pure: true,
    pins: (properties) => [
      pin("in", "in", "in", typedEnum(properties)),
      pin("out", "out", "out", STRING),
    ],
    codegen: (ctx) => ({
      out: `String(${ctx.input("in")})`,
    }),
  },
  {
    id: "enum.toInt",
    title: "Enum to Int",
    category: "enum",
    pure: true,
    pins: (properties) => [
      pin("in", "In", "in", typedEnum(properties)),
      pin("out", "Out", "out", INT),
    ],
    codegen: (ctx) => {
      const { names, values } = memberTables(ctx);
      // A value that names no member (a custom easing curve, say) is -1.
      return { out: `(${values}[${names}.indexOf(${ctx.input("in")})] ?? -1)` };
    },
  },
  {
    id: "enum.fromInt",
    title: "Int to Enum",
    category: "enum",
    pure: true,
    pins: (properties) => [
      pin("in", "In", "in", INT),
      pin("out", "Out", "out", typedEnum(properties)),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => enumLookupCodegen(ctx, "values"),
  },
  {
    id: "enum.fromString",
    title: "String to Enum",
    category: "enum",
    pure: true,
    pins: (properties) => [
      pin("in", "In", "in", STRING),
      pin("out", "Out", "out", typedEnum(properties)),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => enumLookupCodegen(ctx, "names"),
  },
  {
    id: "enum.count",
    title: "Get Enum Count",
    category: "enum",
    pure: true,
    pins: () => [pin("out", "Out", "out", INT)],
    codegen: (ctx) => ({ out: String(enumMembersOf(ctx.node.properties).length) }),
  },
  {
    id: "enum.forEach",
    title: "For Each Enum",
    category: "enum",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("loopBody", "Loop Body", "out", EXEC),
      pin("value", "Value", "out", typedEnum(properties)),
      pin("index", "Index", "out", INT),
      pin("completed", "Completed", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "forEach",
      items: (properties) => enumMembersOf(properties).map((member) => member.name),
      loopBodyPin: "loopBody",
      completedPin: "completed",
      elementPin: "value",
      indexPin: "index",
    },
  },
  {
    id: "enum.switch",
    title: "Switch on Enum",
    category: "enum",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("value", "value", "in", typedEnum(properties)),
      ...enumMembersOf(properties).map((member) =>
        enumMemberPin(enumGuidOf(properties), member.name, pin(enumSwitchCasePinId(enumMemberId(member)), member.name, "out", EXEC)),
      ),
      pin("default", "Default", "out", EXEC),
    ],
    codegen: () => {
      /* handled specially by compiler */
    },
  },
];
